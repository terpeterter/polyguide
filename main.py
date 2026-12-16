"""Веб-сервер ПолиГид (PolyGuide) на базе FastAPI.

Ответственный разработчик: Тимлид (Архитектура и интеграция)
Задачи модуля:
1. Инициализировать RAG-контур, сервис расписания и JSON-справочники при старте сервера.
2. Предоставить REST API для фронтенда (/api/ask, /api/schedule, /api/groups, /api/faq, /api/contacts).
3. Раздавать статические файлы пользовательского интерфейса из директории frontend/.
"""

from contextlib import asynccontextmanager
from dataclasses import asdict
import json
import logging
import os
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from core.document_loader import load_all_documents
from core.llm_client import LLMClient
from core.rag_chain import RAGChain
from core.retriever import BM25Retriever
from core.schedule_service import DAYS_ORDER, ScheduleService


BASE_DIR = Path(__file__).resolve().parent
DATA_DOCS_DIR = BASE_DIR / "data" / "documents"
FAQ_PATH = BASE_DIR / "config" / "faq.json"
CONTACTS_PATH = BASE_DIR / "config" / "contacts.json"
FRONTEND_DIR = BASE_DIR / "frontend"

ALLOWED_DAYS = {day.lower(): day for day in [*DAYS_ORDER, "Воскресенье"]}
logger = logging.getLogger(__name__)


def _load_json(path: Path, default: Dict[str, Any]) -> Dict[str, Any]:
    """Безопасно загружает JSON-файл конфигурации."""
    if not path.exists():
        return default
    with path.open("r", encoding="utf-8") as file:
        return json.load(file)


class AskRequest(BaseModel):
    """Тело запроса к ИИ-консультанту (RAG)."""

    question: str = Field(..., min_length=1, max_length=1000, description="Вопрос пользователя")
    top_k: int = Field(3, ge=1, le=10, description="Сколько фрагментов регламентов искать")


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

# Разрешаем локальную отладку фронтенда, если его запустят на отдельном порту
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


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
    rag_chain: RAGChain = request.app.state.rag_chain
    result = rag_chain.ask(payload.question, top_k=payload.top_k)
    return AskResponse(
        answer=result.answer,
        sources=[SourceSchema(**asdict(src)) for src in result.sources],
        used_fallback=result.used_fallback,
    )


@app.post("/api/ask/stream")
def ask_assistant_stream(payload: AskRequest, request: Request) -> StreamingResponse:
    """Потоковый вариант запроса: поиск, источники и фрагменты ответа через SSE."""
    rag_chain: RAGChain = request.app.state.rag_chain

    def event_stream():
        try:
            for event in rag_chain.stream(payload.question, top_k=payload.top_k):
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
    group: str = Query(..., min_length=1, description="Номер группы, например 241-321"),
    day: Optional[str] = Query(None, description="День недели ('Понедельник'..'Суббота'). Без параметра — вся неделя."),
    session: int = Query(0, ge=0, le=1, description="0 — учебный семестр, 1 — экзаменационная сессия"),
) -> Dict[str, Any]:
    """Расписание занятий для группы (на конкретный день или на всю неделю)."""
    schedule_service: ScheduleService = request.app.state.schedule_service
    clean_group = group.strip()
    if not clean_group:
        raise HTTPException(status_code=400, detail="Параметр group не может быть пустым.")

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
        "days": week_days,
    }


@app.get("/api/faq")
def get_faq(
    request: Request,
    q: Optional[str] = Query(None, description="Поисковый запрос по вопросам и ответам"),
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
    q: Optional[str] = Query(None, description="Поиск по названию и описанию подразделения"),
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
