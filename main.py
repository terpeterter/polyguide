"""Веб-сервер ПолиГид (PolyGuide) на базе FastAPI.

Ответственный разработчик: Тимлид (Архитектура и интеграция)
Задачи модуля:
1. Инициализировать RAG-контур, сервис расписания и JSON-справочники при старте сервера.
2. Предоставить REST API для фронтенда (/api/ask, /api/schedule, /api/groups, /api/faq, /api/contacts).
3. Раздавать статические файлы пользовательского интерфейса из директории frontend/.
"""

from contextlib import asynccontextmanager
from collections import OrderedDict, deque
from dataclasses import asdict
import ipaddress
import json
import logging
import os
import re
from pathlib import Path
import threading
import time
from typing import Any, Dict, List, Literal, Optional

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from core.document_loader import load_all_documents
from core.llm_client import LLMClient
from core.rag_chain import RAGChain
from core.retriever import BM25Retriever
from core.schedule_brief import ScheduleBrief, build_schedule_brief
from core.schedule_service import DAYS_ORDER, ScheduleService


BASE_DIR = Path(__file__).resolve().parent
DATA_DOCS_DIR = BASE_DIR / "data" / "documents"
FAQ_PATH = BASE_DIR / "config" / "faq.json"
CONTACTS_PATH = BASE_DIR / "config" / "contacts.json"
FRONTEND_DIR = BASE_DIR / "frontend"

ALLOWED_DAYS = {day.lower(): day for day in [*DAYS_ORDER, "Воскресенье"]}
logger = logging.getLogger(__name__)
MAX_REQUEST_BODY_BYTES = 128 * 1024


class RequestBodyLimitMiddleware:
    """Ограничивает размер входящих тел запросов, включая chunked-запросы."""

    def __init__(self, app, max_bytes: int = MAX_REQUEST_BODY_BYTES):
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["method"] not in {"POST", "PUT", "PATCH"}:
            await self.app(scope, receive, send)
            return

        headers = dict(scope.get("headers", []))
        raw_length = headers.get(b"content-length")
        if raw_length:
            try:
                if int(raw_length) > self.max_bytes:
                    await JSONResponse(
                        {"detail": "Тело запроса слишком большое."}, status_code=413
                    )(scope, receive, send)
                    return
            except ValueError:
                pass

        total_bytes = 0

        async def limited_receive():
            nonlocal total_bytes
            message = await receive()
            if message["type"] == "http.request":
                total_bytes += len(message.get("body", b""))
                if total_bytes > self.max_bytes:
                    raise RequestBodyTooLarge
            return message

        try:
            await self.app(scope, limited_receive, send)
        except RequestBodyTooLarge:
            await JSONResponse(
                {"detail": "Тело запроса слишком большое."}, status_code=413
            )(scope, receive, send)


class RequestBodyTooLarge(Exception):
    """Внутренний сигнал о превышении лимита тела запроса."""


class AskRateLimitMiddleware:
    """Ограничивает частоту платных запросов к ИИ в одном процессе приложения."""

    def __init__(self, app, limit_per_minute: int = 10, window_seconds: int = 60):
        self.app = app
        configured_limit = os.getenv("POLYGUIDE_ASK_RATE_LIMIT_PER_MINUTE", "10")
        try:
            self.limit_per_minute = max(1, min(int(configured_limit), 300))
        except ValueError:
            self.limit_per_minute = limit_per_minute
        self.window_seconds = window_seconds
        self._requests = OrderedDict()
        self._lock = threading.Lock()
        self._last_cleanup = 0.0

    @staticmethod
    def _client_key(scope) -> str:
        headers = dict(scope.get("headers", []))
        if os.getenv("RENDER", "").lower() == "true":
            forwarded_ip = headers.get(b"cf-connecting-ip", b"").decode("ascii", errors="ignore").strip()
            try:
                return ipaddress.ip_address(forwarded_ip).compressed
            except ValueError:
                # Fail closed: if Render's edge header is missing, visitors share one limit.
                return "render-edge-unknown"

        client = scope.get("client")
        if client and client[0]:
            try:
                return ipaddress.ip_address(client[0]).compressed
            except ValueError:
                pass
        return "unknown-client"

    async def __call__(self, scope, receive, send):
        if (
            scope["type"] != "http"
            or scope.get("method") != "POST"
            or scope.get("path") not in {"/api/ask", "/api/ask/stream"}
        ):
            await self.app(scope, receive, send)
            return
        if os.getenv("POLYGUIDE_DISABLE_RATE_LIMIT") == "1":
            await self.app(scope, receive, send)
            return

        now = time.monotonic()
        client_key = self._client_key(scope)
        retry_after = 0
        with self._lock:
            if now - self._last_cleanup >= self.window_seconds:
                for key, timestamps in list(self._requests.items()):
                    while timestamps and now - timestamps[0] >= self.window_seconds:
                        timestamps.popleft()
                    if not timestamps:
                        del self._requests[key]
                self._last_cleanup = now

            timestamps = self._requests.get(client_key)
            if timestamps is None:
                timestamps = deque()
                self._requests[client_key] = timestamps
            else:
                self._requests.move_to_end(client_key)
            while timestamps and now - timestamps[0] >= self.window_seconds:
                timestamps.popleft()

            if len(timestamps) >= self.limit_per_minute:
                retry_after = max(1, int(self.window_seconds - (now - timestamps[0])))
            else:
                timestamps.append(now)
            while len(self._requests) > 10_000:
                self._requests.popitem(last=False)

        if retry_after:
            await JSONResponse(
                {"detail": "Слишком много вопросов подряд. Подожди немного и попробуй снова."},
                status_code=429,
                headers={"Retry-After": str(retry_after), "Cache-Control": "no-store"},
            )(scope, receive, send)
            return

        await self.app(scope, receive, send)


