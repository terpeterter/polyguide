"""Модуль оркестрации RAG-пайплайна (Retrieval-Augmented Generation).

Ответственный разработчик: Тимлид (Архитектура и интеграция)
Задача:
1. Принять пользовательский вопрос и провалидировать его.
2. Получить релевантные фрагменты регламентов через BM25Retriever.
3. Отфильтровать результаты по порогу релевантности и передать контекст в LLMClient.
4. Вернуть единый структурированный ответ с первоисточниками для API и UI.
"""

from dataclasses import asdict, dataclass
import logging
import re
from typing import Any, Dict, Iterator, List, Optional
from urllib.parse import urlparse

from core import SearchResult
from core.llm_client import LLMClient
from core.retriever import BM25Retriever

logger = logging.getLogger(__name__)

_SOURCE_LINE_RE = re.compile(r"^\s*Источник:\s*(.*)$", re.IGNORECASE)
_URL_RE = re.compile(r"https?://[^\s,;<>\"']+", re.IGNORECASE)
_SECTION_HEADING_RE = re.compile(r"^[ \t]*#{2,6}[ \t]+(.+?)[ \t]*$", re.MULTILINE)
_DOCUMENT_HEADING_RE = re.compile(r"^[ \t]*#[ \t]+(.+?)[ \t]*$", re.MULTILINE)


@dataclass
class RAGReference:
    """Внешняя страница, указанная как источник в документе базы знаний."""

    title: str
    url: str


def _extract_references(text: str) -> List[RAGReference]:
    """Извлекает URL только из строк «Источник:», не из произвольного текста."""
    references: List[RAGReference] = []
    seen_urls = set()

    for line in text.splitlines():
        source_match = _SOURCE_LINE_RE.match(line)
        if not source_match:
            continue

        source_line = source_match.group(1)
        for url_match in _URL_RE.finditer(source_line):
            url = url_match.group(0).rstrip(".,;:!?)]}")
            parsed_url = urlparse(url)
            if parsed_url.scheme not in {"http", "https"} or not parsed_url.netloc:
                continue
            if url in seen_urls:
                continue

            title = source_line[:url_match.start()].rsplit(";", 1)[-1].strip(" ,.")
            if not title:
                title = parsed_url.netloc.removeprefix("www.")

            references.append(RAGReference(title=title, url=url))
            seen_urls.add(url)

    return references


def _source_title(text: str, filename: str) -> str:
    """Берёт заголовок смыслового раздела, если он есть в Markdown-фрагменте."""
    section_match = _SECTION_HEADING_RE.search(text)
    if section_match:
        return section_match.group(1).strip()

    document_match = _DOCUMENT_HEADING_RE.search(text)
    if document_match:
        return document_match.group(1).strip()

    return filename


def _clean_snippet(text: str, limit: int = 220) -> str:
    """Убирает из превью заголовки и служебные строки с атрибуцией."""
    content_lines = []
    for line in text.splitlines():
        if _SOURCE_LINE_RE.match(line):
            continue
        cleaned_line = re.sub(r"^\s*#{1,6}\s+", "", line).strip()
        if cleaned_line:
            content_lines.append(cleaned_line)

    content = " ".join(content_lines)
    if len(content) > limit:
        return content[:limit].rstrip() + "…"
    return content


@dataclass
class RAGSource:
    """Первоисточник, использованный при формировании ответа."""

    source: str
    page: Optional[int]
    score: float
    snippet: str
    excerpt: str
    title: str
    references: List[RAGReference]


@dataclass
class RAGResponse:
    """Структурированный результат работы RAG-цепочки."""

    answer: str
    sources: List[RAGSource]
    used_fallback: bool = False


