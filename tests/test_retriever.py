import pytest

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from core import Chunk
from core.rag_chain import RAGChain
from core.retriever import BM25Retriever


@pytest.fixture
def retriever():
    chunks = [
        Chunk(text="Приёмная комиссия принимает документы", source="contacts.md"),
        Chunk(text="Стипендия студенту назначается студентам", source="stipendii.md"),
        Chunk(text="Расписание занятий для студентов", source="schedule.md"),
        Chunk(text="Общежитие студентов университета", source="dorm.md"),
    ]
    return BM25Retriever(chunks)


class StubLLMClient:
    def __init__(self, rewritten_query=None):
        self.rewritten_query = rewritten_query
        self.rewrite_calls = 0

    def rewrite_query(self, query):
        self.rewrite_calls += 1
        return self.rewritten_query or query

    def generate_answer(self, query, context_chunks):
        return "Найден ответ." if context_chunks else "Контекст не найден."


def test_yo_and_e_are_equivalent(retriever):
    assert retriever.search("приемная")[0].chunk.source == "contacts.md"
    assert retriever.search("приёмная")[0].chunk.source == "contacts.md"


def test_russian_inflections_match(retriever):
    assert retriever.search("стипендию")[0].chunk.source == "stipendii.md"
    assert retriever.search("стипендия")[0].chunk.source == "stipendii.md"


@pytest.mark.parametrize("student_typo", ["стуенту", "студнету"])
def test_search_corrects_a_typo_using_an_exact_query_anchor(retriever, student_typo):
    query = f"{student_typo} стипендию"
    results = retriever.search(query)

    assert results[0].chunk.source == "stipendii.md"
    assert retriever.query_term_coverage(query, results[0].chunk) > 0.9


def test_typo_recovery_passes_the_rag_relevance_gate(retriever):
    chain = RAGChain(retriever, StubLLMClient())
    response = chain.ask("стуенту стипендию")

    assert response.used_fallback is False
    assert response.sources[0].source == "stipendii.md"


def test_rag_rewrites_once_only_after_initial_search_fails(retriever):
    llm = StubLLMClient(rewritten_query="стипендия студенту")
    chain = RAGChain(retriever, llm)

    response = chain.ask("что такое стипка")

    assert response.used_fallback is False
    assert response.sources[0].source == "stipendii.md"
    assert llm.rewrite_calls == 1


@pytest.mark.parametrize("question", ["чо по общаге", "че по общага"])
def test_search_maps_colloquial_dormitory_terms(retriever, question):
    llm = StubLLMClient()
    chain = RAGChain(retriever, llm)
    response = chain.ask(question)

    assert response.used_fallback is False
    assert response.sources[0].source == "dorm.md"
    assert llm.rewrite_calls == 0


def test_search_does_not_fuzzily_match_an_unrelated_query(retriever):
    assert retriever.search("погода в тольятти") == []


def test_query_without_words_returns_no_results(retriever):
    assert retriever.search("!!!") == []


def test_empty_or_tokenless_corpus_returns_no_results():
    assert BM25Retriever([]).search("вопрос") == []
    tokenless = BM25Retriever([Chunk(text="!!!", source="empty.md")])
    assert tokenless.search("вопрос") == []


def test_stemmer_is_thread_local(retriever):
    barrier = Barrier(2)

    def get_worker_stemmer():
        stemmer = retriever._get_stemmer()
        barrier.wait(timeout=5)
        return stemmer

    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(get_worker_stemmer) for _ in range(2)]
        worker_stemmers = [future.result(timeout=10) for future in futures]

    assert worker_stemmers[0] is not worker_stemmers[1]
    assert retriever._get_stemmer() not in worker_stemmers
