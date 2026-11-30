"""Модуль оркестрации RAG-пайплайна (Retrieval-Augmented Generation).

Ответственный разработчик: Тимлид (Архитектура и интеграция)
Задача:
1. Принять пользовательский вопрос и провалидировать его.
2. Получить релевантные фрагменты регламентов через BM25Retriever.
3. Отфильтровать результаты по порогу релевантности и передать контекст в LLMClient.
4. Вернуть единый структурированный ответ с первоисточниками для API и UI.
"""

from dataclasses import dataclass
from typing import List, Optional

from core import SearchResult
from core.llm_client import LLMClient
from core.retriever import BM25Retriever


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
    ) -> None:
        self.retriever = retriever
        self.llm_client = llm_client
        self.min_score = min_score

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
        search_results: List[SearchResult] = self.retriever.search(cleaned_query, top_k=safe_top_k)

        if self.min_score > 0:
            search_results = [res for res in search_results if res.score >= self.min_score]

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
