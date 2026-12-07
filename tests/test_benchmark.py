import json

import pytest

from tests.benchmark import DATASET, evidence_matches, summarize

CASES = json.loads(DATASET.read_text(encoding="utf-8"))


def test_dataset_size_and_unique_questions():
    assert 30 <= len(CASES) <= 50
    assert len({c["id"] for c in CASES}) == len(CASES)
    assert len({c["question"].strip().casefold() for c in CASES}) == len(CASES)
    assert any(c["expect_refusal"] for c in CASES)
    assert any(not c["expect_refusal"] for c in CASES)


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["id"])
def test_golden_answers_have_evidence(root, case):
    assert case["question"].strip() and case["expected_answer"].strip()
    if case["expect_refusal"]:
        assert case["expected_sources"] == []
        return
    assert case["expected_sources"] and case["expected_section"]
    for source in case["expected_sources"]:
        path = root / "data/documents" / source
        assert path.parent == root / "data/documents"
        text = path.read_text(encoding="utf-8")
        assert case["expected_section"] in text
        assert case["expected_answer"] in text


def test_metrics_denominators_and_percentile():
    rows = [
        dict(expect_refusal=False, source_hit_at_1=True, source_hit_at_k=True, evidence_hit_at_k=True, refused=False, error=None, latency_ms=1),
        dict(expect_refusal=False, source_hit_at_1=False, source_hit_at_k=False, evidence_hit_at_k=False, refused=True, error=None, latency_ms=3),
        dict(expect_refusal=True, source_hit_at_1=False, source_hit_at_k=False, evidence_hit_at_k=False, refused=True, error=None, latency_ms=10),
    ]
    metrics = summarize(rows, 3)
    assert metrics["source_hit_at_k"] == 0.5
    assert metrics["evidence_hit_at_k"] == 0.5
    assert metrics["false_refusal_rate"] == 0.5
    assert metrics["correct_refusal_rate"] == 1
    assert metrics["refusal_rate"] == 0.6667
    assert metrics["p50_latency_ms"] == 3
    assert metrics["p95_latency_ms"] == 10
    assert metrics["error_rate"] == 0


def test_evidence_matching_ignores_heading_but_requires_content():
    answer = "Это достаточно длинный содержательный текст эталонного ответа для проверки совпадения."
    case = {"expected_sources": ["test.md"], "expected_answer": answer}
    assert evidence_matches({"source": "test.md", "snippet": "## Раздел\n" + answer[:65]}, case)
    assert not evidence_matches({"source": "test.md", "snippet": "## Только заголовок"}, case)
    assert not evidence_matches({"source": "wrong.md", "snippet": answer}, case)
