"""Модуль оркестрации RAG-пайплайна (Retrieval-Augmented Generation).

Ответственный разработчик: Тимлид (Архитектура и интеграция)
Задача:
1. Принять пользовательский вопрос и провалидировать его.
2. Получить релевантные фрагменты регламентов через BM25Retriever.
3. Отфильтровать результаты по порогу релевантности и передать контекст в LLMClient.
4. Вернуть единый структурированный ответ с первоисточниками для API и UI.
"""

from dataclasses import dataclass
import logging
from typing import List, Optional

from core import SearchResult
from core.llm_client import LLMClient
from core.retriever import BM25Retriever

logger = logging.getLogger(__name__)


@dataclass
class RAGSource:
    """Первоисточник, использованный при формировании ответа."""

    source: str
    page: Optional[int]
    score: float
    snippet: str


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

    def ask(self, query: str, top_k: int = 3) -> RAGResponse:
        """Обрабатывает вопрос пользователя и возвращает ответ со списком источников."""
        cleaned_query = query.strip()
        if not cleaned_query:
            return RAGResponse(
                answer="Пожалуйста, введите вопрос по документам или правилам Московского Политеха.",
                sources=[],
                used_fallback=True,
            )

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

        context_chunks = [res.chunk for res in search_results]
        answer = self.llm_client.generate_answer(cleaned_query, context_chunks)

        sources = [
            RAGSource(
                source=res.chunk.source,
                page=res.chunk.page,
                score=round(res.score, 4),
                snippet=res.chunk.text[:220],
            )
            for res in search_results
        ]

        return RAGResponse(
            answer=answer,
            sources=sources,
            used_fallback=len(context_chunks) == 0,
        )

    def _search_with_relevance_gate(self, query: str, top_k: int) -> List[SearchResult]:
        search_results = self.retriever.search(query, top_k=top_k)

        if self.min_score > 0:
            search_results = [res for res in search_results if res.score >= self.min_score]

        if search_results and self.min_query_coverage > 0:
            coverage = self.retriever.query_term_coverage(query, search_results[0].chunk)
            if coverage < self.min_query_coverage:
                return []

        return search_results
