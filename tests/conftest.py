from pathlib import Path

import pytest
from starlette.testclient import TestClient

import main
from core.llm_client import LLMClient
from core.schedule_service import ScheduleService
from tests.network_guard import deny_external_network

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="session")
def root():
    return ROOT


@pytest.fixture(autouse=True)
def block_network():
    """Тесты не должны обращаться к расписанию или платным API."""
    with deny_external_network():
        yield


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(main, "ScheduleService", lambda: ScheduleService(use_api=False))
    monkeypatch.setenv("POLYGUIDE_DISABLE_RATE_LIMIT", "1")
    # Явное обнуление атрибута: dotenv уже мог прочитать локальный .env.
    def offline_llm():
        llm = LLMClient()
        llm.api_key = ""
        return llm
    monkeypatch.setattr(main, "LLMClient", offline_llm)
    with TestClient(main.app) as test_client:
        yield test_client