def _load_json(path: Path, default: Dict[str, Any]) -> Dict[str, Any]:
    """Безопасно загружает JSON-файл конфигурации."""
    if not path.exists():
        return default
    with path.open("r", encoding="utf-8") as file:
        return json.load(file)


class ChatHistoryMessage(BaseModel):
    """Одно предыдущее сообщение текущего диалога с ИИ."""

    role: Literal["user", "assistant"]
    content: str = Field(..., min_length=1, max_length=1200)


class AskRequest(BaseModel):
    """Тело запроса к ИИ-консультанту (RAG)."""

    question: str = Field(..., min_length=1, max_length=1000, description="Вопрос пользователя")
    top_k: int = Field(3, ge=1, le=10, description="Сколько фрагментов регламентов искать")
    history: List[ChatHistoryMessage] = Field(default_factory=list, max_length=8)
    schedule_group: Optional[str] = Field(None, max_length=20, description="Группа, выбранная во вкладке расписания")
    schedule_session: int = Field(0, ge=0, le=1, description="0 — семестр, 1 — экзаменационная сессия")


class SourceReferenceSchema(BaseModel):
    """Внешняя ссылка, указанная в блоке «Источник» документа."""

    title: str
    url: str


class SourceSchema(BaseModel):
    """Информация о найденном фрагменте и его первоисточниках."""

    source: str
    page: Optional[int] = None
    score: float
    snippet: str
    excerpt: str
    title: str
    references: List[SourceReferenceSchema] = Field(default_factory=list)


class AskResponse(BaseModel):
    """Ответ ИИ-консультанта со списком первоисточников."""

    answer: str
    sources: List[SourceSchema]
    used_fallback: bool


@asynccontextmanager
async def lifespan(application: FastAPI):
    """Загружает документы, индекс BM25, сервисы и справочники при запуске сервера."""
    chunks = load_all_documents(str(DATA_DOCS_DIR))
    retriever = BM25Retriever(chunks)
    llm_client = LLMClient()

    application.state.chunks_count = len(chunks)
    application.state.rag_chain = RAGChain(retriever=retriever, llm_client=llm_client)
    application.state.schedule_service = ScheduleService()
    application.state.faq_data = _load_json(FAQ_PATH, {"categories": []})
    application.state.contacts_data = _load_json(CONTACTS_PATH, {"departments": []})
    yield


app = FastAPI(
    title="ПолиГид (PolyGuide) API",
    description="Единый информационный навигатор Московского Политеха для студентов, абитуриентов, родителей и сотрудников.",
    version="0.2.0",
    lifespan=lifespan,
)
app.add_middleware(RequestBodyLimitMiddleware)
app.add_middleware(AskRateLimitMiddleware)

# CORS включается только для явно перечисленных локальных адресов разработчика.
cors_origins = [
    origin.strip()
    for origin in os.getenv("POLYGUIDE_CORS_ORIGINS", "").split(",")
    if origin.strip()
]
if "*" in cors_origins:
    raise RuntimeError("POLYGUIDE_CORS_ORIGINS должен содержать точные адреса, без '*'.")
