import json

import pytest

from core.schedule_service import DAYS_ORDER, Lesson


def test_health(client):
    data = client.get("/api/health").json()
    assert data["status"] == "ok"
    assert data["chunks_loaded"] > 0
    assert isinstance(data["schedule_online"], bool)


@pytest.mark.parametrize("endpoint,key", [("faq", "categories"), ("contacts", "departments")])
def test_directories_and_search(client, endpoint, key):
    response = client.get(f"/api/{endpoint}")
    assert response.status_code == 200
    records = response.json()[key]
    assert records
    field = "title" if endpoint == "faq" else "name"
    query = records[0]["items"][0]["question"] if endpoint == "faq" else records[0][field]
    result = client.get(f"/api/{endpoint}", params={"q": f" {query.upper()} "}).json()
    assert result[key]
    assert result["query"] == query.upper()
    assert client.get(f"/api/{endpoint}", params={"q": "zzzxqv987654"}).json()[key] == []
    assert client.get(f"/api/{endpoint}", params={"q": "   "}).json()[key] == records
    for record in result[key]:
        if endpoint == "faq":
            assert all(query.casefold() in (item["question"] + " " + item["answer"]).casefold() for item in record["items"])
        else:
            assert query.casefold() in (record["name"] + " " + record["description"]).casefold()


def test_groups(client):
    response = client.get("/api/groups")
    assert response.status_code == 200
    data = response.json()
    assert data["total"] == len(data["groups"]) > 0
    assert isinstance(data["is_online"], bool)


def test_schedule_day_week_unknown_group(client, monkeypatch):
    lesson = Lesson(1, "09:00", "10:30", "Тестовая пара", "Лекция", "", "А-101", "")
    service = client.app.state.schedule_service

    def fake_get_schedule(group, day_of_week, session=0):
        return [lesson] if group == "261-922" and day_of_week == "Понедельник" else []

    monkeypatch.setattr(service, "get_schedule", fake_get_schedule)
    response = client.get("/api/schedule", params={"group": " 261-922 ", "day": " понедельник "})
    assert response.status_code == 200
    day = response.json()
    assert day["day"] == "Понедельник" and day["group"] == "261-922"
    assert len(day["lessons"]) == 1
    assert day["lessons"][0]["subject"] == "Тестовая пара"
    week = client.get("/api/schedule", params={"group": "261-922"}).json()
    assert set(week["days"]) == set(DAYS_ORDER)
    assert week["days"]["Понедельник"] == day["lessons"]
    unknown = client.get("/api/schedule", params={"group": "261-922", "day": "Воскресенье", "session": 1}).json()
    assert unknown["lessons"] == [] and unknown["session"] == 1


@pytest.mark.parametrize("params,status", [({}, 422), ({"group": ""}, 422), ({"group": " "}, 400), ({"group": "unknown"}, 400), ({"group": "261-922", "day": "Вчера"}, 400), ({"group": "261-922", "session": 2}, 422), ({"group": "261-922", "session": -1}, 422)])
def test_schedule_validation(client, params, status):
    assert client.get("/api/schedule", params=params).status_code == status


def test_ask_with_sources(client):
    response = client.post("/api/ask", json={"question": "Как оформить академический отпуск?", "top_k": 3})
    assert response.status_code == 200
    data = response.json()
    assert data["answer"] and data["used_fallback"] is False
    assert 1 <= len(data["sources"]) <= 3
    for source in data["sources"]:
        assert source["source"] and source["snippet"] and source["score"] > 0


def test_ask_stream_emits_sources_and_text_fragments(client, monkeypatch):
    rag_chain = client.app.state.rag_chain

    def fake_stream_answer(query, context_chunks):
        assert context_chunks
        yield "Ответ "
        yield "поступает частями."

    monkeypatch.setattr(rag_chain.llm_client, "stream_answer", fake_stream_answer)
    response = client.post(
        "/api/ask/stream",
        json={"question": "Как оформить академический отпуск?", "top_k": 3},
    )

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    events = [
        json.loads(block.removeprefix("data: "))
        for block in response.text.strip().split("\n\n")
        if block.strip()
    ]
    assert events[0]["type"] == "meta"
    assert events[0]["used_fallback"] is False
    assert events[0]["sources"]
    assert [event["text"] for event in events if event["type"] == "delta"] == [
        "Ответ ",
        "поступает частями.",
    ]
    assert events[-1]["type"] == "done"


@pytest.mark.parametrize(
    "question,expected_source",
    [
        ("По каким причнам стуент может взять академ?", "akademicheskiy_otpusk.md"),
        ("Какой адрес у личного кабиета студнта?", "lichnyi_kabinet_i_it_servisy.md"),
        ("чо по общаге", "obshchezhitiya.md"),
        ("че по общага", "obshchezhitiya.md"),
    ],
)
def test_ask_recovers_sources_with_typoed_terms(client, question, expected_source):
    response = client.post("/api/ask", json={"question": question, "top_k": 3})
    assert response.status_code == 200
    data = response.json()

    assert data["used_fallback"] is False
    assert expected_source in {source["source"] for source in data["sources"]}


@pytest.mark.parametrize("question", ["   ", "zxqv987654", "!!!"])
def test_ask_without_context(client, question):
    response = client.post("/api/ask", json={"question": question})
    assert response.status_code == 200
    data = response.json()
    assert data["sources"] == [] and data["used_fallback"] is True
    assert data["answer"]


@pytest.mark.parametrize("payload", [{}, {"question": ""}, {"question": "a" * 1001}, {"question": "test", "top_k": 0}, {"question": "test", "top_k": 11}, {"question": "test", "top_k": "abc"}])
def test_ask_validation(client, payload):
    assert client.post("/api/ask", json=payload).status_code == 422


def test_offline_schedule_status():
    from core.schedule_service import ScheduleService
    service = ScheduleService(use_api=False)
    service.get_available_groups()
    assert service.is_online is False


@pytest.mark.parametrize("question", [
    "Как приготовить пасту карбонара?",
    "Какая погода завтра в Тольятти?",
    "Сколько стоит билет на самолёт до Владивостока?",
    "Кто выиграет чемпионат мира по футболу?",
    "Какой курс биткоина прямо сейчас?",
    "Помоги выбрать видеокарту для игрового компьютера",
])
def test_ask_off_topic_questions_returns_refusal(client, question):
    response = client.post("/api/ask", json={"question": question, "top_k": 3})
    assert response.status_code == 200
    data = response.json()
    assert data["sources"] == []
    assert data["used_fallback"] is True
    assert "нет информации" in data["answer"].casefold()