class RAGChain:
    """Сквозной контур: валидация запроса -> поиск BM25 -> генерация ответа LLM."""

    def __init__(
        self,
        retriever: BM25Retriever,
        llm_client: LLMClient,
        min_score: float = 0.0,
        # BM25 can rank irrelevant text on shared generic words; check weighted query overlap too.
        min_query_coverage: float = 0.30,
    ) -> None:
        self.retriever = retriever
        self.llm_client = llm_client
        self.min_score = min_score
        self.min_query_coverage = min_query_coverage

    def ask(
        self,
        query: str,
        top_k: int = 3,
        history: Optional[List[Dict[str, str]]] = None,
    ) -> RAGResponse:
        """Обрабатывает вопрос пользователя и возвращает ответ со списком источников."""
        cleaned_query = query.strip()
        if not cleaned_query:
            return RAGResponse(
                answer="Пожалуйста, введите вопрос по документам или правилам Московского Политеха.",
                sources=[],
                used_fallback=True,
            )

        search_query = self._contextual_search_query(cleaned_query, history)
        search_results = self._find_search_results(search_query, top_k)

        context_chunks = [res.chunk for res in search_results]
        if history:
            answer = self.llm_client.generate_answer(cleaned_query, context_chunks, history=history)
        else:
            answer = self.llm_client.generate_answer(cleaned_query, context_chunks)
        sources = self._build_sources(search_results)

        return RAGResponse(
            answer=answer,
            sources=sources,
            used_fallback=len(context_chunks) == 0,
        )

    def stream(
        self,
        query: str,
        top_k: int = 3,
        history: Optional[List[Dict[str, str]]] = None,
    ) -> Iterator[Dict[str, Any]]:
        """Выдаёт метаданные поиска и текст ответа отдельными потоковыми событиями."""
        cleaned_query = query.strip()
        if not cleaned_query:
            yield {"type": "meta", "sources": [], "used_fallback": True}
            yield {
                "type": "delta",
                "text": "Пожалуйста, введите вопрос по документам или правилам Московского Политеха.",
            }
            yield {"type": "done"}
            return

        search_query = self._contextual_search_query(cleaned_query, history)
        search_results = self._find_search_results(search_query, top_k)
        context_chunks = [res.chunk for res in search_results]
        sources = self._build_sources(search_results)
        yield {
            "type": "meta",
            "sources": [asdict(source) for source in sources],
            "used_fallback": len(context_chunks) == 0,
        }

        stream_answer = getattr(self.llm_client, "stream_answer", None)
        if callable(stream_answer):
            if history:
                answer_parts = stream_answer(cleaned_query, context_chunks, history=history)
            else:
                answer_parts = stream_answer(cleaned_query, context_chunks)
        elif history:
            answer_parts = (self.llm_client.generate_answer(cleaned_query, context_chunks, history=history),)
        else:
            answer_parts = (self.llm_client.generate_answer(cleaned_query, context_chunks),)
        for text in answer_parts:
            if text:
                yield {"type": "delta", "text": text}
        yield {"type": "done"}

    def _find_search_results(self, cleaned_query: str, top_k: int) -> List[SearchResult]:
        safe_top_k = max(1, min(top_k, 10))
        search_results = self._search_with_relevance_gate(cleaned_query, safe_top_k)

        # If lexical retrieval found no grounded context, normalize the query once and retry.
        if not search_results:
            rewrite_query = getattr(self.llm_client, "rewrite_query", None)
            if callable(rewrite_query):
                try:
                    rewritten_query = rewrite_query(cleaned_query)
                except Exception:
                    logger.exception("Не удалось переформулировать запрос для повторного поиска")
                    rewritten_query = ""

                if (
                    isinstance(rewritten_query, str)
                    and rewritten_query.strip()
                    and rewritten_query.strip().casefold() != cleaned_query.casefold()
                ):
                    retry_results = self._search_with_relevance_gate(
                        rewritten_query.strip(),
                        safe_top_k,
                    )
                    if retry_results:
                        search_results = retry_results

        return search_results

    @staticmethod
    def _contextual_search_query(query: str, history: Optional[List[Dict[str, str]]]) -> str:
        """Добавляет прошлый вопрос только к короткому уточнению без собственного контекста."""
        if not history:
            return query

        previous_question = ""
        for turn in reversed(history):
            if turn.get("role") == "user" and turn.get("content", "").strip():
                previous_question = turn["content"].strip()[:300]
                break
        if not previous_question:
            return query

        tokens = re.findall(r"\w+", query.casefold())
        starts_as_follow_up = query.casefold().lstrip().startswith((
            "а ", "и ", "а если", "а где", "а как", "а сколько", "тогда", "там ", "это ", "он ", "она ", "они ",
        ))
        if len(tokens) <= 5 and (len(tokens) <= 2 or starts_as_follow_up):
            return f"{previous_question} {query}"
        return query

    @staticmethod
    def _build_sources(search_results: List[SearchResult]) -> List[RAGSource]:
        return [
            RAGSource(
                source=res.chunk.source,
                page=res.chunk.page,
                score=round(res.score, 4),
                snippet=res.chunk.text[:220],
                excerpt=_clean_snippet(res.chunk.text),
                title=_source_title(res.chunk.text, res.chunk.source),
                references=_extract_references(res.chunk.text),
            )
            for res in search_results
        ]

    def _search_with_relevance_gate(self, query: str, top_k: int) -> List[SearchResult]:
        search_results = self.retriever.search(query, top_k=top_k)

        if self.min_score > 0:
            search_results = [res for res in search_results if res.score >= self.min_score]

        if search_results and self.min_query_coverage > 0:
            coverage = self.retriever.query_term_coverage(query, search_results[0].chunk)
            if coverage < self.min_query_coverage:
                return []

        return search_results
