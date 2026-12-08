"""Модуль поиска релевантных документов (Retrieval)."""

import re
from collections import Counter
from math import log
from threading import local
from typing import List

import snowballstemmer
from rank_bm25 import BM25Okapi

from core import Chunk, SearchResult


# Вопросительные конструкции и общие слова сами по себе не подтверждают тематику запроса.
QUERY_STOPWORDS = frozenset(
    (
        "и в во не что он на я с со как а то все она так его но да ты к у же вы за бы по ее мне "
        "было вот от меня еще нет о из ему теперь когда даже ну вдруг ли если уже или ни быть был "
        "него до вас опять уж вам ведь там потом себя ничего ей они тут где есть надо для мы тебя "
        "их чем была сам чтоб без будто чего раз тоже себе под будет тогда кто этот того потому "
        "этого какой совсем ним здесь один почти мой тем чтобы сейчас были куда зачем почему "
        "пользоваться университет найти связаться стоить прямо приготовить выиграть помоги выбрать"
    ).split()
)


class BM25Retriever:
    def __init__(self, chunks: List[Chunk]):
        self.chunks = chunks
        self._stemmer_local = local()
        self.tokenized_corpus = [self._tokenize(chunk.text) for chunk in chunks]
        self.document_frequency = Counter(
            token for document in self.tokenized_corpus for token in set(document)
        )
        self.query_stopwords = frozenset(self._tokenize(" ".join(QUERY_STOPWORDS)))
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

    def query_term_coverage(self, query: str, chunk: Chunk) -> float:
        """Доля IDF-веса содержательных слов вопроса, найденных в одном фрагменте."""
        query_terms = set(self._tokenize(query)) - self.query_stopwords
        if not query_terms:
            return 0.0

        chunk_terms = set(self._tokenize(chunk.text))
        document_count = len(self.tokenized_corpus)
        weights = {
            term: log((document_count + 1) / (self.document_frequency.get(term, 0) + 1)) + 1
            for term in query_terms
        }
        total_weight = sum(weights.values())
        if total_weight == 0:
            return 0.0
        matched_weight = sum(weights[term] for term in query_terms & chunk_terms)
        return matched_weight / total_weight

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
