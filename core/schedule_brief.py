"""Короткие ответы чата по текущему расписанию учебной группы."""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import re
from typing import Dict, List, Optional

from core.schedule_service import DAYS_ORDER, Lesson, ScheduleService


_GROUP_RE = re.compile(r"(?<!\d)(\d{2,4}\s*[-–]\s*\d{2,4})(?!\d)")
_SCHEDULE_TERM_RE = re.compile(r"\b(?:расписани\w*|пар\w*|заняти\w*)\b", re.IGNORECASE)
_INFO_ONLY_RE = re.compile(
    r"\b(?:где\s+(?:посмотреть|найти|открыть)|ссылк\w*\s+на|"
    r"празднич\w*|каникул\w*|график\s+учебного\s+процесса|"
    r"расписани\w*\s+(?:звонков|пересдач))\b",
    re.IGNORECASE,
)
_DAY_NAMES = [*DAYS_ORDER, "Воскресенье"]
_DAY_PREFIXES = (
    "понедельник",
    "вторник",
    "сред",
    "четверг",
    "пятниц",
    "суббот",
    "воскресень",
)
_RELATIVE_DAY_RE = re.compile(
    r"\b(?:сегодня|сегодняшн\w*|завтра|завтрашн\w*|послезавтра)\b",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class ScheduleBrief:
    """Готовый ответ по расписанию или просьба уточнить номер группы."""

    answer: str
    group: Optional[str]
    session: int
    used_fallback: bool = False


def build_schedule_brief(
    question: str,
    history: Optional[List[Dict[str, str]]],
    selected_group: Optional[str],
    session: int,
    schedule_service: ScheduleService,
) -> Optional[ScheduleBrief]:
    """Возвращает краткое сводное расписание только для запросов о парах."""
    if not _is_schedule_request(question, history):
        return None

    group = _find_group(question)
    last_user_question = _last_user_question(history)
    if not group and last_user_question and _SCHEDULE_TERM_RE.search(last_user_question):
        group = _find_group(last_user_question)
    if not group:
        group = _normalize_group(selected_group or "")
    if not group:
        return ScheduleBrief(
            answer="Напиши номер своей группы (например, 261-922), и я коротко перескажу расписание.",
            group=None,
            session=session,
            used_fallback=True,
        )

    safe_session = 1 if session == 1 else 0
    day = _resolve_day(question)
    if day is None and last_user_question and _SCHEDULE_TERM_RE.search(last_user_question):
        day = _resolve_day(last_user_question)

    try:
        if day:
            lessons_by_day = {day: schedule_service.get_schedule(group, day, session=safe_session)}
        else:
            lessons_by_day = {
                day_name: schedule_service.get_schedule(group, day_name, session=safe_session)
                for day_name in DAYS_ORDER
            }
    except Exception:
        return ScheduleBrief(
            answer=(
                f"Не получилось загрузить расписание группы {group}. "
                "Попробуй ещё раз или открой вкладку «Расписание»."
            ),
            group=group,
            session=safe_session,
            used_fallback=True,
        )

    if not schedule_service.has_cached_schedule(group, safe_session) and not any(lessons_by_day.values()):
        return ScheduleBrief(
            answer=(
                f"Сейчас не удалось получить расписание группы {group} из сервиса. "
                "Попробуй позже или проверь вкладку «Расписание»."
            ),
            group=group,
            session=safe_session,
            used_fallback=True,
        )

    mode = "в режиме сессии" if safe_session else "в учебном семестре"
    if day:
        lessons = lessons_by_day[day]
        if not lessons:
            return ScheduleBrief(
                answer=f"На {day.lower()} у группы {group} занятий нет ({mode}).",
                group=group,
                session=safe_session,
            )
        ordered = sorted(lessons, key=lambda lesson: (lesson.number, lesson.time_start))
        noun = _lesson_count(len(ordered))
        lines = [
            f"У группы {group} на {day.lower()} — {len(ordered)} {noun} ({mode}):"
        ]
        lines.extend(f"• {_format_lesson(lesson)}" for lesson in ordered)
        return ScheduleBrief(
            answer="\n".join(lines),
            group=group,
            session=safe_session,
        )

    active_days = [(day_name, lessons) for day_name, lessons in lessons_by_day.items() if lessons]
    if not active_days:
        return ScheduleBrief(
            answer=f"В расписании группы {group} на эту неделю занятий не найдено ({mode}).",
            group=group,
            session=safe_session,
        )

    total_lessons = sum(len(lessons) for _, lessons in active_days)
    lines = [
        f"На неделе у группы {group} — {total_lessons} {_lesson_count(total_lessons)} в {len(active_days)} {_day_count(len(active_days))} ({mode}):"
    ]
    for day_name, lessons in active_days:
        ordered = sorted(lessons, key=lambda lesson: (lesson.number, lesson.time_start))
        first = min(ordered, key=lambda lesson: lesson.time_start)
        last = max(ordered, key=lambda lesson: lesson.time_end)
        lines.append(
            f"• {day_name}: {len(ordered)} {_lesson_count(len(ordered))}, "
            f"{first.time_start}–{last.time_end}"
        )
    return ScheduleBrief(
        answer="\n".join(lines),
        group=group,
        session=safe_session,
    )


def _is_schedule_request(question: str, history: Optional[List[Dict[str, str]]]) -> bool:
    if _INFO_ONLY_RE.search(question):
        return bool(_find_group(question))
    if _SCHEDULE_TERM_RE.search(question):
        return True
    if _find_group(question) and _resolve_day(question):
        return True

    last_user_question = _last_user_question(history)
    return bool(
        last_user_question
        and _SCHEDULE_TERM_RE.search(last_user_question)
        and _resolve_day(question)
    )


def _last_user_question(history: Optional[List[Dict[str, str]]]) -> str:
    for turn in reversed(history or []):
        if turn.get("role") == "user" and turn.get("content", "").strip():
            return turn["content"].strip()
    return ""


def _find_group(text: str) -> Optional[str]:
    match = _GROUP_RE.search(text or "")
    return _normalize_group(match.group(1)) if match else None


def _normalize_group(group: str) -> Optional[str]:
    normalized = re.sub(r"\s+", "", group).replace("–", "-")
    return normalized if _GROUP_RE.fullmatch(normalized) else None


def _resolve_day(text: str) -> Optional[str]:
    lowered = (text or "").casefold()
    for day_name, prefix in zip(_DAY_NAMES, _DAY_PREFIXES):
        if prefix in lowered:
            return day_name
    relative = _RELATIVE_DAY_RE.search(lowered)
    if not relative:
        return None

    term = relative.group(0).casefold()
    offset = 0 if term.startswith("сегодня") else 1 if term.startswith("завтра") else 2
    moscow_today = datetime.now(timezone.utc) + timedelta(hours=3)
    return _DAY_NAMES[(moscow_today.weekday() + offset) % 7]


def _lesson_count(count: int) -> str:
    last_two = count % 100
    last = count % 10
    if 11 <= last_two <= 14:
        return "пар"
    if last == 1:
        return "пара"
    if 2 <= last <= 4:
        return "пары"
    return "пар"


def _day_count(count: int) -> str:
    if count % 10 == 1 and count % 100 != 11:
        return "день"
    return "дня"


def _format_lesson(lesson: Lesson) -> str:
    parts = [f"{lesson.number}-я пара, {lesson.time_start}–{lesson.time_end}: {lesson.subject}"]
    if lesson.lesson_type:
        parts.append(lesson.lesson_type.lower())
    room = lesson.room.strip()
    if room:
        parts.append(f"ауд. {room}")
    return " · ".join(parts)
