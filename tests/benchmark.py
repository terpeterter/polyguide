"""python -m tests.benchmark --output tests/reports/baseline.json

Локальный прогретый POST /api/ask через TestClient, без внешнего API/LLM.
Эталоны фиксированы в benchmark_questions.json и не строятся по выдаче поиска.
"""
import argparse
from datetime import datetime, timezone
import json
from math import ceil
from pathlib import Path
import platform
import statistics
import subprocess
import sys
from time import perf_counter
from unittest.mock import patch

from starlette.testclient import TestClient

import main
from core.llm_client import LLMClient
from core.schedule_service import ScheduleService
from tests.network_guard import deny_external_network

ROOT = Path(__file__).resolve().parents[1]
DATASET = Path(__file__).with_name("benchmark_questions.json")


def summarize(rows, top_k):
    supported = [r for r in rows if not r["expect_refusal"]]
    unsupported = [r for r in rows if r["expect_refusal"]]
    times = sorted(r["latency_ms"] for r in rows)
    def rate(items, key):
        return round(sum(bool(r[key]) for r in items) / len(items), 4) if items else None
    return {
        "questions": len(rows), "supported": len(supported), "unsupported": len(unsupported),
        "top_k": top_k,
        "source_hit_at_1": rate(supported, "source_hit_at_1"),
        "source_hit_at_k": rate(supported, "source_hit_at_k"),
        "evidence_hit_at_k": rate(supported, "evidence_hit_at_k"),
        "refusal_rate": rate(rows, "refused"),
        "false_refusal_rate": rate(supported, "refused"),
        "correct_refusal_rate": rate(unsupported, "refused"),
        "error_rate": rate(rows, "error"),
        "mean_latency_ms": round(statistics.mean(times), 3) if times else None,
        "p50_latency_ms": round(statistics.median(times), 3) if times else None,
        "p95_latency_ms": round(times[ceil(0.95 * len(times)) - 1], 3) if times else None,
    }


def evidence_matches(source, case):
    """Совпадение содержательного фрагмента, а не одного названия документа."""
    lines = source["snippet"].splitlines()
    while lines and (not lines[0].strip() or lines[0].lstrip().startswith("#")):
        lines.pop(0)
    snippet = " ".join(" ".join(lines).split())
    expected = " ".join(case["expected_answer"].split())
    return source["source"] in case["expected_sources"] and len(snippet) >= 40 and snippet in expected


def run(cases, top_k=3):
    llm = LLMClient()
    llm.api_key = ""
    rows = []
    with patch.object(main, "LLMClient", return_value=llm), patch.object(
        main, "ScheduleService", side_effect=lambda: ScheduleService(use_api=False)
    ), deny_external_network(RuntimeError):
        with TestClient(main.app) as client:
            # Прогрев не входит в метрики; загрузка/индексация также не входят.
            client.post("/api/ask", json={"question": "стипендия", "top_k": top_k}).raise_for_status()
            for case in cases:
                start = perf_counter()
                error = None
                data = {}
                try:
                    response = client.post("/api/ask", json={"question": case["question"], "top_k": top_k})
                    response.raise_for_status()
                    data = response.json()
                except Exception as exc:
                    error = f"{type(exc).__name__}: {exc}"
                elapsed = (perf_counter() - start) * 1000
                sources = data.get("sources", [])
                names = [s["source"] for s in sources]
                expected = set(case["expected_sources"])
                rows.append({
                    **case, "answer": data.get("answer"), "sources": sources,
                    "latency_ms": round(elapsed, 6), "error": error,
                    # used_fallback в текущем RAG означает отсутствие контекста.
                    # Ошибка запроса не приравнивается к корректному отказу.
                    "refused": bool(data.get("used_fallback", False)) if not error else False,
                    "source_hit_at_1": bool(names and names[0] in expected),
                    "source_hit_at_k": bool(expected.intersection(names)),
                    "evidence_hit_at_k": any(evidence_matches(s, case) for s in sources) if expected else False,
                })
    return rows


def main_cli():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "tests/reports/benchmark.json")
    parser.add_argument("--top-k", type=int, choices=range(1, 11), default=3)
    args = parser.parse_args()
    cases = json.loads(DATASET.read_text(encoding="utf-8"))
    rows = run(cases, args.top_k)
    commit = subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True, check=False).stdout.strip()
    report = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "base_commit": commit, "python": platform.python_version(), "platform": platform.platform(),
        "mode": "offline_debug_testclient", "llm_answer_quality_measured": False,
        "dataset_note": "Авторские типовые вопросы по материалам репозитория; не журнал реальных обращений студентов. Эталоны — выдержки из базы, актуальность внешних правил не проверялась.",
        "summary": summarize(rows, args.top_k), "results": rows,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report["summary"], ensure_ascii=False, indent=2))
    print(f"Отчёт: {args.output}")
    return int(any(r["error"] for r in rows))


if __name__ == "__main__":
    raise SystemExit(main_cli())
