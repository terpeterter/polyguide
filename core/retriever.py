"""Модуль поиска релевантных документов (Retrieval)."""

import re
from threading import local
from typing import List

import snowballstemmer
from rank_bm25 import BM25Okapi

from core import Chunk, SearchResult


class BM25Retriever:
    def __init__(self, chunks: List[Chunk]):
        self.chunks = chunks
        self._stemmer_local = local()
        self.tokenized_corpus = [self._tokenize(chunk.text) for chunk in chunks]
        self.bm25 = BM25Okapi(self.tokenized_corpus) if any(self.tokenized_corpus) else None

    def _get_stemmer(self):
        """Возвращает отдельный экземпляр Snowball для текущего потока."""
        stemmer = getattr(self._stemmer_local, "stemmer", None)
        if stemmer is None:
            stemmer = snowballstemmer.stemmer("russian")
            self._stemmer_local.stemmer = stemmer
        return stemmer

    def _tokenize(self, text: str) -> List[str]:
        """Нормализация, токенизация и стемминг русского текста."""
        words = re.findall(r"\w+", text.lower().replace("ё", "е"))
        stemmer = self._get_stemmer()
        return [
            stemmer.stemWord(word) if re.fullmatch(r"[а-я]+", word) else word
            for word in words
        ]

    def search(self, query: str, top_k: int = 3) -> List[SearchResult]:
        """Поиск топ-K наиболее релевантных фрагментов."""
        if not query or not query.strip():
            raise ValueError("Ошибка: поисковый запрос не может быть пустым.")
        if top_k <= 0:
            raise ValueError("Ошибка: top_k должен быть больше нуля.")
        if self.bm25 is None:
            return []

        tokenized_query = self._tokenize(query)
        if not tokenized_query:
            return []

        scores = self.bm25.get_scores(tokenized_query)
        ranked_indices = sorted(range(len(scores)), key=lambda i: scores[i], reverse=True)
        return [
            SearchResult(chunk=self.chunks[idx], score=float(scores[idx]))
            for idx in ranked_indices[:top_k]
            if scores[idx] > 0
        ]
