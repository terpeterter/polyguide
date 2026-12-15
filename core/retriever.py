"""Модуль поиска релевантных документов (Retrieval)."""

import re
from collections import Counter, defaultdict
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
        "пользоваться университет университетский найти связаться стоить курс прямо приготовить выиграть помоги выбрать"
    ).split()
)

# Разговорные формы приводим к словам, которые используются в базе знаний.
QUERY_SYNONYMS = {
    "чо": "что",
    "че": "что",
    "общага": "общежитие",
    "общаге": "общежитие",
    "общаги": "общежитие",
    "общагу": "общежитие",
    "общагой": "общежитие",
    "общагам": "общежитие",
    "общагами": "общежитие",
    "общагах": "общежитие",
}
MIN_FUZZY_TOKEN_LENGTH = 5
MAX_FUZZY_TOKEN_LENGTH = 32


class BM25Retriever:
    def __init__(self, chunks: List[Chunk]):
        self.chunks = chunks
        self._stemmer_local = local()
        self.tokenized_corpus = [self._tokenize(chunk.text) for chunk in chunks]
        self.document_frequency = Counter(
            token for document in self.tokenized_corpus for token in set(document)
        )
        self.query_stopwords = frozenset(self._tokenize(" ".join(QUERY_STOPWORDS)))
        self.query_stopword_deletion_index = self._build_deletion_index(self.query_stopwords)
        self.surface_frequency = Counter(
            word
            for chunk in chunks
            for word in self._surface_tokens(chunk.text)
            if re.fullmatch(r"[а-я]+", word)
        )
        self.surface_term_stems = {
            word: self._stem_word(word) for word in self.surface_frequency
        }
        self.surface_deletion_index = self._build_deletion_index(self.surface_frequency)
        self.stem_deletion_index = self._build_deletion_index(self.document_frequency)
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
        return [self._stem_word(word) for word in self._surface_tokens(text)]

    @staticmethod
    def _surface_tokens(text: str) -> List[str]:
        return re.findall(r"\w+", text.lower().replace("ё", "е"))

    def _stem_word(self, word: str) -> str:
        if re.fullmatch(r"[а-я]+", word):
            return self._get_stemmer().stemWord(word)
        return word

    @staticmethod
    def _deletion_variants(term: str, max_deletions: int = 2):
        variants = {term}
        frontier = {term}
        for _ in range(max_deletions):
            frontier = {
                word[:index] + word[index + 1 :]
                for word in frontier
                for index in range(len(word))
            }
            if not frontier:
                break
            variants.update(frontier)
        return variants

    @classmethod
    def _build_deletion_index(cls, terms):
        index = defaultdict(set)
        for term in terms:
            for variant in cls._deletion_variants(term):
                index[variant].add(term)
        return dict(index)

    @staticmethod
    def _edit_distance(left: str, right: str, max_distance: int):
        """Считает редакционное расстояние с учётом соседней перестановки букв."""
        if abs(len(left) - len(right)) > max_distance:
            return None

        previous_previous = None
        previous = list(range(len(right) + 1))
        for left_index, left_char in enumerate(left, start=1):
            current = [left_index] + [0] * len(right)
            for right_index, right_char in enumerate(right, start=1):
                substitution_cost = 0 if left_char == right_char else 1
                current[right_index] = min(
                    previous[right_index] + 1,
                    current[right_index - 1] + 1,
                    previous[right_index - 1] + substitution_cost,
                )
                if (
                    left_index > 1
                    and right_index > 1
                    and left_char == right[right_index - 2]
                    and left[left_index - 2] == right_char
                ):
                    current[right_index] = min(
                        current[right_index], previous_previous[right_index - 2] + 1
                    )
            previous_previous, previous = previous, current

        distance = previous[-1]
        return distance if distance <= max_distance else None

    def _unique_nearest_term(self, term: str, deletion_index, mapped_terms=None):
        """Находит ближайший однозначный термин корпуса; неоднозначные не исправляет."""
        if not MIN_FUZZY_TOKEN_LENGTH <= len(term) <= MAX_FUZZY_TOKEN_LENGTH:
            return None

        max_distance = 1 if len(term) < 10 else 2
        nearest_distance = max_distance + 1
        nearest_terms = set()
        candidates = set()
        for variant in self._deletion_variants(term):
            candidates.update(deletion_index.get(variant, ()))
        for candidate in candidates:
            distance = self._edit_distance(term, candidate, max_distance)
            if distance is None or distance == 0:
                continue
            mapped_term = mapped_terms[candidate] if mapped_terms is not None else candidate
            if distance < nearest_distance:
                nearest_distance = distance
                nearest_terms = {mapped_term}
            elif distance == nearest_distance:
                nearest_terms.add(mapped_term)

        if len(nearest_terms) != 1:
            return None
        if nearest_distance / len(term) > 0.20:
            return None
        return next(iter(nearest_terms))

    def _nearest_stopword(self, term: str):
        """Убирает близкие опечатки в общих словах из проверки тематического совпадения."""
        if not MIN_FUZZY_TOKEN_LENGTH <= len(term) <= MAX_FUZZY_TOKEN_LENGTH:
            return None

        max_distance = 1 if len(term) < 10 else 2
        nearest_distance = max_distance + 1
        nearest_words = set()
        candidates = set()
        for variant in self._deletion_variants(term):
            candidates.update(self.query_stopword_deletion_index.get(variant, ()))
        for stopword in candidates:
            distance = self._edit_distance(term, stopword, max_distance)
            if distance is None or distance == 0:
                continue
            if distance < nearest_distance:
                nearest_distance = distance
                nearest_words = {stopword}
            elif distance == nearest_distance:
                nearest_words.add(stopword)

        if not nearest_words or nearest_distance / len(term) > 0.20:
            return None
        return next(iter(nearest_words))

    def _query_tokens(self, query: str) -> List[str]:
        """Стеммирует вопрос и исправляет близкие опечатки по словарю корпуса."""
        words = self._surface_tokens(query)
        word_tokens = []
        corrections = {}
        exact_anchors = 0

        for index, word in enumerate(words):
            synonym = QUERY_SYNONYMS.get(word)
            if synonym is not None:
                token = self._stem_word(synonym)
                word_tokens.append(token)
                if token in self.document_frequency and token not in self.query_stopwords:
                    exact_anchors += 1
                continue

            token = self._stem_word(word)
            word_tokens.append(token)
            if not re.fullmatch(r"[а-я]+", word) or token in self.query_stopwords:
                continue

            if token not in self.document_frequency and word not in self.surface_frequency:
                close_stopword = self._nearest_stopword(token)
                if close_stopword is not None:
                    word_tokens[index] = close_stopword
                    continue

            if token in self.document_frequency:
                exact_anchors += 1
            if len(word) < MIN_FUZZY_TOKEN_LENGTH or word in self.surface_frequency:
                continue

            corrected = self._unique_nearest_term(
                word,
                self.surface_deletion_index,
                self.surface_term_stems,
            )
            if corrected is None:
                corrected = self._unique_nearest_term(token, self.stem_deletion_index)
            if corrected is not None and corrected != token:
                corrections[index] = corrected

        unresolved_terms = [
            token
            for index, token in enumerate(word_tokens)
            if index not in corrections
            and token not in self.query_stopwords
            and token not in self.document_frequency
        ]
        one_specific_correction = (
            len(corrections) == 1
            and not unresolved_terms
            and self.document_frequency.get(next(iter(corrections.values())), 0) <= 8
        )
        # Одно исправленное слово принимается только как сильный однозначный маркер темы.
        allow_corrections = exact_anchors > 0 or len(corrections) >= 2 or one_specific_correction
        if allow_corrections:
            for index, corrected in corrections.items():
                word_tokens[index] = corrected
        return word_tokens

    def query_term_coverage(self, query: str, chunk: Chunk) -> float:
        """Доля IDF-веса содержательных слов вопроса, найденных в одном фрагменте."""
        query_terms = set(self._query_tokens(query)) - self.query_stopwords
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

        tokenized_query = [
            token
            for token in self._query_tokens(query)
            if token not in self.query_stopwords
        ]
        if not tokenized_query:
            return []

        scores = self.bm25.get_scores(tokenized_query)
        ranked_indices = sorted(range(len(scores)), key=lambda i: scores[i], reverse=True)
        return [
            SearchResult(chunk=self.chunks[idx], score=float(scores[idx]))
            for idx in ranked_indices[:top_k]
            if scores[idx] > 0
        ]
