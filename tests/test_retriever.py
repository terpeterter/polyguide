import pytest

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from core import Chunk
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


def test_yo_and_e_are_equivalent(retriever):
    assert retriever.search("приемная")[0].chunk.source == "contacts.md"
    assert retriever.search("приёмная")[0].chunk.source == "contacts.md"


def test_russian_inflections_match(retriever):
    assert retriever.search("стипендию")[0].chunk.source == "stipendii.md"
    assert retriever.search("стипендия")[0].chunk.source == "stipendii.md"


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