if cors_origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type"],
        allow_credentials=False,
    )


@app.middleware("http")
async def apply_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; "
        "form-action 'self'; script-src 'self'; "
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
        "font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data:; connect-src 'self'"
    )
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    elif request.url.path in {"/", "/index.html", "/app.js", "/styles.css", "/theme-init.js"}:
        response.headers["Cache-Control"] = "no-cache, max-age=0, must-revalidate"
    return response


@app.get("/api/health")
def health_check(request: Request) -> Dict[str, Any]:
    """Проверка состояния бэкенда и загруженных сервисов."""
    schedule_service: ScheduleService = request.app.state.schedule_service
    return {
        "status": "ok",
        "chunks_loaded": request.app.state.chunks_count,
        "schedule_online": schedule_service.is_online,
    }


@app.get("/api/diagnostics/schedule")
def diagnose_schedule_upstream(request: Request) -> Dict[str, Any]:
    """Временная проверка API расписания; доступна только при явном включении."""
    if os.getenv("POLYGUIDE_ENABLE_SCHEDULE_DIAGNOSTICS") != "1":
        raise HTTPException(status_code=404, detail="Диагностика отключена.")
    schedule_service: ScheduleService = request.app.state.schedule_service
    return schedule_service.diagnose_upstream()


@app.post("/api/ask", response_model=AskResponse)
def ask_assistant(payload: AskRequest, request: Request) -> AskResponse:
    """Поиск по документам (BM25) и генерация ответа через RAGChain."""
    history = [{"role": turn.role, "content": turn.content} for turn in payload.history]
    schedule_brief = build_schedule_brief(
        payload.question,
        history,
        payload.schedule_group,
        payload.schedule_session,
        request.app.state.schedule_service,
    )
    if schedule_brief is not None:
        sources = [_schedule_source(schedule_brief)] if schedule_brief.group else []
        return AskResponse(
            answer=schedule_brief.answer,
            sources=[SourceSchema(**source) for source in sources],
            used_fallback=schedule_brief.used_fallback,
        )

    rag_chain: RAGChain = request.app.state.rag_chain
    result = rag_chain.ask(payload.question, top_k=payload.top_k, history=history)
    return AskResponse(
        answer=result.answer,
        sources=[SourceSchema(**asdict(src)) for src in result.sources],
        used_fallback=result.used_fallback,
    )


