"use strict";

const DAYS_ORDER = ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота"];
const JS_DAY_TO_RU = {
    0: "Воскресенье",
    1: "Понедельник",
    2: "Вторник",
    3: "Среда",
    4: "Четверг",
    5: "Пятница",
    6: "Суббота",
};

const RU_MONTHS_SHORT = {
    "янв": 0,
    "фев": 1,
    "мар": 2,
    "апр": 3,
    "май": 4,
    "мая": 4,
    "июн": 5,
    "июл": 6,
    "авг": 7,
    "сен": 8,
    "окт": 9,
    "ноя": 10,
    "дек": 11,
};

const RU_MONTHS_GEN = [
    "янв", "фев", "мар", "апр", "мая", "июн",
    "июл", "авг", "сен", "окт", "ноя", "дек",
];

const STORAGE_KEYS = {
    theme: "polyguide_theme",
    role: "polyguide_role",
    group: "polyguide_group",
    day: "polyguide_day",
    weekMode: "polyguide_week_mode",
    session: "polyguide_session",
};

const ROLE_SPOTLIGHTS = {
    student: {
        title: "🎓 Режим студента",
        body: "Ниже показаны пары на сегодня для выбранной группы. Полную неделю, экзамены и экспорт в календарь смотрите во вкладке «Расписание».",
    },
    applicant: {
        title: "🎒 Приёмная комиссия (Абитуриентам)",
        body: "ул. Большая Семёновская, д. 38, корп. В, ауд. В-105 · Тел.: +7 (495) 223-05-23 · Email: priem@mospolytech.ru",
    },
    parent: {
        title: "👨‍👩‍👧 Договорной отдел (Родителям)",
        body: "ул. Большая Семёновская, д. 38, корп. А, каб. А-303 · Материнский капитал, налоговый вычет 13%, рассрочка оплаты · Тел.: +7 (495) 223-05-40",
    },
    staff: {
        title: "🏛️ Режим сотрудника и гостя",
        body: "Доступны расписание учебных групп, регламенты университета в базе знаний, контакты подразделений и ИИ-консультант.",
    },
};

function storageGet(key, fallback) {
    try {
        const val = localStorage.getItem(key);
        return val !== null ? val : fallback;
    } catch {
        return fallback;
    }
}

function storageSet(key, value) {
    try {
        localStorage.setItem(key, String(value));
    } catch {
        // Игнорируем ошибку квоты или приватного режима
    }
}

const VALID_ROLES = new Set(Object.keys(ROLE_SPOTLIGHTS));
const VALID_DAYS = new Set(["ALL", ...DAYS_ORDER]);
const VALID_WEEK_MODES = new Set(["current", "next", "prev", "all"]);

const VALID_THEMES = new Set(["light", "dark", "arzamas"]);
const savedTheme = storageGet(STORAGE_KEYS.theme, "light");
const savedRole = storageGet(STORAGE_KEYS.role, "student");
const savedDay = storageGet(STORAGE_KEYS.day, "");
const savedWeekMode = storageGet(STORAGE_KEYS.weekMode, "current");
const savedSession = Number(storageGet(STORAGE_KEYS.session, "0"));

const state = {
    theme: VALID_THEMES.has(savedTheme) ? savedTheme : "light",
    role: VALID_ROLES.has(savedRole) ? savedRole : "student",
    groups: [],
    selectedGroup: storageGet(STORAGE_KEYS.group, "241-321") || "241-321",
    selectedDay: VALID_DAYS.has(savedDay) ? savedDay : getDefaultDayName(),
    weekMode: VALID_WEEK_MODES.has(savedWeekMode) ? savedWeekMode : "current",
    session: savedSession === 1 ? 1 : 0,
    scheduleCache: new Map(),
    scheduleReqId: 0,
    todayReqId: 0,
    faqCategories: [],
    contacts: [],
    selectedFaqCategory: "ALL",
    wikiQuery: "",
};

function getDefaultDayName() {
    const todayName = JS_DAY_TO_RU[new Date().getDay()] || "Понедельник";
    return todayName === "Воскресенье" ? "Понедельник" : todayName;
}

