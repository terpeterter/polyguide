# AGENTS.md

PolyGuide (ПолиГид) — campus info portal for Moscow Polytech: FastAPI backend + vanilla JS frontend + BM25 RAG assistant. One Python app; the frontend is static files served by the same process. No build step or CI; the offline pytest suite lives in `tests/`.

## Run & verify

```powershell
.\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

- Local `.venv` is Python 3.14; `Dockerfile` pins `python:3.12-slim`. Keep code valid on both.
- Ports `8501–8601` are often reserved on Windows — use `8000`.
- No `.env` needed for offline use: without `LLM_AUTHORIZATION_KEY` (or legacy `LLM_API_KEY`) the assistant runs in debug mode and returns retrieved fragments.
- Frontend has no build/watch step: `frontend/` is mounted at `/`, API at `/api/*`, same origin, relative `fetch` paths in `app.js`.
- Install test dependencies with `.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt`, then run `.\.venv\Scripts\python.exe -m pytest -q`.
- Check dependency advisories with `.\.venv\Scripts\pip-audit.exe -r requirements-dev.txt` (requires network access).
- Run the offline retrieval benchmark with `.\.venv\Scripts\python.exe -m tests.benchmark --output tests/reports/benchmark.json`. It uses 40 author-written questions and does not call external APIs.
- For a manual server check, `GET /api/health` → `{"status":"ok","chunks_loaded":169,...}` on the current heading-aware `.md` loader — chunk count is the fastest signal the corpus loaded.
  - `POST /api/ask` `{"question":"...","top_k":3}` → check `used_fallback` and `sources`.
- When probing `/api/ask` from PowerShell, send UTF-8 bytes (`[Text.Encoding]::UTF8.GetBytes($json)`) and set `[Console]::OutputEncoding`; otherwise Cyrillic is mangled and every query looks like a retrieval failure.

## Gotchas that will bite

- **`LLMClient.generate_answer` подключается к GigaChat** при заданном ключе авторизации; без ключа возвращает отладочную выдержку. Основная переменная — `LLM_AUTHORIZATION_KEY`, старое имя `LLM_API_KEY` поддерживается для существующих `.env`.
- **`LLM_PROVIDER` сейчас поддерживает только `gigachat`.** Для других значений выводится сообщение о неподдерживаемом провайдере.
- **Диалоговый контекст ИИ:** фронтенд передаёт до 8 последних сообщений текущего диалога; история сбрасывается при перезагрузке страницы. Без ключа GigaChat сохраняется отладочный ответ по найденному фрагменту.
- **The index lives in memory.** BM25 is built in the FastAPI `lifespan`; `data/index/` does not exist and is gitignored. Restart the server after editing `data/documents/` or `config/*.json` (both are read once at startup).
- **The static mount is the last line of `main.py`.** Register new `/api/*` routes above it or they get shadowed by the catch-all.
- **Retrieval is BM25 over `\w+` tokens with `ё → е` and Russian Snowball stemming, but no lemmatization.** Different word forms can still weaken matches; keep corpus phrasing and expected queries aligned.
- **Chunking (`core/document_loader.py`):** on `doc_parcer`, `.md` files split by `##` headings (`respect_headings=True`, up to `500` words) while PDFs split into `300–500` word semantic chunks (`clean_text` strips PDF line-break hyphens). `docs/data-guide.md` encodes the formatting rules that make retrieval work; follow it when adding corpus files.
- **Corpus filters are silent.** Files are skipped when the path contains `распоряжение|приказ|бюрократ|bureaucracy|archive`, starts with `.`, or is `README.md`. The current loader uses recursive `Path.rglob`; keep knowledge files in the root of `data/documents/` for review consistency. `data/bureaucracy/` is never indexed.
- **Relevance gate:** `BM25Retriever.search` drops zero-score chunks; `RAGChain` also requires IDF-weighted coverage of non-stopword query terms ≥ `0.30` in the top chunk. This threshold passes the current 40 author-written cases; recheck it against new/real cases before changing it.
- **Schedule is live** from `rasp.dmami.ru` (regex over the landing page for groups, JSON API for the grid). There is no fabricated schedule fallback: offline group list contains only `261-922`, and offline schedule requests return no lessons with an unavailable status. `DEFAULT_POPULAR_GROUPS` controls ordering and offline group-list fallback, not schedule data. Group lists and successfully fetched schedules are cached in memory. `is_online` reflects the most recent upstream result, not a continuous health probe. Calls need browser-like headers (`User-Agent`, `Referer`, `X-Requested-With`). The chat can summarize a selected group's day or week outside the RAG corpus; group and session come from the schedule controls, and a short follow-up can reuse recent chat context.
- **Security:** Same-origin frontend/API is the default. Cross-origin development requires an explicit comma-separated `POLYGUIDE_CORS_ORIGINS` allowlist. Security headers and a CSP are applied in `main.py`; API responses are not cached; POST/PUT/PATCH bodies are capped at 128 KiB; `/api/ask` and `/api/ask/stream` are limited to 10 requests/minute/IP per process by default. A multi-instance deployment needs a shared rate-limit store; provider spend caps still need configuration outside the app. `pip-audit` is included in dev requirements for manual dependency checks.

## Architecture / ownership

- `main.py` — API routes, Pydantic models, startup wiring, static mount (team lead).
- `core/` — module boundaries match the team assignments in `project-plan.md`. `core/__init__.py` (`Chunk`, `SearchResult`) is the shared contract: changing it touches every module.
- `config/faq.json` and `config/contacts.json` — served verbatim by `/api/faq` and `/api/contacts`, filtered by substring in Python, no index.
- `frontend/` — `index.html`, `styles.css`, `app.js`; 5 sections, all UI text in Russian.
- Docs: `project-plan.md` (spec, API contract table, roadmap), `docs/data-guide.md` (corpus rules), `docs/triz-and-security.md`.

## Conventions

- Everything user-facing is Russian: UI strings, docs, prompts, commit messages. Match it; don't translate.
- Commit messages: Conventional Commits prefix + Russian description (`feat: ...`, `fix: ...`, `docs: ...`).
- `main` is branch-protected: work in `feature/*`, open a PR, no direct commits.
- Data policy: public sources only, zero PII (see `docs/data-guide.md`) — no scraping the student portal, no personal data in fixtures.

## Текущий статус проекта (обновлено 21.12.2026)

- **База знаний (`data/documents/`, `config/faq.json`, `config/contacts.json`):** исходная база в `main` — 17 `.md` файлов, 53 FAQ в 6 категориях, 18 подразделений; в текущей рабочей копии — 28 `.md` файлов, 88 FAQ и 28 подразделений.
- **Документация и материалы защиты (`docs/`):** ГОТОВО в `main` — `docs/data-guide.md`, актуальный `docs/triz-and-security.md` (FastAPI/JS/Render), `docs/research/` (JTBD, карта болей, презентация; изолированы от ИИ-ассистента).
- **Тимлид (архитектура): Пётр.**
- **Модуль 1 (`core/document_loader.py`, Михаил):** ГОТОВО в `main` — 300–500 слов для PDF + разбивка `.md` по `##`-заголовкам (`respect_headings=True`), очистка PDF-переносов.
- **Модуль 2 (`core/retriever.py`, Николай и Атаулла):** ГОТОВО в `main` — русская нормализация `ё → е`, Snowball-стемминг и отдельный экземпляр стеммера для каждого потока; добавлены проверки поиска.
- **Модуль 3 (`core/llm_client.py`, Тимур):** интеграция GigaChat подключена; тимлид подтвердил работу GigaChat в опубликованной версии 15.12.2026. Секреты остаются только в локальном `.env` или настройках окружения Render, не в Git.
- **Модуль 4 (`frontend/`, Елисей и Богдан):** ГОТОВО в `main` — обновлённый дизайн, светлая/тёмная тема, глобальный поиск, экспорт расписания `.ics`, плавающий виджет ИИ; баги ревью и UI исправлены.
- **Модуль 5 (`tests/`, Даниил):** 111 автотестов пройдены 15.12.2026. Офлайн-бенчмарк из 40 авторских вопросов: правильный источник в топ-3 — 34/34, правильная выдержка — 34/34, отказы на внебазовые вопросы — 6/6, ложные отказы — 0/34. См. [`docs/пояснительная_записка.md`](docs/пояснительная_записка.md) и [`tests/reports/benchmark.json`](tests/reports/benchmark.json).
- **Текущая проверка:** офлайн-набор авторский, не реальные обращения студентов. Обезличенные полевые вопросы — возможное продолжение исследования, если их потребует защита; персональные данные в репозиторий не добавлять.
- **Недавняя полировка:** тематические отказы, favicon и показ сгруппированных источников со ссылками на первоисточники, когда URL содержится в материале.
