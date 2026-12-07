
"""Модуль поиска релевантных документов (Retrieval).

Ответственные разработчики: Пара 3 (Индексация и Поиск)
Задача:
1. Построить поисковый индекс BM25 по всем чанкам документов.
2. Принимать текстовый запрос от студента.
3. Возвращать топ-K самых релевантных фрагментов (SearchResult).
"""

import re
from typing import List

from rank_bm25 import BM25Okapi
from core import Chunk, SearchResult


class BM25Retriever:
    def __init__(self, chunks: List[Chunk]):
        if not chunks:
            raise ValueError("Ошибка: список чанков документов пуст.")

        self.chunks = chunks

        # Токенизация всех переданных чанков
        self.tokenized_corpus = [
            self._tokenize(chunk.text)
            for chunk in chunks
        ]

        # Построение поискового индекса BM25
        self.bm25 = BM25Okapi(self.tokenized_corpus)

    def _tokenize(self, text: str) -> List[str]:
        """Очистка и разбивка текста на слова."""
        words = re.findall(r"\w+", text.lower())
        return words

    def search(self, query: str, top_k: int = 3) -> List[SearchResult]:
        """Поиск топ-K наиболее релевантных фрагментов."""

        if not query or not query.strip():
            raise ValueError("Ошибка: поисковый запрос не может быть пустым.")

        if top_k <= 0:
            raise ValueError("Ошибка: top_k должен быть больше нуля.")

        # Токенизация поискового запроса
        tokenized_query = self._tokenize(query)

        if not tokenized_query:
            raise ValueError("Ошибка: запрос не содержит слов для поиска.")

        # Получение оценок релевантности BM25
        scores = self.bm25.get_scores(tokenized_query)

        # Сортировка индексов по убыванию релевантности
        ranked_indices = sorted(
            range(len(scores)),
            key=lambda i: scores[i],
            reverse=True
        )

        # Формирование результатов поиска
        results = []

        for idx in ranked_indices[:top_k]:
            score = scores[idx]

            if score > 0:
                results.append(
                    SearchResult(
                        chunk=self.chunks[idx],
                        score=float(score)
                    )
                )

        return results