function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function formatAssistantText(text) {
    const safe = escapeHtml(text);
    const lines = safe.split("\n").map((line) => {
        if (/^#{1,6}\s+/.test(line)) {
            return `<strong>${line.replace(/^#{1,6}\s+/, "")}</strong>`;
        }
        if (/^&gt;\s?/.test(line)) {
            return `<span class="msg-quote">${line.replace(/^&gt;\s?/, "")}</span>`;
        }
        return line;
    });
    return lines
        .join("<br>")
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
        .replace(/(^|[^\*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
}

function safeHttpUrl(url) {
    if (typeof url !== "string") {
        return null;
    }
    const trimmed = url.trim();
    return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

function stripHtmlTags(raw) {
    return String(raw || "")
        .replace(/<[^>]*>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function formatRoomHtml(roomText) {
    const raw = String(roomText || "").trim();
    if (!raw) {
        return "Аудитория не указана";
    }
    const anchorRegex = /<a\s+[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let result = "";
    let lastIndex = 0;
    let match;

    while ((match = anchorRegex.exec(raw)) !== null) {
        result += escapeHtml(raw.slice(lastIndex, match.index));
        const url = match[1];
        const label = match[2].replace(/<[^>]*>/g, "").trim() || url;
        result += `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
        lastIndex = anchorRegex.lastIndex;
    }
    result += escapeHtml(raw.slice(lastIndex));
    return result;
}

function formatSourceHtml(sourceText) {
    const raw = String(sourceText || "Регламент университета").trim();
    const urlRegex = /(https?:\/\/[^\s)]+)/gi;
    let result = "";
    let lastIndex = 0;
    let match;

    while ((match = urlRegex.exec(raw)) !== null) {
        result += escapeHtml(raw.slice(lastIndex, match.index));
        const url = safeHttpUrl(match[1]);
        if (url) {
            result += `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(url)}</a>`;
        } else {
            result += escapeHtml(match[1]);
        }
        lastIndex = urlRegex.lastIndex;
    }
    result += escapeHtml(raw.slice(lastIndex));
    return result;
}

function applyTheme(theme) {
    const normalized = VALID_THEMES.has(theme) ? theme : "light";
    state.theme = normalized;
    if (normalized === "light") {
        delete document.documentElement.dataset.theme;
    } else {
        document.documentElement.dataset.theme = normalized;
    }
    storageSet(STORAGE_KEYS.theme, normalized);

    const btn = document.getElementById("themeToggleBtn");
    const icon = document.getElementById("themeToggleIcon");
    const label = document.getElementById("themeToggleLabel");
    if (btn && icon && label) {
        btn.setAttribute("aria-pressed", String(normalized !== "light"));
        if (normalized === "dark") {
            icon.textContent = "☀️";
            label.textContent = "Светлая";
        } else if (normalized === "arzamas") {
            icon.textContent = "🍒";
            label.textContent = "Арзамас";
        } else {
            icon.textContent = "🌙";
            label.textContent = "Тёмная";
        }
    }

    renderWikiEasterEgg();
}

function renderWikiEasterEgg() {
    const banner = document.getElementById("wikiEasterEggBanner");
    if (!banner) {
        return;
    }
    const q = state.wikiQuery.trim().toLowerCase();
    if (!q.includes("арзамас")) {
        banner.classList.add("hidden");
        banner.innerHTML = "";
        return;
    }
    const isArzamas = state.theme === "arzamas";
    const btnText = isArzamas
        ? "☀️ Вернуть обычную тему"
        : "🍒 Включить бордово-белую тему";
    banner.classList.remove("hidden");
    banner.innerHTML = `
        <span>✨ <strong>Секретный режим «Арзамас» найден!</strong> ${isArzamas ? "Бордово-белая тема сейчас активна." : "Можно переключить оформление портала в бордово-белую палитру."}</span>
        <button id="wikiArzamasBtn" class="card-action" type="button">${btnText}</button>
    `;
    const btn = document.getElementById("wikiArzamasBtn");
    if (btn) {
        btn.addEventListener("click", () => {
            applyTheme(state.theme === "arzamas" ? "light" : "arzamas");
        });
    }
}

async function fetchJson(url, options = {}) {
    const response = await fetch(url, options);
    if (!response.ok) {
        let detail = `HTTP ${response.status}`;
        try {
            const errBody = await response.json();
            if (errBody && errBody.detail) {
                detail = errBody.detail;
            }
        } catch {
            // Игнорируем ошибку разбора тела ошибки
        }
        throw new Error(detail);
    }
    return response.json();
}

function switchTab(tabId) {
    document.querySelectorAll(".tab-btn").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.tab === tabId);
    });
    document.querySelectorAll(".tab-panel").forEach((panel) => {
        panel.classList.toggle("active", panel.id === `tab-${tabId}`);
    });

    const fab = document.getElementById("floatingAiFab");
    const win = document.getElementById("floatingAiWindow");
    if (fab) {
        fab.classList.toggle("hidden", tabId === "assistant");
    }
    if (tabId === "assistant" && win && !win.classList.contains("hidden")) {
        win.classList.add("hidden");
        if (fab) {
            fab.setAttribute("aria-expanded", "false");
        }
    }
    window.scrollTo(0, 0);
}

function getBadgeClass(lessonType) {
    const lower = String(lessonType || "").toLowerCase();
    if (lower.includes("лекц")) {
        return "lecture";
    }
    if (lower.includes("лаб")) {
        return "lab";
    }
    return "";
}

/* ---------- Работа с датами учебной недели ---------- */

function getMondayOfWeek(offsetWeeks = 0) {
    const now = new Date();
    const day = now.getDay(); // 0 = Вс, 1 = Пн ... 6 = Сб
    const diffToMon = day === 0 ? 1 : 1 - day; // в воскресенье показываем ближайшую неделю
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMon + offsetWeeks * 7);
    monday.setHours(0, 0, 0, 0);
    return monday;
}

function getWeekBounds(offsetWeeks = 0) {
    const monday = getMondayOfWeek(offsetWeeks);
    const saturday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 5, 23, 59, 59, 999);
    return { monday, saturday };
}

function formatShortRuDate(dt) {
    return `${dt.getDate()} ${RU_MONTHS_GEN[dt.getMonth()]}`;
}

function parseRuTokenDate(token, refDate) {
    const clean = token.trim().toLowerCase();
    // Формат "01 сен" / "9 фев"
    const textMatch = clean.match(/^(\d{1,2})\s+([а-яё]{3,})/i);
    if (textMatch) {
        const day = Number(textMatch[1]);
        const monKey = textMatch[2].slice(0, 3);
        const month = RU_MONTHS_SHORT[monKey];
        if (month !== undefined && day >= 1 && day <= 31) {
            const refYear = refDate.getFullYear();
            const refMonth = refDate.getMonth();
            let year = refYear;
            if (refMonth >= 8 && month < 8) {
                year = refYear + 1;
            } else if (refMonth < 8 && month >= 8) {
                year = refYear - 1;
            }
            return new Date(year, month, day);
        }
    }
    // Формат "01.09" / "01.09.2026"
    const numMatch = clean.match(/^(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?$/);
    if (numMatch) {
        const day = Number(numMatch[1]);
        const month = Number(numMatch[2]) - 1;
        let year = numMatch[3] ? Number(numMatch[3]) : refDate.getFullYear();
        if (year < 100) {
            year += 2000;
        }
        return new Date(year, month, day);
    }
    return null;
}

function isLessonInWeek(lesson, offsetWeeks) {
    const rawDates = String(lesson.dates || "").trim();
    if (!rawDates) {
        return true;
    }
    const { monday, saturday } = getWeekBounds(offsetWeeks);
    const parts = rawDates.split(/\s*[-–—]\s*/);

    if (parts.length === 2) {
        const start = parseRuTokenDate(parts[0], monday);
        const end = parseRuTokenDate(parts[1], monday);
        if (start && end) {
            start.setHours(0, 0, 0, 0);
            end.setHours(23, 59, 59, 999);
            return start <= saturday && end >= monday;
        }
    } else if (parts.length === 1) {
        const single = parseRuTokenDate(parts[0], monday);
        if (single) {
            single.setHours(12, 0, 0, 0);
            return single >= monday && single <= saturday;
        }
    }
    return true;
}

function filterLessonsByWeekMode(lessons, weekMode, session) {
    if (session === 1 || weekMode === "all") {
        return lessons;
    }
    const offset = weekMode === "next" ? 1 : weekMode === "prev" ? -1 : 0;
    return lessons.filter((lesson) => isLessonInWeek(lesson, offset));
}

function timeToMinutes(hhmm) {
    const m = String(hhmm || "").match(/^(\d{1,2}):(\d{2})$/);
    if (!m) {
        return null;
    }
    return Number(m[1]) * 60 + Number(m[2]);
}

function renderCurrentPairBanner(weekData) {
    const banner = document.getElementById("currentPairBanner");
    if (!banner) {
        return;
    }

    const now = new Date();
    const todayName = JS_DAY_TO_RU[now.getDay()];
    if (!todayName || todayName === "Воскресенье" || !weekData || !weekData.days) {
        banner.className = "current-pair-banner";
        banner.innerHTML = `<div class="current-pair-row"><span>☀️ Сегодня воскресенье — выходной день.</span><span>Группа ${escapeHtml(state.selectedGroup)}</span></div>`;
        banner.classList.remove("hidden");
        return;
    }

    const rawToday = weekData.days[todayName] || [];
    const todayLessons = filterLessonsByWeekMode(rawToday, "current", state.session);
    banner.classList.remove("hidden");

    if (todayLessons.length === 0) {
        banner.className = "current-pair-banner";
        banner.innerHTML = `<div class="current-pair-row"><span>📭 На ${escapeHtml(todayName.toLowerCase())} у группы <strong>${escapeHtml(state.selectedGroup)}</strong> пар нет.</span></div>`;
        return;
    }

    const nowMin = now.getHours() * 60 + now.getMinutes();
    let activeLesson = null;
    let nextLesson = null;

    for (const lesson of todayLessons) {
        const startMin = timeToMinutes(lesson.time_start);
        const endMin = timeToMinutes(lesson.time_end);
        if (startMin === null || endMin === null) {
            continue;
        }
        if (nowMin >= startMin && nowMin <= endMin) {
            activeLesson = { lesson, startMin, endMin };
            break;
        }
        if (nowMin < startMin && !nextLesson) {
            nextLesson = { lesson, startMin };
        }
    }

    if (activeLesson) {
        const { lesson, startMin, endMin } = activeLesson;
        const total = Math.max(1, endMin - startMin);
        const elapsed = Math.max(0, Math.min(total, nowMin - startMin));
        const pct = Math.round((elapsed / total) * 100);
        const leftMin = Math.max(0, endMin - nowMin);
        const campusText = String(lesson.campus || "").trim() || "Московский Политех";

        banner.className = "current-pair-banner active-now";
        banner.innerHTML = `
            <div class="current-pair-row">
                <span>🟢 <strong>Сейчас идёт пара №${escapeHtml(lesson.number)}:</strong> ${escapeHtml(lesson.subject)} (${escapeHtml(lesson.time_start)}–${escapeHtml(lesson.time_end)})</span>
                <span>📍 ${formatRoomHtml(lesson.room)} (${escapeHtml(campusText)}) · до конца ${leftMin} мин.</span>
            </div>
            <div class="current-pair-progress" aria-hidden="true">
                <div class="current-pair-progress-fill" style="width: ${pct}%"></div>
            </div>
        `;
        return;
    }

    banner.className = "current-pair-banner";
    if (nextLesson) {
        const { lesson, startMin } = nextLesson;
        const waitMin = startMin - nowMin;
        const campusText = String(lesson.campus || "").trim() || "Московский Политех";
        banner.innerHTML = `
            <div class="current-pair-row">
                <span>⏰ <strong>Следующая пара №${escapeHtml(lesson.number)}:</strong> ${escapeHtml(lesson.subject)} в ${escapeHtml(lesson.time_start)}</span>
                <span>📍 ${formatRoomHtml(lesson.room)} (${escapeHtml(campusText)}) · через ${waitMin} мин.</span>
            </div>
        `;
    } else {
        banner.innerHTML = `
            <div class="current-pair-row">
                <span>✅ На сегодня (${escapeHtml(todayName.toLowerCase())}) все занятия для группы <strong>${escapeHtml(state.selectedGroup)}</strong> завершены.</span>
                <span>Всего пар сегодня: ${todayLessons.length}</span>
            </div>
        `;
    }
}

function renderLessonCard(lesson) {
    const badgeClass = getBadgeClass(lesson.lesson_type);
    const link = safeHttpUrl(lesson.e_link);
    const teacherName = lesson.teacher && lesson.teacher.trim()
        ? lesson.teacher.trim()
        : "Преподаватель не указан";
    const campusText = String(lesson.campus || "").trim() || "Московский Политех";
    const roomHtml = formatRoomHtml(lesson.room);
    const datesHtml = lesson.dates
        ? `<span>📅 ${escapeHtml(lesson.dates)}</span>`
        : "";
    const linkHtml = link
        ? `<span>🔗 <a href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">Ссылка на занятие</a></span>`
        : "";

    return `
        <article class="lesson-card">
            <div class="lesson-top">
                <strong>Пара ${escapeHtml(lesson.number)} · ${escapeHtml(lesson.time_start)} — ${escapeHtml(lesson.time_end)}</strong>
                <span class="lesson-badge ${badgeClass}">${escapeHtml(lesson.lesson_type)}</span>
            </div>
            <div class="lesson-subject">${escapeHtml(lesson.subject)}</div>
            <div class="lesson-meta">
                <span>👤 ${escapeHtml(teacherName)}</span>
                <span>📍 ауд. ${roomHtml} (${escapeHtml(campusText)})</span>
                ${datesHtml}
                ${linkHtml}
            </div>
        </article>
    `;
}

function renderRoleSpotlight() {
    const el = document.getElementById("roleSpotlight");
    const info = ROLE_SPOTLIGHTS[state.role] || ROLE_SPOTLIGHTS.student;
    el.innerHTML = `<strong>${escapeHtml(info.title)}:</strong> ${escapeHtml(info.body)}`;
    renderHomeTodaySchedule();
}

async function fetchWeekSchedule(group, session) {
    const cacheKey = `${group}__${session}`;
    if (!state.scheduleCache.has(cacheKey)) {
        const params = new URLSearchParams({ group, session: String(session) });
        const promise = fetchJson(`/api/schedule?${params.toString()}`).catch((err) => {
            state.scheduleCache.delete(cacheKey);
            throw err;
        });
        state.scheduleCache.set(cacheKey, promise);
    }
    return state.scheduleCache.get(cacheKey);
}

async function renderHomeTodaySchedule() {
    const wrap = document.getElementById("homeTodayScheduleWrap");
    const container = document.getElementById("homeTodaySchedule");
    const titleEl = document.getElementById("homeTodayTitle");

    if (state.role !== "student") {
        wrap.classList.add("hidden");
        return;
    }

    wrap.classList.remove("hidden");
    const todayName = getDefaultDayName();
    const reqId = ++state.todayReqId;
    titleEl.textContent = `📅 Пары на ${todayName.toLowerCase()} (группа ${state.selectedGroup})`;
    container.innerHTML = `<div class="empty-state">Загрузка расписания на сегодня...</div>`;

    try {
        const data = await fetchWeekSchedule(state.selectedGroup, 0);
        if (reqId !== state.todayReqId) {
            return;
        }
        const rawLessons = (data.days && data.days[todayName]) || [];
        const lessons = filterLessonsByWeekMode(rawLessons, "current", 0);
        if (lessons.length === 0) {
            container.innerHTML = `<div class="empty-state">На ${escapeHtml(todayName)} актуальных занятий нет.</div>`;
            return;
        }
        container.innerHTML = lessons.map(renderLessonCard).join("");
    } catch (err) {
        if (reqId !== state.todayReqId) {
            return;
        }
        container.innerHTML = `<div class="empty-state">Не удалось загрузить расписание: ${escapeHtml(err.message)}</div>`;
    }
}

function populateGroupSelect(groups) {
    const select = document.getElementById("groupSelect");
    if (groups.length === 0) {
        select.innerHTML = `<option value="">Группы не найдены</option>`;
        return;
    }
    select.innerHTML = groups
        .map((grp) => `<option value="${escapeHtml(grp)}">${escapeHtml(grp)}</option>`)
        .join("");

    if (groups.includes(state.selectedGroup)) {
        select.value = state.selectedGroup;
    } else {
        state.selectedGroup = groups[0];
        select.value = state.selectedGroup;
    }
}

async function loadScheduleView() {
    const container = document.getElementById("scheduleContainer");
    const statusText = document.getElementById("scheduleStatusText");

    if (!state.selectedGroup) {
        container.innerHTML = `<div class="empty-state">Выберите академическую группу.</div>`;
        return;
    }

    const reqId = ++state.scheduleReqId;
    container.innerHTML = `<div class="empty-state">Загрузка расписания для группы ${escapeHtml(state.selectedGroup)}...</div>`;

    try {
        const data = await fetchWeekSchedule(state.selectedGroup, state.session);
        if (reqId !== state.scheduleReqId) {
            return;
        }

        const offset = state.weekMode === "next" ? 1 : state.weekMode === "prev" ? -1 : 0;
        const { monday, saturday } = getWeekBounds(offset);
        const weekLabel = state.session === 1
            ? "Экзаменационная сессия"
            : state.weekMode === "all"
                ? "Весь семестр"
                : `Неделя ${formatShortRuDate(monday)} — ${formatShortRuDate(saturday)}`;

        statusText.textContent = data.is_online
            ? `🟢 Онлайн-данные rasp.dmami.ru · Группа ${data.group} · ${weekLabel}`
            : `🟡 Локальный кэш расписания · Группа ${data.group} · ${weekLabel}`;

        renderCurrentPairBanner(data);

        const daysToRender = state.selectedDay === "ALL" ? DAYS_ORDER : [state.selectedDay];
        let renderedSections = 0;
        const htmlParts = [];

        for (const dayName of daysToRender) {
            const rawLessons = (data.days && data.days[dayName]) || [];
            const lessons = filterLessonsByWeekMode(rawLessons, state.weekMode, state.session);

            if (state.selectedDay === "ALL" && lessons.length === 0) {
                continue;
            }
            renderedSections += 1;
            const body = lessons.length > 0
                ? `<div class="lessons-grid">${lessons.map(renderLessonCard).join("")}</div>`
                : `<div class="empty-state">На ${escapeHtml(dayName)} занятий не найдено.</div>`;

            htmlParts.push(`
                <div class="day-section">
                    <h3 class="day-title">${escapeHtml(dayName)}</h3>
                    ${body}
                </div>
            `);
        }

        if (renderedSections === 0) {
            const hint = state.session === 0
                ? " Попробуйте выбрать «Все даты семестра» или переключить режим на «Экзаменационная сессия»."
                : "";
            container.innerHTML = `<div class="empty-state">Занятий для группы ${escapeHtml(state.selectedGroup)} не найдено.${hint}</div>`;
            return;
        }
        container.innerHTML = htmlParts.join("");
    } catch (err) {
        if (reqId !== state.scheduleReqId) {
            return;
        }
        statusText.textContent = "⚠️ Ошибка загрузки расписания";
        container.innerHTML = `<div class="empty-state">Ошибка: ${escapeHtml(err.message)}</div>`;
    }
}

/* ---------- Экспорт расписания в .ics ---------- */

function escapeIcsValue(value) {
    return String(value ?? "")
        .replace(/\\/g, "\\\\")
        .replace(/\r?\n/g, "\\n")
        .replace(/,/g, "\\,")
        .replace(/;/g, "\\;");
}

function formatIcsDateTime(dateObj, hhmm) {
    const [hh = "09", mm = "00"] = String(hhmm || "09:00").split(":");
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, "0");
    const d = String(dateObj.getDate()).padStart(2, "0");
    return `${y}${m}${d}T${hh.padStart(2, "0")}${mm.padStart(2, "0")}00`;
}

async function exportScheduleIcs() {
    if (!state.selectedGroup) {
        return;
    }

    const btn = document.getElementById("exportIcsBtn");
    const origText = btn ? btn.textContent : "";
    if (btn) {
        btn.disabled = true;
        btn.textContent = "⏳ Формируем .ics...";
    }

    try {
        const data = await fetchWeekSchedule(state.selectedGroup, state.session);
        const offset = state.weekMode === "next" ? 1 : state.weekMode === "prev" ? -1 : 0;
        const monday = getMondayOfWeek(offset);
        const nowStamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
        const lines = [
            "BEGIN:VCALENDAR",
            "VERSION:2.0",
            "PRODID:-//PolyGuide//Moscow Polytech Schedule//RU",
            "CALSCALE:GREGORIAN",
            "X-WR-CALNAME:Расписание " + escapeIcsValue(state.selectedGroup),
        ];

        let eventCount = 0;

        DAYS_ORDER.forEach((dayName, dayOffset) => {
            const rawLessons = (data.days && data.days[dayName]) || [];
            const lessons = filterLessonsByWeekMode(rawLessons, state.weekMode, state.session);
            const eventDate = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + dayOffset);

            lessons.forEach((lesson, idx) => {
                const roomText = stripHtmlTags(lesson.room) || "Аудитория не указана";
                const campusText = String(lesson.campus || "").trim() || "Московский Политех";
                const teacherText = String(lesson.teacher || "").trim() || "Преподаватель не указан";
                const locationText = `ауд. ${roomText}, ${campusText}`;

                const descParts = [
                    `Вид занятия: ${lesson.lesson_type || "Занятие"}`,
                    `Преподаватель: ${teacherText}`,
                ];
                if (lesson.dates) {
                    descParts.push(`Период: ${lesson.dates}`);
                }
                const link = safeHttpUrl(lesson.e_link);
                if (link) {
                    descParts.push(`Ссылка: ${link}`);
                }

                const uid = `polyguide-${state.selectedGroup}-${dayOffset}-${lesson.number}-${idx}-${nowStamp}@mospolytech.ru`
                    .replace(/[^a-zA-Z0-9@._-]/g, "");

                lines.push(
                    "BEGIN:VEVENT",
                    `UID:${uid}`,
                    `DTSTAMP:${nowStamp}`,
                    `DTSTART;TZID=Europe/Moscow:${formatIcsDateTime(eventDate, lesson.time_start)}`,
                    `DTEND;TZID=Europe/Moscow:${formatIcsDateTime(eventDate, lesson.time_end)}`,
                    `SUMMARY:${escapeIcsValue(`${lesson.subject} (${lesson.lesson_type || "Занятие"})`)}`,
                    `LOCATION:${escapeIcsValue(locationText)}`,
                    `DESCRIPTION:${escapeIcsValue(descParts.join("\n"))}`,
                    "END:VEVENT"
                );
                eventCount += 1;
            });
        });

        lines.push("END:VCALENDAR");

        if (eventCount === 0) {
            alert("Для выбранных фильтров нет занятий для экспорта.");
            return;
        }

        const blob = new Blob([lines.join("\r\n") + "\r\n"], { type: "text/calendar;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `schedule_${state.selectedGroup}.ics`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    } catch (err) {
        alert(`Не удалось экспортировать расписание: ${err.message}`);
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = origText;
        }
    }
}

/* ---------- База знаний: «КОРОТКО», «Похожие вопросы» и контакты ---------- */

function extractShortSummary(answerText) {
    const clean = String(answerText || "").trim();
    if (!clean) {
        return { shortText: "", remainderText: "" };
    }
    const abbrevRegex = /(?:^|[\s(])(?:ул|д|корп|ауд|каб|тел|г|руб|коп|см|стр|ст|п|к|т|др|пр|пер|наб|ш|пос|обл|ок|мин|макс|гл|рис|табл)$/i;
    const endRegex = /[.!?](?=\s+[А-ЯЁA-Z0-9«"(]|$)/g;
    let match;
    while ((match = endRegex.exec(clean)) !== null) {
        const endIdx = match.index + 1;
        if (endIdx < 25) {
            continue;
        }
        if (endIdx > 240) {
            break;
        }
        const beforeDot = clean.slice(0, match.index);
        if (match[0] === "." && abbrevRegex.test(beforeDot)) {
            continue;
        }
        return {
            shortText: clean.slice(0, endIdx).trim(),
            remainderText: clean.slice(endIdx).trim(),
        };
    }
    return { shortText: clean, remainderText: "" };
}

function tokenizeRussian(text) {
    return String(text || "")
        .toLowerCase()
        .replace(/[^a-zа-яё0-9\s]/gi, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 4);
}

function getRelatedFaqItems(catIdx, itemIdx) {
    const currentCategory = state.faqCategories[catIdx];
    const currentItem = currentCategory && currentCategory.items && currentCategory.items[itemIdx];
    if (!currentItem) {
        return [];
    }

    const sourceTokens = new Set(tokenizeRussian(`${currentItem.question} ${currentItem.answer}`));
    const candidates = [];

    state.faqCategories.forEach((cat, cIdx) => {
        (cat.items || []).forEach((item, iIdx) => {
            if (cIdx === catIdx && iIdx === itemIdx) {
                return;
            }
            const targetTokens = tokenizeRussian(`${item.question} ${item.answer}`);
            let overlap = 0;
            for (const tok of targetTokens) {
                if (sourceTokens.has(tok)) {
                    overlap += 1;
                }
            }
            const sameCatBonus = cIdx === catIdx ? 0.5 : 0;
            const score = overlap + sameCatBonus;
            if (score > 0.5 || cIdx === catIdx) {
                candidates.push({
                    catIdx: cIdx,
                    itemIdx: iIdx,
                    question: item.question,
                    score,
                });
            }
        });
    });

    candidates.sort((a, b) => b.score - a.score);
    return candidates.slice(0, 3);
}

function openFaqItemByRef(catIdx, itemIdx) {
    switchTab("wiki");
    state.selectedFaqCategory = "ALL";
    state.wikiQuery = "";
    const wikiInput = document.getElementById("wikiSearchInput");
    if (wikiInput) {
        wikiInput.value = "";
    }
    renderWikiEasterEgg();
    renderFaqCategoryPills();
    renderFaqList();
    renderContactsGrid();

    const targetEl = document.getElementById(`faq-card-${catIdx}-${itemIdx}`);
    if (targetEl) {
        targetEl.open = true;
        targetEl.scrollIntoView({ behavior: "smooth", block: "center" });
        targetEl.classList.add("faq-highlight");
        setTimeout(() => targetEl.classList.remove("faq-highlight"), 1400);
    }
}

function renderFaqCategoryPills() {
    const pillsRow = document.getElementById("faqCategoryPills");
    const pills = [
        { id: "ALL", title: "Все темы" },
        ...state.faqCategories.map((cat) => ({ id: cat.id, title: cat.title })),
    ];

    pillsRow.innerHTML = pills
        .map((pill) => {
            const active = pill.id === state.selectedFaqCategory ? "active" : "";
            return `<button class="pill-btn ${active}" type="button" data-faq-cat="${escapeHtml(pill.id)}">${escapeHtml(pill.title)}</button>`;
        })
        .join("");

    pillsRow.querySelectorAll(".pill-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
            state.selectedFaqCategory = btn.dataset.faqCat || "ALL";
            renderWikiEasterEgg();
    renderFaqCategoryPills();
            renderFaqList();
        });
    });
}

function renderFaqList() {
    const listEl = document.getElementById("faqList");
    const q = state.wikiQuery.trim().toLowerCase();
    const sections = [];

    state.faqCategories.forEach((category, catIdx) => {
        if (state.selectedFaqCategory !== "ALL" && category.id !== state.selectedFaqCategory) {
            return;
        }
        const matchedEntries = [];
        (category.items || []).forEach((item, itemIdx) => {
            const matches = !q ||
                String(item.question || "").toLowerCase().includes(q) ||
                String(item.answer || "").toLowerCase().includes(q);
            if (matches) {
                matchedEntries.push({ item, itemIdx });
            }
        });

        if (matchedEntries.length === 0) {
            return;
        }

        const itemsHtml = matchedEntries
            .map(({ item, itemIdx }) => {
                const { shortText, remainderText } = extractShortSummary(item.answer);
                const shortBoxHtml = shortText
                    ? `<div class="answer-short-box"><span class="answer-short-label">Коротко</span>${escapeHtml(shortText)}</div>`
                    : "";
                const detailsAnswerHtml = remainderText
                    ? `<p class="faq-answer">${escapeHtml(remainderText)}</p>`
                    : "";

                const related = getRelatedFaqItems(catIdx, itemIdx);
                const relatedHtml = related.length > 0
                    ? `
                        <div class="faq-related">
                            <span>🔗 Похожие вопросы:</span>
                            ${related
                                .map((rel) => `<button class="related-q-btn" type="button" data-faq-ref="${rel.catIdx}:${rel.itemIdx}">${escapeHtml(rel.question)}</button>`)
                                .join("")}
                        </div>
                    `
                    : "";

                return `
                    <details class="faq-item" id="faq-card-${catIdx}-${itemIdx}">
                        <summary>${escapeHtml(item.question)}</summary>
                        ${shortBoxHtml}
                        ${detailsAnswerHtml}
                        <div class="faq-source">📜 Источник: ${formatSourceHtml(item.source)}</div>
                        <div class="faq-actions">
                            <button class="faq-ask-ai-btn" type="button" data-ask-ai="${escapeHtml(item.question)}">🤖 Уточнить у ИИ-консультанта</button>
                        </div>
                        ${relatedHtml}
                    </details>
                `;
            })
            .join("");

        sections.push(`<h3 class="faq-category-title">${escapeHtml(category.title)}</h3>${itemsHtml}`);
    });

    listEl.innerHTML = sections.length > 0
        ? sections.join("")
        : `<div class="empty-state">По вашему запросу статьи в базе знаний не найдены.</div>`;
}

function renderContactsGrid() {
    const grid = document.getElementById("contactsGrid");
    const q = state.wikiQuery.trim().toLowerCase();

    const filtered = [];
    state.contacts.forEach((dep, idx) => {
        const matches = !q ||
            String(dep.name || "").toLowerCase().includes(q) ||
            String(dep.description || "").toLowerCase().includes(q) ||
            String(dep.address || "").toLowerCase().includes(q);
        if (matches) {
            filtered.push({ dep, idx });
        }
    });

    if (filtered.length === 0) {
        grid.innerHTML = `<div class="empty-state">Подходящие подразделения не найдены.</div>`;
        return;
    }

    grid.innerHTML = filtered
        .map(
            ({ dep, idx }) => `
            <article class="contact-card" id="contact-card-${idx}">
                <h4>📍 ${escapeHtml(dep.name)}</h4>
                <p class="contact-desc">${escapeHtml(dep.description)}</p>
                <div class="contact-line"><strong>Адрес:</strong> ${escapeHtml(dep.address)}</div>
                <div class="contact-line"><strong>Телефон:</strong> ${escapeHtml(dep.phone)}</div>
                <div class="contact-line"><strong>Email:</strong> ${escapeHtml(dep.email)}</div>
                <div class="contact-line"><strong>График:</strong> ${escapeHtml(dep.schedule)}</div>
            </article>
        `
        )
        .join("");
}

/* ---------- Глобальный поиск в шапке ---------- */

function renderGlobalSearchDropdown(queryText) {
    const dropdown = document.getElementById("globalSearchResults");
    if (!dropdown) {
        return;
    }
    const q = String(queryText || "").trim();
    if (!q) {
        dropdown.innerHTML = "";
        dropdown.classList.add("hidden");
        return;
    }

    const qLower = q.toLowerCase();
    const itemsHtml = [];

    // Секретная пасхалка: «Арзамас» переключает на бордово-белую тему
    if (qLower.includes("арзамас")) {
        const isArzamas = state.theme === "arzamas";
        itemsHtml.push(`
            <button class="search-dropdown-item search-dropdown-secret" type="button" data-secret-theme="arzamas">
                <span>🍒 ${isArzamas ? "Выключить бордово-белую тему «Арзамас»" : "Секретная тема «Арзамас» · Бордово-белая палитра"}</span>
                <span class="search-dropdown-meta">${isArzamas ? "Вернуть стандартное оформление" : "Нажмите, чтобы переключить оформление"}</span>
            </button>
        `);
    }

    // Совпадения по FAQ
    let faqHits = 0;
    state.faqCategories.forEach((cat, catIdx) => {
        (cat.items || []).forEach((item, itemIdx) => {
            if (faqHits >= 5) {
                return;
            }
            const text = `${item.question || ""} ${item.answer || ""}`.toLowerCase();
            if (text.includes(qLower)) {
                faqHits += 1;
                itemsHtml.push(`
                    <button class="search-dropdown-item" type="button" data-search-faq="${catIdx}:${itemIdx}">
                        <span>📄 ${escapeHtml(item.question)}</span>
                        <span class="search-dropdown-meta">${escapeHtml(cat.title)}</span>
                    </button>
                `);
            }
        });
    });

    // Совпадения по контактам
    let contactHits = 0;
    state.contacts.forEach((dep, idx) => {
        if (contactHits >= 3) {
            return;
        }
        const text = `${dep.name || ""} ${dep.description || ""} ${dep.address || ""}`.toLowerCase();
        if (text.includes(qLower)) {
            contactHits += 1;
            itemsHtml.push(`
                <button class="search-dropdown-item" type="button" data-search-contact="${idx}">
                    <span>🏢 ${escapeHtml(dep.name)}</span>
                    <span class="search-dropdown-meta">${escapeHtml(dep.address)}</span>
                </button>
            `);
        }
    });

    // Пункт отправки запроса в ИИ-консультант
    itemsHtml.push(`
        <button class="search-dropdown-item search-dropdown-ai" type="button" data-search-ai="${escapeHtml(q)}">
            <span>🤖 Спросить ИИ-консультанта: «${escapeHtml(q)}»</span>
            <span class="search-dropdown-meta">Перейти во вкладку ИИ-консультанта</span>
        </button>
    `);

    dropdown.innerHTML = itemsHtml.join("");
    dropdown.classList.remove("hidden");
}

function hideGlobalSearchDropdown() {
    const dropdown = document.getElementById("globalSearchResults");
    if (dropdown) {
        dropdown.classList.add("hidden");
    }
}

/* ---------- Чат ИИ-консультанта и плавающий виджет ---------- */

function createChatBubbleElement(role, htmlBody, sources = []) {
    const msgDiv = document.createElement("div");
    msgDiv.className = `msg ${role}`;

    let sourcesHtml = "";
    if (Array.isArray(sources) && sources.length > 0) {
        const itemsHtml = sources
            .map((src) => {
                const pageText = src.page ? `, стр. ${escapeHtml(src.page)}` : "";
                return `
                    <div class="msg-source-item">
                        <strong>${escapeHtml(src.source)}${pageText}</strong> (совпадение: ${escapeHtml(src.score)})
                        <div>${escapeHtml(src.snippet)}...</div>
                    </div>
                `;
            })
            .join("");

        sourcesHtml = `
            <details class="msg-sources">
                <summary>🔍 Первоисточники (${sources.length})</summary>
                ${itemsHtml}
            </details>
        `;
    }

    msgDiv.innerHTML = `<div>${htmlBody}</div>${sourcesHtml}`;
    return msgDiv;
}

function appendChatMessage(role, htmlBody, sources = []) {
    const containers = [
        document.getElementById("chatMessages"),
        document.getElementById("floatingChatMessages"),
    ].filter(Boolean);

    const createdNodes = [];
    containers.forEach((box) => {
        const node = createChatBubbleElement(role, htmlBody, sources);
        box.appendChild(node);
        box.scrollTop = box.scrollHeight;
        createdNodes.push(node);
    });

    return createdNodes;
}

async function sendAssistantQuestion(questionText, sourceContext = "tab") {
    const question = questionText.trim();
    if (!question) {
        return;
    }

    const tabInput = document.getElementById("chatInput");
    const tabSubmit = document.getElementById("chatSubmitBtn");
    const floatInput = document.getElementById("floatingChatInput");
    const floatSubmit = document.getElementById("floatingChatSubmitBtn");

    appendChatMessage("user", escapeHtml(question));
    if (tabInput) {
        tabInput.value = "";
    }
    if (floatInput) {
        floatInput.value = "";
    }
    if (tabSubmit) {
        tabSubmit.disabled = true;
    }
    if (floatSubmit) {
        floatSubmit.disabled = true;
    }

    const loadingNodes = appendChatMessage("assistant", "Ищу информацию в базе знаний...");

    try {
        const data = await fetchJson("/api/ask", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ question, top_k: 3 }),
        });
        loadingNodes.forEach((node) => node.remove());
        appendChatMessage("assistant", formatAssistantText(data.answer), data.sources || []);
    } catch (err) {
        loadingNodes.forEach((node) => node.remove());
        appendChatMessage("assistant", `Не удалось получить ответ от сервера: ${escapeHtml(err.message)}`);
    } finally {
        if (tabSubmit) {
            tabSubmit.disabled = false;
        }
        if (floatSubmit) {
            floatSubmit.disabled = false;
        }
        if (sourceContext === "floating" && floatInput) {
            floatInput.focus();
        } else if (tabInput) {
            tabInput.focus();
        }
    }
}

let floatingRepositionHandler = null;

function openFloatingAi(initialQuestion = "") {
    const activeTab = document.querySelector(".tab-btn.active");
    if (activeTab && activeTab.dataset.tab === "assistant") {
        if (initialQuestion) {
            sendAssistantQuestion(initialQuestion, "tab");
        }
        return;
    }

    const win = document.getElementById("floatingAiWindow");
    const fab = document.getElementById("floatingAiFab");
    const floatInput = document.getElementById("floatingChatInput");
    const msgBox = document.getElementById("floatingChatMessages");
    if (!win || !fab) {
        return;
    }

    win.classList.remove("hidden");
    fab.setAttribute("aria-expanded", "true");
    if (floatingRepositionHandler) {
        floatingRepositionHandler();
    }
    if (msgBox) {
        msgBox.scrollTop = msgBox.scrollHeight;
    }

    if (initialQuestion) {
        sendAssistantQuestion(initialQuestion, "floating");
    } else if (floatInput) {
        floatInput.focus();
    }
}

function closeFloatingAi() {
    const win = document.getElementById("floatingAiWindow");
    const fab = document.getElementById("floatingAiFab");
    if (win) {
        win.classList.add("hidden");
    }
    if (fab) {
        fab.setAttribute("aria-expanded", "false");
    }
}

function initFloatingAiWidget() {
    const fab = document.getElementById("floatingAiFab");
    const win = document.getElementById("floatingAiWindow");
    const header = document.getElementById("floatingAiHeader");
    const closeBtn = document.getElementById("floatingAiCloseBtn");
    const maxBtn = document.getElementById("floatingAiMaxBtn");
    const floatForm = document.getElementById("floatingChatForm");
    const floatInput = document.getElementById("floatingChatInput");

    if (!fab || !win) {
        return;
    }

    let isMaximized = false;
    let prevGeo = null;
    let suppressNextFabClick = false;
    let fabRatio = null;
    let winRatio = null;

    function clampNum(val, min, max) {
        return Math.max(min, Math.min(max, val));
    }

    function getViewportRect() {
        const vp = window.visualViewport;
        if (vp) {
            const pinchZoomed = vp.scale > 1.02;
            return {
                left: pinchZoomed ? vp.offsetLeft : 0,
                top: pinchZoomed ? vp.offsetTop : 0,
                width: vp.width,
                height: vp.height,
                pinchZoomed,
            };
        }
        return {
            left: 0,
            top: 0,
            width: window.innerWidth,
            height: window.innerHeight,
            pinchZoomed: false,
        };
    }

    function updateFabRatioFromPosition(leftPx, topPx, vp) {
        const availW = Math.max(1, vp.width - fab.offsetWidth - 16);
        const availH = Math.max(1, vp.height - fab.offsetHeight - 16);
        fabRatio = {
            x: clampNum((leftPx - (vp.left + 8)) / availW, 0, 1),
            y: clampNum((topPx - (vp.top + 8)) / availH, 0, 1),
        };
    }

    function updateWinRatioFromPosition(leftPx, topPx, vp) {
        const availW = Math.max(1, vp.width - win.offsetWidth - 16);
        const availH = Math.max(1, vp.height - win.offsetHeight - 16);
        winRatio = {
            x: clampNum((leftPx - (vp.left + 8)) / availW, 0, 1),
            y: clampNum((topPx - (vp.top + 8)) / availH, 0, 1),
        };
    }

    function repositionFloatingWidgetsForViewport() {
        const vp = getViewportRect();

        // 1. Удерживаем и пропорционально двигаем плавающую кнопку при масштабировании/ресайзе
        if (!fab.classList.contains("hidden")) {
            const fabW = fab.offsetWidth || 130;
            const fabH = fab.offsetHeight || 44;
            if (fabRatio !== null) {
                const availW = Math.max(0, vp.width - fabW - 16);
                const availH = Math.max(0, vp.height - fabH - 16);
                fab.style.bottom = "auto";
                fab.style.right = "auto";
                fab.style.left = `${Math.round(vp.left + 8 + fabRatio.x * availW)}px`;
                fab.style.top = `${Math.round(vp.top + 8 + fabRatio.y * availH)}px`;
            } else if (vp.pinchZoomed) {
                fab.style.bottom = "auto";
                fab.style.right = "auto";
                fab.style.left = `${Math.max(vp.left + 8, Math.round(vp.left + vp.width - fabW - 16))}px`;
                fab.style.top = `${Math.max(vp.top + 8, Math.round(vp.top + vp.height - fabH - 16))}px`;
            } else {
                fab.style.left = "";
                fab.style.top = "";
                fab.style.right = "";
                fab.style.bottom = "";
            }
        }

        // 2. Удерживаем диалоговое окно в видимой области экрана на любых устройствах и масштабах
        if (!win.classList.contains("hidden") && !isMaximized) {
            const minSafeW = Math.min(240, Math.max(180, vp.width - 16));
            const minSafeH = Math.min(240, Math.max(180, vp.height - 16));
            const maxSafeW = Math.max(minSafeW, vp.width - 16);
            const maxSafeH = Math.max(minSafeH, vp.height - 16);

            if (win.style.width && parseFloat(win.style.width) > maxSafeW) {
                win.style.width = `${maxSafeW}px`;
            }
            if (win.style.height && parseFloat(win.style.height) > maxSafeH) {
                win.style.height = `${maxSafeH}px`;
            }

            const rectBefore = win.getBoundingClientRect();
            const curW = Math.min(maxSafeW, rectBefore.width || win.offsetWidth || 320);
            const curH = Math.min(maxSafeH, rectBefore.height || win.offsetHeight || 420);
            if (rectBefore.width > maxSafeW) {
                win.style.width = `${curW}px`;
            }
            if (rectBefore.height > maxSafeH) {
                win.style.height = `${curH}px`;
            }

            if (winRatio !== null) {
                const availW = Math.max(0, vp.width - curW - 16);
                const availH = Math.max(0, vp.height - curH - 16);
                win.style.bottom = "auto";
                win.style.right = "auto";
                win.style.left = `${Math.round(vp.left + 8 + winRatio.x * availW)}px`;
                win.style.top = `${Math.round(vp.top + 8 + winRatio.y * availH)}px`;
            } else if (vp.pinchZoomed || rectBefore.right > vp.left + vp.width - 8 || rectBefore.bottom > vp.top + vp.height - 8 || rectBefore.left < vp.left + 8 || rectBefore.top < vp.top + 8) {
                const targetLeft = vp.pinchZoomed
                    ? vp.left + vp.width - curW - 12
                    : rectBefore.left;
                const targetTop = vp.pinchZoomed
                    ? vp.top + vp.height - curH - 12
                    : rectBefore.top;
                win.style.bottom = "auto";
                win.style.right = "auto";
                win.style.left = `${clampNum(targetLeft, vp.left + 8, Math.max(vp.left + 8, vp.left + vp.width - curW - 8))}px`;
                win.style.top = `${clampNum(targetTop, vp.top + 8, Math.max(vp.top + 8, vp.top + vp.height - curH - 8))}px`;
            }
        }
    }

    floatingRepositionHandler = repositionFloatingWidgetsForViewport;
    window.addEventListener("resize", repositionFloatingWidgetsForViewport);
    if (window.visualViewport) {
        window.visualViewport.addEventListener("resize", repositionFloatingWidgetsForViewport);
        window.visualViewport.addEventListener("scroll", repositionFloatingWidgetsForViewport);
    }

    function toggleMaximize() {
        if (!isMaximized) {
            const rect = win.getBoundingClientRect();
            prevGeo = {
                width: win.style.width || `${rect.width}px`,
                height: win.style.height || `${rect.height}px`,
                left: win.style.left || `${rect.left}px`,
                top: win.style.top || `${rect.top}px`,
                right: win.style.right,
                bottom: win.style.bottom,
            };
            win.style.left = "16px";
            win.style.top = "16px";
            win.style.right = "16px";
            win.style.bottom = "16px";
            win.style.width = "auto";
            win.style.height = "auto";
            if (maxBtn) {
                maxBtn.textContent = "⤡";
            }
            isMaximized = true;
        } else {
            if (prevGeo) {
                win.style.left = prevGeo.left;
                win.style.top = prevGeo.top;
                win.style.right = prevGeo.right;
                win.style.bottom = prevGeo.bottom;
                win.style.width = prevGeo.width;
                win.style.height = prevGeo.height;
            } else {
                win.style.left = "";
                win.style.top = "";
                win.style.right = "";
                win.style.bottom = "";
                win.style.width = "";
                win.style.height = "";
            }
            if (maxBtn) {
                maxBtn.textContent = "⤢";
            }
            isMaximized = false;
            repositionFloatingWidgetsForViewport();
        }
    }

    // Перетаскиваемая кнопка (мышь и сенсор)
    function startFabDrag(e) {
        if (e.type === "mousedown" && e.button !== 0) {
            return;
        }
        const isTouch = e.type.startsWith("touch");
        const startX = isTouch ? e.touches[0].clientX : e.clientX;
        const startY = isTouch ? e.touches[0].clientY : e.clientY;
        const rect = fab.getBoundingClientRect();
        const initialLeft = rect.left;
        const initialTop = rect.top;
        let hasMoved = false;

        function onMove(moveEvent) {
            const curX = isTouch ? (moveEvent.touches ? moveEvent.touches[0].clientX : startX) : moveEvent.clientX;
            const curY = isTouch ? (moveEvent.touches ? moveEvent.touches[0].clientY : startY) : moveEvent.clientY;
            const dx = curX - startX;
            const dy = curY - startY;
            if (!hasMoved && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
                hasMoved = true;
                fab.classList.add("dragging");
            }
            if (hasMoved) {
                if (moveEvent.cancelable) {
                    moveEvent.preventDefault();
                }
                const vp = getViewportRect();
                fab.style.bottom = "auto";
                fab.style.right = "auto";
                const newLeft = clampNum(initialLeft + dx, vp.left + 8, Math.max(vp.left + 8, vp.left + vp.width - fab.offsetWidth - 8));
                const newTop = clampNum(initialTop + dy, vp.top + 8, Math.max(vp.top + 8, vp.top + vp.height - fab.offsetHeight - 8));
                fab.style.left = `${newLeft}px`;
                fab.style.top = `${newTop}px`;
                updateFabRatioFromPosition(newLeft, newTop, vp);
            }
        }

        function onUp() {
            document.removeEventListener(isTouch ? "touchmove" : "mousemove", onMove);
            document.removeEventListener(isTouch ? "touchend" : "mouseup", onUp);
            fab.classList.remove("dragging");
            if (hasMoved) {
                suppressNextFabClick = true;
                setTimeout(() => {
                    suppressNextFabClick = false;
                }, 60);
            }
        }

        document.addEventListener(isTouch ? "touchmove" : "mousemove", onMove, { passive: false });
        document.addEventListener(isTouch ? "touchend" : "mouseup", onUp);
    }

    fab.addEventListener("mousedown", startFabDrag);
    fab.addEventListener("touchstart", startFabDrag, { passive: true });

    fab.addEventListener("click", () => {
        if (suppressNextFabClick) {
            return;
        }
        if (win.classList.contains("hidden")) {
            openFloatingAi();
        } else {
            closeFloatingAi();
        }
    });

    if (closeBtn) {
        closeBtn.addEventListener("click", closeFloatingAi);
    }

    if (maxBtn) {
        maxBtn.addEventListener("click", toggleMaximize);
    }

    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && !win.classList.contains("hidden")) {
            closeFloatingAi();
        }
    });

    if (floatForm && floatInput) {
        floatForm.addEventListener("submit", (event) => {
            event.preventDefault();
            sendAssistantQuestion(floatInput.value, "floating");
        });
    }

    document.querySelectorAll("[data-floating-question]").forEach((chip) => {
        chip.addEventListener("click", () => {
            sendAssistantQuestion(chip.dataset.floatingQuestion || "", "floating");
        });
    });

    // Перетаскивание плавающего окна за заголовок (мышь и сенсор)
    if (header) {
        function startHeaderDrag(e) {
            if (e.target.closest("button") || isMaximized) {
                return;
            }
            const isTouch = e.type.startsWith("touch");
            if (e.cancelable) {
                e.preventDefault();
            }
            const startX = isTouch ? e.touches[0].clientX : e.clientX;
            const startY = isTouch ? e.touches[0].clientY : e.clientY;
            const rect = win.getBoundingClientRect();
            const initialX = rect.left;
            const initialY = rect.top;

            function onMove(moveEvent) {
                if (moveEvent.cancelable) {
                    moveEvent.preventDefault();
                }
                const curX = isTouch ? (moveEvent.touches ? moveEvent.touches[0].clientX : startX) : moveEvent.clientX;
                const curY = isTouch ? (moveEvent.touches ? moveEvent.touches[0].clientY : startY) : moveEvent.clientY;
                const dx = curX - startX;
                const dy = curY - startY;
                const vp = getViewportRect();
                win.style.bottom = "auto";
                win.style.right = "auto";
                const newLeft = clampNum(initialX + dx, vp.left + 8, Math.max(vp.left + 8, vp.left + vp.width - win.offsetWidth - 8));
                const newTop = clampNum(initialY + dy, vp.top + 8, Math.max(vp.top + 8, vp.top + vp.height - win.offsetHeight - 8));
                win.style.left = `${newLeft}px`;
                win.style.top = `${newTop}px`;
                updateWinRatioFromPosition(newLeft, newTop, vp);
            }

            function onUp() {
                document.removeEventListener(isTouch ? "touchmove" : "mousemove", onMove);
                document.removeEventListener(isTouch ? "touchend" : "mouseup", onUp);
            }

            document.addEventListener(isTouch ? "touchmove" : "mousemove", onMove, { passive: false });
            document.addEventListener(isTouch ? "touchend" : "mouseup", onUp);
        }

        header.addEventListener("mousedown", startHeaderDrag);
        header.addEventListener("touchstart", startHeaderDrag, { passive: false });
    }

    // Свободное растягивание окна со всех 4 сторон и 4 углов (десктоп и мобильные)
    function startWindowResize(e, direction) {
        if (e.cancelable) {
            e.preventDefault();
        }
        e.stopPropagation();
        if (isMaximized) {
            toggleMaximize();
        }

        const isTouch = e.type.startsWith("touch");
        const startX = isTouch ? e.touches[0].clientX : e.clientX;
        const startY = isTouch ? e.touches[0].clientY : e.clientY;
        const rect = win.getBoundingClientRect();
        const vpInit = getViewportRect();
        const startW = rect.width;
        const startH = rect.height;
        const startLeft = rect.left;
        const startTop = rect.top;
        const minW = Math.min(240, Math.max(180, vpInit.width - 24));
        const minH = Math.min(240, Math.max(180, vpInit.height - 24));

        win.style.left = `${startLeft}px`;
        win.style.top = `${startTop}px`;
        win.style.right = "auto";
        win.style.bottom = "auto";

        function onMove(moveEvent) {
            if (moveEvent.cancelable) {
                moveEvent.preventDefault();
            }
            const curX = isTouch ? (moveEvent.touches ? moveEvent.touches[0].clientX : startX) : moveEvent.clientX;
            const curY = isTouch ? (moveEvent.touches ? moveEvent.touches[0].clientY : startY) : moveEvent.clientY;
            const dx = curX - startX;
            const dy = curY - startY;
            const vp = getViewportRect();

            if (direction.includes("e")) {
                const maxW = vp.left + vp.width - startLeft - 8;
                const newW = clampNum(startW + dx, minW, Math.max(minW, maxW));
                win.style.width = `${newW}px`;
            }
            if (direction.includes("s")) {
                const maxH = vp.top + vp.height - startTop - 8;
                const newH = clampNum(startH + dy, minH, Math.max(minH, maxH));
                win.style.height = `${newH}px`;
            }
            if (direction.includes("w")) {
                const maxW = startLeft + startW - (vp.left + 8);
                const newW = clampNum(startW - dx, minW, Math.max(minW, maxW));
                win.style.width = `${newW}px`;
                win.style.left = `${startLeft + (startW - newW)}px`;
            }
            if (direction.includes("n")) {
                const maxH = startTop + startH - (vp.top + 8);
                const newH = clampNum(startH - dy, minH, Math.max(minH, maxH));
                win.style.height = `${newH}px`;
                win.style.top = `${startTop + (startH - newH)}px`;
            }
            const curRect = win.getBoundingClientRect();
            updateWinRatioFromPosition(curRect.left, curRect.top, vp);
        }

        function onUp() {
            document.removeEventListener(isTouch ? "touchmove" : "mousemove", onMove);
            document.removeEventListener(isTouch ? "touchend" : "mouseup", onUp);
        }

        document.addEventListener(isTouch ? "touchmove" : "mousemove", onMove, { passive: false });
        document.addEventListener(isTouch ? "touchend" : "mouseup", onUp);
    }

    win.querySelectorAll("[data-resize]").forEach((handleEl) => {
        const dir = handleEl.dataset.resize || "se";
        handleEl.addEventListener("mousedown", (e) => startWindowResize(e, dir));
        handleEl.addEventListener("touchstart", (e) => startWindowResize(e, dir), { passive: false });
    });
}

