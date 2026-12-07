
import re
from typing import List

import snowballstemmer
from rank_bm25 import BM25Okapi

from core import Chunk, SearchResult


class BM25Retriever:
    def __init__(self, chunks: List[Chunk]):
        # Сохраняем чанки, даже если список пустой
        self.chunks = chunks

        # Инициализация русского стеммера Snowball
        self.stemmer = snowballstemmer.stemmer("russian")

        # Токенизация и нормализация всех чанков
        self.tokenized_corpus = [
            self._tokenize(chunk.text)
            for chunk in chunks
        ]

        # Не строим BM25, если корпус пустой
        # или все документы не содержат слов
        if not any(self.tokenized_corpus):
            self.bm25 = None
        else:
            self.bm25 = BM25Okapi(self.tokenized_corpus)

    def _tokenize(self, text: str) -> List[str]:
        """Нормализация, токенизация и стемминг текста."""

        # Приведение к нижнему регистру
        text = text.lower()

        # Замена ё на е
        text = text.replace("ё", "е")

        # Разбивка текста на слова
        words = re.findall(r"\w+", text)

        # Стемминг только русских слов
        normalized_words = []

        for word in words:
            if re.fullmatch(r"[а-я]+", word):
                word = self.stemmer.stemWord(word)

            normalized_words.append(word)

        return normalized_words

    def search(
        self,
        query: str,
        top_k: int = 3
    ) -> List[SearchResult]:
        """Поиск топ-K наиболее релевантных фрагментов."""

        # Проверка пустого запроса
        if not query or not query.strip():
            raise ValueError(
                "Ошибка: поисковый запрос не может быть пустым."
            )

        # Проверка количества результатов
        if top_k <= 0:
            raise ValueError(
                "Ошибка: top_k должен быть больше нуля."
            )

        # Если индекс отсутствует, возвращаем пустой список
        if self.bm25 is None:
            return []

        # Токенизация и нормализация запроса
        tokenized_query = self._tokenize(query)

        # Запрос без слов не должен приводить к ошибке API
        if not tokenized_query:
            return []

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

            # Сохраняем прежний фильтр релевантности
            if score > 0:
                results.append(
                    SearchResult(
                        chunk=self.chunks[idx],
                        score=float(score)
                    )
                )

        return results