@app.post("/api/ask/stream")
def ask_assistant_stream(payload: AskRequest, request: Request) -> StreamingResponse:
    """Потоковый вариант запроса: поиск, источники и фрагменты ответа через SSE."""
    history = [{"role": turn.role, "content": turn.content} for turn in payload.history]
    schedule_brief = build_schedule_brief(
        payload.question,
        history,
        payload.schedule_group,
        payload.schedule_session,
        request.app.state.schedule_service,
    )
    if schedule_brief is not None:
        source = _schedule_source(schedule_brief) if schedule_brief.group else None

        def schedule_event_stream():
            meta_event = {
                "type": "meta",
                "sources": [source] if source else [],
                "used_fallback": schedule_brief.used_fallback,
            }
            text_event = {"type": "delta", "text": schedule_brief.answer}
            yield f"data: {json.dumps(meta_event, ensure_ascii=False)}\n\n"
            yield f"data: {json.dumps(text_event, ensure_ascii=False)}\n\n"
            yield 'data: {"type":"done"}\n\n'

        return StreamingResponse(
            schedule_event_stream(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    rag_chain: RAGChain = request.app.state.rag_chain

    def event_stream():
        try:
            for event in rag_chain.stream(payload.question, top_k=payload.top_k, history=history):
                yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
        except Exception:
            logger.exception("Не удалось завершить потоковый ответ")
            error_event = {
                "type": "error",
                "message": "Не удалось получить ответ от сервера. Попробуйте ещё раз.",
            }
            yield f"data: {json.dumps(error_event, ensure_ascii=False)}\n\n"
            yield 'data: {"type":"done"}\n\n'

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


def _schedule_source(brief: ScheduleBrief) -> Dict[str, Any]:
    """Ссылка на расписание, показанная рядом с кратким ответом чата."""
    source_name = f"Расписание группы {brief.group}"
    return {
        "source": source_name,
        "page": None,
        "score": 1.0,
        "snippet": brief.answer[:220],
        "excerpt": brief.answer,
        "title": source_name,
        "references": [{"title": "Расписание Московского Политеха", "url": "https://rasp.dmami.ru/"}],
    }


@app.get("/api/groups")
def get_groups(request: Request) -> Dict[str, Any]:
    """Список доступных академических групп Московского Политеха."""
    schedule_service: ScheduleService = request.app.state.schedule_service
    groups = schedule_service.get_available_groups()
    return {
        "groups": groups,
        "total": len(groups),
        "is_online": schedule_service.is_online,
    }


@app.get("/api/schedule")
def get_schedule(
    request: Request,
    group: str = Query(..., min_length=1, max_length=20, description="Номер группы, например 261-922"),
    day: Optional[str] = Query(None, max_length=20, description="День недели ('Понедельник'..'Суббота'). Без параметра — вся неделя."),
    session: int = Query(0, ge=0, le=1, description="0 — учебный семестр, 1 — экзаменационная сессия"),
) -> Dict[str, Any]:
    """Расписание занятий для группы (на конкретный день или на всю неделю)."""
    schedule_service: ScheduleService = request.app.state.schedule_service
    clean_group = group.strip()
    if not clean_group:
        raise HTTPException(status_code=400, detail="Параметр group не может быть пустым.")
    if not re.fullmatch(r"\d{2,4}-\d{2,4}", clean_group):
        raise HTTPException(status_code=400, detail="Номер группы должен быть в формате 261-922.")

    if day is not None:
        normalized_day = ALLOWED_DAYS.get(day.strip().lower())
        if not normalized_day:
            raise HTTPException(
                status_code=400,
                detail=f"Некорректный день недели '{day}'. Допустимо: {', '.join(DAYS_ORDER)}",
            )
        lessons = schedule_service.get_schedule(clean_group, normalized_day, session=session)
        return {
            "group": clean_group,
            "session": session,
            "day": normalized_day,
            "is_online": schedule_service.is_online,
            "is_cached": schedule_service.has_cached_schedule(clean_group, session),
            "lessons": [asdict(lesson) for lesson in lessons],
        }

    week_days = {
        day_name: [
            asdict(lesson)
            for lesson in schedule_service.get_schedule(clean_group, day_name, session=session)
        ]
        for day_name in DAYS_ORDER
    }
    return {
        "group": clean_group,
        "session": session,
        "is_online": schedule_service.is_online,
        "is_cached": schedule_service.has_cached_schedule(clean_group, session),
        "days": week_days,
    }


@app.get("/api/faq")
def get_faq(
    request: Request,
    q: Optional[str] = Query(None, max_length=200, description="Поисковый запрос по вопросам и ответам"),
) -> Dict[str, Any]:
    """База знаний (FAQ) из config/faq.json с опциональным текстовым поиском."""
    faq_data: Dict[str, Any] = request.app.state.faq_data
    categories = faq_data.get("categories", [])

    if not q or not q.strip():
        return {"categories": categories}

    query_lower = q.strip().lower()
    filtered_categories = []
    for category in categories:
        matched_items = [
            item
            for item in category.get("items", [])
            if query_lower in item.get("question", "").lower()
            or query_lower in item.get("answer", "").lower()
        ]
        if matched_items:
            filtered_categories.append({
                "id": category.get("id"),
                "title": category.get("title"),
                "items": matched_items,
            })

    return {"categories": filtered_categories, "query": q.strip()}


@app.get("/api/contacts")
def get_contacts(
    request: Request,
    q: Optional[str] = Query(None, max_length=200, description="Поиск по названию и описанию подразделения"),
) -> Dict[str, Any]:
    """Контакты подразделений университета из config/contacts.json."""
    contacts_data: Dict[str, Any] = request.app.state.contacts_data
    departments = contacts_data.get("departments", [])

    if not q or not q.strip():
        return {"departments": departments}

    query_lower = q.strip().lower()
    filtered_departments = [
        dep
        for dep in departments
        if query_lower in dep.get("name", "").lower()
        or query_lower in dep.get("description", "").lower()
    ]
    return {"departments": filtered_departments, "query": q.strip()}


# Монтируем статику фронтенда в самом конце, чтобы /api/* маршруты имели приоритет
if FRONTEND_DIR.exists():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")