/* ---------- Инициализация портала ---------- */

async function initPortal() {
    applyTheme(state.theme);

    const themeBtn = document.getElementById("themeToggleBtn");
    if (themeBtn) {
        themeBtn.addEventListener("click", () => {
            applyTheme(state.theme === "light" ? "dark" : "light");
        });
    }

    // Инициализация вкладок и переходов
    document.querySelectorAll(".tab-btn").forEach((btn) => {
        btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    document.querySelectorAll("[data-goto-tab]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const targetTab = btn.dataset.gotoTab;
            const faqQuery = btn.dataset.faqQuery;
            switchTab(targetTab);
            if (faqQuery && targetTab === "wiki") {
                const searchInput = document.getElementById("wikiSearchInput");
                searchInput.value = faqQuery;
                state.wikiQuery = faqQuery;
                state.selectedFaqCategory = "ALL";
                renderWikiEasterEgg();
    renderFaqCategoryPills();
                renderFaqList();
                renderContactsGrid();
            }
        });
    });

    // Роль пользователя
    const roleSelect = document.getElementById("roleSelect");
    roleSelect.value = state.role;
    roleSelect.addEventListener("change", () => {
        state.role = VALID_ROLES.has(roleSelect.value) ? roleSelect.value : "student";
        storageSet(STORAGE_KEYS.role, state.role);
        renderRoleSpotlight();
    });

    // Фильтры расписания
    const daySelect = document.getElementById("daySelect");
    daySelect.value = state.selectedDay;
    daySelect.addEventListener("change", () => {
        state.selectedDay = VALID_DAYS.has(daySelect.value) ? daySelect.value : "ALL";
        storageSet(STORAGE_KEYS.day, state.selectedDay);
        loadScheduleView();
    });

    const weekModeSelect = document.getElementById("weekModeSelect");
    if (weekModeSelect) {
        weekModeSelect.value = state.weekMode;
        weekModeSelect.addEventListener("change", () => {
            state.weekMode = VALID_WEEK_MODES.has(weekModeSelect.value) ? weekModeSelect.value : "current";
            storageSet(STORAGE_KEYS.weekMode, state.weekMode);
            loadScheduleView();
        });
    }

    const sessionSelect = document.getElementById("sessionSelect");
    sessionSelect.value = String(state.session);
    sessionSelect.addEventListener("change", () => {
        state.session = Number(sessionSelect.value) === 1 ? 1 : 0;
        storageSet(STORAGE_KEYS.session, state.session);
        loadScheduleView();
    });

    const groupSelect = document.getElementById("groupSelect");
    groupSelect.addEventListener("change", () => {
        state.selectedGroup = groupSelect.value;
        storageSet(STORAGE_KEYS.group, state.selectedGroup);
        loadScheduleView();
        renderHomeTodaySchedule();
    });

    const groupFilterInput = document.getElementById("groupFilterInput");
    let groupFilterDebounceTimer = null;
    groupFilterInput.addEventListener("input", () => {
        const query = groupFilterInput.value.trim().toLowerCase();
        const filtered = query
            ? state.groups.filter((g) => g.toLowerCase().includes(query))
            : state.groups;
        const previousGroup = state.selectedGroup;
        populateGroupSelect(filtered);
        if (state.selectedGroup && state.selectedGroup !== previousGroup) {
            storageSet(STORAGE_KEYS.group, state.selectedGroup);
            clearTimeout(groupFilterDebounceTimer);
            groupFilterDebounceTimer = setTimeout(() => {
                loadScheduleView();
                renderHomeTodaySchedule();
            }, 300);
        }
    });

    const exportIcsBtn = document.getElementById("exportIcsBtn");
    if (exportIcsBtn) {
        exportIcsBtn.addEventListener("click", exportScheduleIcs);
    }

    // Поиск по FAQ и контактам (обновляет только списки, не пересоздавая input)
    const wikiSearchInput = document.getElementById("wikiSearchInput");
    wikiSearchInput.addEventListener("input", () => {
        state.wikiQuery = wikiSearchInput.value;
        renderWikiEasterEgg();
        renderFaqList();
        renderContactsGrid();
    });

    // Делегирование кликов внутри FAQ («Похожие вопросы» и «Уточнить у ИИ»)
    const faqListEl = document.getElementById("faqList");
    faqListEl.addEventListener("click", (event) => {
        const relBtn = event.target.closest("[data-faq-ref]");
        if (relBtn) {
            const [cStr, iStr] = (relBtn.dataset.faqRef || "").split(":");
            openFaqItemByRef(Number(cStr), Number(iStr));
            return;
        }
        const aiBtn = event.target.closest("[data-ask-ai]");
        if (aiBtn) {
            const q = aiBtn.dataset.askAi || "";
            openFloatingAi(q);
        }
    });

    // Глобальный поиск в шапке (без пересоздания input)
    const globalSearchInput = document.getElementById("globalSearchInput");
    const globalSearchWrap = document.getElementById("globalSearchWrap");
    const globalSearchResults = document.getElementById("globalSearchResults");

    if (globalSearchInput && globalSearchResults) {
        globalSearchInput.addEventListener("input", () => {
            renderGlobalSearchDropdown(globalSearchInput.value);
        });
        globalSearchInput.addEventListener("focus", () => {
            if (globalSearchInput.value.trim()) {
                renderGlobalSearchDropdown(globalSearchInput.value);
            }
        });
        globalSearchInput.addEventListener("keydown", (event) => {
            if (event.key === "Escape") {
                hideGlobalSearchDropdown();
                globalSearchInput.blur();
            } else if (event.key === "Enter") {
                const q = globalSearchInput.value.trim();
                if (q) {
                    event.preventDefault();
                    hideGlobalSearchDropdown();
                    openFloatingAi(q);
                }
            }
        });

        globalSearchResults.addEventListener("click", (event) => {
            const secretTarget = event.target.closest("[data-secret-theme]");
            if (secretTarget) {
                applyTheme(state.theme === "arzamas" ? "light" : "arzamas");
                renderGlobalSearchDropdown(globalSearchInput.value);
                return;
            }
            const faqTarget = event.target.closest("[data-search-faq]");
            if (faqTarget) {
                const [cStr, iStr] = (faqTarget.dataset.searchFaq || "").split(":");
                hideGlobalSearchDropdown();
                openFaqItemByRef(Number(cStr), Number(iStr));
                return;
            }
            const contactTarget = event.target.closest("[data-search-contact]");
            if (contactTarget) {
                const idx = Number(contactTarget.dataset.searchContact);
                hideGlobalSearchDropdown();
                switchTab("wiki");
                state.wikiQuery = "";
                if (wikiSearchInput) {
                    wikiSearchInput.value = "";
                }
                renderFaqList();
                renderContactsGrid();
                const card = document.getElementById(`contact-card-${idx}`);
                if (card) {
                    card.scrollIntoView({ behavior: "smooth", block: "center" });
                    card.classList.add("contact-highlight");
                    setTimeout(() => card.classList.remove("contact-highlight"), 1400);
                }
                return;
            }
            const aiTarget = event.target.closest("[data-search-ai]");
            if (aiTarget) {
                const q = aiTarget.dataset.searchAi || "";
                hideGlobalSearchDropdown();
                openFloatingAi(q);
            }
        });

        document.addEventListener("click", (event) => {
            if (globalSearchWrap && !globalSearchWrap.contains(event.target)) {
                hideGlobalSearchDropdown();
            }
        });
    }

    // Чат ИИ-консультанта и плавающий диалог
    initFloatingAiWidget();

    appendChatMessage(
        "assistant",
        "Здравствуйте! Я цифровой консультант <strong>ПолиГид</strong>. Задайте вопрос по поступлению, учебному процессу, оплате обучения, стипендиям или общежитиям Московского Политеха."
    );

    document.getElementById("chatForm").addEventListener("submit", (event) => {
        event.preventDefault();
        sendAssistantQuestion(document.getElementById("chatInput").value, "tab");
    });

    document.querySelectorAll("[data-question]").forEach((chip) => {
        chip.addEventListener("click", () => {
            sendAssistantQuestion(chip.dataset.question || "", "tab");
        });
    });

    renderRoleSpotlight();

    // Обновляем статус текущей пары раз в минуту
    setInterval(() => {
        const cacheKey = `${state.selectedGroup}__${state.session}`;
        const cachedPromise = state.scheduleCache.get(cacheKey);
        if (cachedPromise) {
            cachedPromise.then(renderCurrentPairBanner).catch(() => {});
        }
    }, 60000);

    // Параллельная загрузка начальных данных из FastAPI
    const statusBadge = document.getElementById("systemStatusBadge");
    const statusTextEl = document.getElementById("systemStatusText");
    const metricChunks = document.getElementById("metricChunks");
    const metricGroups = document.getElementById("metricGroups");
    const metricFaq = document.getElementById("metricFaq");
    const metricContacts = document.getElementById("metricContacts");

    const healthPromise = fetchJson("/api/health")
        .then((health) => {
            const schedLabel = health.schedule_online ? "расписание онлайн" : "кэш расписания";
            if (statusTextEl) {
                statusTextEl.textContent = `API активен · документов: ${health.chunks_loaded} · ${schedLabel}`;
            } else if (statusBadge) {
                statusBadge.textContent = `🟢 API активен · документов: ${health.chunks_loaded} · ${schedLabel}`;
            }
            if (statusBadge) {
                statusBadge.classList.remove("offline");
            }
            if (metricChunks) {
                metricChunks.textContent = String(health.chunks_loaded ?? "—");
            }
        })
        .catch(() => {
            if (statusTextEl) {
                statusTextEl.textContent = "Нет связи с API";
            } else if (statusBadge) {
                statusBadge.textContent = "⚠️ Нет связи с API";
            }
            if (statusBadge) {
                statusBadge.classList.add("offline");
            }
        });

    const groupsPromise = fetchJson("/api/groups")
        .then((data) => {
            state.groups = data.groups || [];
            if (metricGroups) {
                metricGroups.textContent = String(state.groups.length);
            }
            if (!state.groups.includes(state.selectedGroup)) {
                if (state.groups.includes("241-321")) {
                    state.selectedGroup = "241-321";
                } else if (state.groups.length > 0) {
                    state.selectedGroup = state.groups[0];
                }
            }
            populateGroupSelect(state.groups);
            return Promise.all([loadScheduleView(), renderHomeTodaySchedule()]);
        })
        .catch((err) => {
            document.getElementById("scheduleContainer").innerHTML =
                `<div class="empty-state">Не удалось загрузить список групп: ${escapeHtml(err.message)}</div>`;
        });

    const faqPromise = fetchJson("/api/faq")
        .then((data) => {
            state.faqCategories = data.categories || [];
            const totalFaq = state.faqCategories.reduce((acc, cat) => acc + ((cat.items && cat.items.length) || 0), 0);
            if (metricFaq) {
                metricFaq.textContent = String(totalFaq);
            }
            renderWikiEasterEgg();
    renderFaqCategoryPills();
            renderFaqList();
        })
        .catch((err) => {
            document.getElementById("faqList").innerHTML =
                `<div class="empty-state">Не удалось загрузить базу знаний: ${escapeHtml(err.message)}</div>`;
        });

    const contactsPromise = fetchJson("/api/contacts")
        .then((data) => {
            state.contacts = data.departments || [];
            if (metricContacts) {
                metricContacts.textContent = String(state.contacts.length);
            }
            renderContactsGrid();
        })
        .catch((err) => {
            document.getElementById("contactsGrid").innerHTML =
                `<div class="empty-state">Не удалось загрузить контакты: ${escapeHtml(err.message)}</div>`;
        });

    await Promise.allSettled([healthPromise, groupsPromise, faqPromise, contactsPromise]);
}

document.addEventListener("DOMContentLoaded", initPortal);
