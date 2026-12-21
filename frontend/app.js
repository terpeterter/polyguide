"use strict";

const DAYS_ORDER = ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота"];
const DAYS_SHORT = {
    "Понедельник": "Пн",
    "Вторник": "Вт",
    "Среда": "Ср",
    "Четверг": "Чт",
    "Пятница": "Пт",
    "Суббота": "Сб",
};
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
    scheduleView: "polyguide_schedule_view",
};
const DEFAULT_SCHEDULE_GROUP = "261-922";
const storedScheduleGroup = storageGet(STORAGE_KEYS.group, "");
const initialScheduleGroup = !storedScheduleGroup || storedScheduleGroup === "241-321"
    ? DEFAULT_SCHEDULE_GROUP
    : storedScheduleGroup;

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

const VALID_THEMES = new Set(["retro", "modern", "arzamas", "novosib"]);
const rawSavedTheme = storageGet(STORAGE_KEYS.theme, "retro");
const migratedTheme = rawSavedTheme === "dark" ? "modern" : rawSavedTheme === "light" ? "retro" : rawSavedTheme;
const savedRole = storageGet(STORAGE_KEYS.role, "student");
const savedDay = storageGet(STORAGE_KEYS.day, "");
const savedWeekMode = storageGet(STORAGE_KEYS.weekMode, "current");
const savedSession = Number(storageGet(STORAGE_KEYS.session, "0"));
const savedScheduleView = storageGet(STORAGE_KEYS.scheduleView, "table");

const state = {
    theme: VALID_THEMES.has(migratedTheme) ? migratedTheme : "retro",
    role: VALID_ROLES.has(savedRole) ? savedRole : "student",
    groups: [],
    selectedGroup: initialScheduleGroup,
    selectedDay: VALID_DAYS.has(savedDay) ? savedDay : getDefaultDayName(),
    weekMode: VALID_WEEK_MODES.has(savedWeekMode) ? savedWeekMode : "current",
    session: savedSession === 1 ? 1 : 0,
    scheduleView: savedScheduleView === "cards" ? "cards" : "table",
    scheduleCache: new Map(),
    scheduleReqId: 0,
    todayReqId: 0,
    faqCategories: [],
    contacts: [],
    assistantHistory: [],
    selectedFaqCategory: "ALL",
    wikiQuery: "",
};

const GUIDE_FAQ_GROUPS = {
    faculties: [
        "Какие факультеты есть в Московском Политехе и сколько их?",
        "Какие специальности и направления подготовки доступны для изучения?",
        "Какие направления подготовки есть на бакалавриате?",
        "Какие формы обучения есть в Московском Политехе?",
        "На каком факультете направление Прикладная математика и информатика (ПМИ)?",
    ],
    tuition: [
        "Сколько стоит обучение в Московском Политехе?",
        "Сколько стоит обучение в Московском Политехе на 2026/2027 год?",
        "Сколько стоит магистратура в Московском Политехе?",
        "Сколько стоит заочное обучение в Политехе?",
        "Сколько стоит очно-заочное (вечернее) обучение в Политехе?",
        "Сколько стоит аспирантура в Московском Политехе?",
        "Сколько стоит обучение по моему направлению (стоимость по направлениям и специальностям)?",
        "Сколько стоит обучение по направлению ПМИ?",
        "Какие скидки есть на платное обучение за баллы?",
        "Возможна ли рассрочка или скидка при платном обучении?",
        "Когда нужно платить за обучение?",
    ],
    scores: [
        "Какой проходной балл в Московский Политех?",
        "Какой проходной балл на заочную форму обучения?",
        "Какие минимальные баллы ЕГЭ нужны для поступления в 2026 году?",
        "Сколько баллов дают индивидуальные достижения?",
        "Дают ли баллы за значок ГТО и олимпиады?",
    ],
    senior: [
        "Как оформить производственную или преддипломную практику?",
        "Что входит в государственную итоговую аттестацию (ГИА)?",
        "Как выбрать тему ВКР и научного руководителя?",
        "Какие этапы подготовки ВКР пройти до защиты?",
        "Какой процент оригинальности нужен для ВКР (антиплагиат)?",
        "Как проходит защита ВКР (диплома)?",
        "Где найти методические указания по ВКР и курсовым работам?",
        "Какие были сроки приёма документов в магистратуру в 2026 году?",
    ],
    calendar: [
        "Где посмотреть расписание своей группы?",
        "Когда праздничные и выходные дни в Политехе?",
        "Когда каникулы и сессия?",
    ],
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

function stripInlineSourceFilename(text) {
    return String(text || "")
        .replace(/(?:^|\n)[^\n]*Источник:[^\n]*\.(?:md|pdf|txt)[^\n]*(?=\r?\n|$)/gi, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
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
    const normalized = VALID_THEMES.has(theme) ? theme : "retro";
    state.theme = normalized;
    if (normalized === "retro") {
        delete document.documentElement.dataset.theme;
    } else {
        document.documentElement.dataset.theme = normalized;
    }
    storageSet(STORAGE_KEYS.theme, normalized);

    const btn = document.getElementById("themeToggleBtn");
    const icon = document.getElementById("themeToggleIcon");
    const label = document.getElementById("themeToggleLabel");
    if (btn && icon && label) {
        btn.setAttribute("aria-pressed", String(normalized !== "retro"));
        if (normalized === "modern") {
            icon.textContent = "⚡";
            label.textContent = "МосПолитех Модерн";
        } else if (normalized === "arzamas") {
            icon.textContent = "🍒";
            label.textContent = "Арзамас";
        } else if (normalized === "novosib") {
            icon.textContent = "❄️";
            label.textContent = "Новосиб";
        } else {
            icon.textContent = "🕹️";
            label.textContent = "80s Ретро";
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
    const hasArzamas = q.includes("арзамас");
    const hasNovosib = q.includes("новосиб");
    /* [TEMP_LUDKA_START] */
    const hasLudka = q.includes("лудка");
    /* [TEMP_LUDKA_END] */
    if (!hasArzamas && !hasNovosib && !hasLudka) {
        banner.classList.add("hidden");
        banner.innerHTML = "";
        return;
    }

    const parts = [];
    if (hasArzamas) {
        const isActive = state.theme === "arzamas";
        parts.push(`
            <div class="easter-egg-banner-row">
                <span>✨ <strong>Секретный режим «Арзамас» найден!</strong> ${isActive ? "Бордово-белая тема сейчас активна." : "Можно переключить оформление портала в бордово-белую палитру."}</span>
                <button class="card-action" type="button" data-wiki-secret-theme="arzamas">${isActive ? "🕹️ Вернуть «80s Ретро»" : "🍒 Включить бордово-белую тему"}</button>
            </div>
        `);
    }
    if (hasNovosib) {
        const isActive = state.theme === "novosib";
        parts.push(`
            <div class="easter-egg-banner-row">
                <span>✨ <strong>Секретный режим «Новосиб» найден!</strong> ${isActive ? "Фиолетово-белая тема сейчас активна." : "Можно переключить оформление портала в фиолетово-белую палитру."}</span>
                <button class="card-action" type="button" data-wiki-secret-theme="novosib">${isActive ? "🕹️ Вернуть «80s Ретро»" : "❄️ Включить фиолетово-белую тему"}</button>
            </div>
        `);
    }
    /* [TEMP_LUDKA_START] */
    if (hasLudka) {
        parts.push(`
            <div class="easter-egg-banner-row">
                <span>🎰 <strong>Секретный режим «Лудка» найден!</strong> Мини-автомат Политеха готов к запуску.</span>
                <button id="wikiLudkaBtn" class="card-action" type="button">🎲 Открыть мини-казино</button>
            </div>
        `);
    }
    /* [TEMP_LUDKA_END] */

    banner.classList.remove("hidden");
    banner.innerHTML = parts.join("");
    banner.querySelectorAll("[data-wiki-secret-theme]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const target = btn.dataset.wikiSecretTheme === "novosib" ? "novosib" : "arzamas";
            applyTheme(state.theme === target ? "retro" : target);
        });
    });
    /* [TEMP_LUDKA_START] */
    const ludkaBtn = document.getElementById("wikiLudkaBtn");
    if (ludkaBtn) {
        ludkaBtn.addEventListener("click", openLudkaModal);
    }
    /* [TEMP_LUDKA_END] */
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

function getLessonTypeKey(lessonType) {
    const lower = String(lessonType || "").toLowerCase();
    if (lower.includes("лекц")) {
        return "lecture";
    }
    if (lower.includes("лаб")) {
        return "lab";
    }
    return "practice";
}

function isLessonActiveNow(lesson, dayName, forceCurrentWeek = false) {
    if (!dayName || (!forceCurrentWeek && state.weekMode !== "current")) {
        return false;
    }
    const now = new Date();
    const todayName = JS_DAY_TO_RU[now.getDay()];
    if (dayName !== todayName) {
        return false;
    }
    const startMin = timeToMinutes(lesson.time_start);
    const endMin = timeToMinutes(lesson.time_end);
    if (startMin === null || endMin === null) {
        return false;
    }
    const nowMin = now.getHours() * 60 + now.getMinutes();
    return nowMin >= startMin && nowMin < endMin;
}

function refreshLiveLessonIndicators() {
    document.querySelectorAll("[data-live-day][data-live-start][data-live-end]").forEach((element) => {
        const active = isLessonActiveNow(
            {
                time_start: element.dataset.liveStart,
                time_end: element.dataset.liveEnd,
            },
            element.dataset.liveDay,
            element.dataset.liveForceWeek === "true"
        );
        element.classList.toggle("lesson-active-now", active);

        const existingTag = element.querySelector(".live-pair-tag");
        if (active && !existingTag) {
            const label = element.querySelector(".lesson-top strong") || element.querySelector(".table-time-cell strong");
            if (label) {
                const tag = document.createElement("span");
                tag.className = "live-pair-tag";
                tag.textContent = "LIVE";
                if (element.classList.contains("lesson-card")) {
                    label.appendChild(document.createTextNode(" "));
                    label.appendChild(tag);
                } else {
                    label.parentNode.insertBefore(tag, label.nextSibling);
                }
            }
        } else if (!active && existingTag) {
            existingTag.remove();
        }
    });
}

function updateFooterClock() {
    const clockEl = document.getElementById("footerClock");
    if (!clockEl) {
        return;
    }
    const now = new Date();
    const dayRu = DAYS_SHORT[JS_DAY_TO_RU[now.getDay()]] || "Вс";
    const dd = String(now.getDate()).padStart(2, "0");
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const hh = String(now.getHours()).padStart(2, "0");
    const min = String(now.getMinutes()).padStart(2, "0");
    clockEl.textContent = `🕒 ${dayRu}, ${dd}.${mm} · ${hh}:${min}`;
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

function renderLessonCard(lesson, dayName = "", forceCurrentWeek = false) {
    const badgeClass = getBadgeClass(lesson.lesson_type);
    const typeKey = getLessonTypeKey(lesson.lesson_type);
    const isActive = isLessonActiveNow(lesson, dayName, forceCurrentWeek);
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
    const liveTag = isActive ? `<span class="live-pair-tag">LIVE</span>` : "";

    return `
        <article class="lesson-card type-${typeKey}${isActive ? " lesson-active-now" : ""}" data-live-day="${escapeHtml(dayName)}" data-live-start="${escapeHtml(lesson.time_start)}" data-live-end="${escapeHtml(lesson.time_end)}" data-live-force-week="${forceCurrentWeek}">
            <div class="lesson-top">
                <strong>Пара ${escapeHtml(lesson.number)} · ${escapeHtml(lesson.time_start)} — ${escapeHtml(lesson.time_end)}${liveTag}</strong>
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

function renderScheduleTable(lessons, dayName = "") {
    const rowsHtml = lessons
        .map((lesson) => {
            const badgeClass = getBadgeClass(lesson.lesson_type);
            const typeKey = getLessonTypeKey(lesson.lesson_type);
            const isActive = isLessonActiveNow(lesson, dayName);
            const link = safeHttpUrl(lesson.e_link);
            const teacherName = lesson.teacher && lesson.teacher.trim()
                ? lesson.teacher.trim()
                : "Не указан";
            const campusText = String(lesson.campus || "").trim() || "Московский Политех";
            const roomHtml = formatRoomHtml(lesson.room);
            const datesNote = lesson.dates
                ? `<div class="table-dates-note">📅 ${escapeHtml(lesson.dates)}</div>`
                : "";
            const linkNote = link
                ? `<div class="table-dates-note">🔗 <a href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">Ссылка на занятие</a></div>`
                : "";
            const liveTag = isActive ? `<span class="live-pair-tag">LIVE</span>` : "";

            return `
                <tr class="row-${typeKey}${isActive ? " lesson-active-now" : ""}" data-live-day="${escapeHtml(dayName)}" data-live-start="${escapeHtml(lesson.time_start)}" data-live-end="${escapeHtml(lesson.time_end)}">
                    <td class="table-time-cell">
                        <strong>Пара ${escapeHtml(lesson.number)}</strong>${liveTag}<br>
                        <span>${escapeHtml(lesson.time_start)}–${escapeHtml(lesson.time_end)}</span>
                    </td>
                    <td>
                        <div class="table-subject-title">${escapeHtml(lesson.subject)}</div>
                        ${datesNote}
                        ${linkNote}
                    </td>
                    <td><span class="lesson-badge ${badgeClass}">${escapeHtml(lesson.lesson_type)}</span></td>
                    <td>${escapeHtml(teacherName)}</td>
                    <td>ауд. ${roomHtml} <span class="muted">(${escapeHtml(campusText)})</span></td>
                </tr>
            `;
        })
        .join("");

    return `
        <div class="schedule-table-wrap">
            <table class="schedule-table">
                <thead>
                    <tr>
                        <th>Пара / Время</th>
                        <th>Дисциплина</th>
                        <th>Тип</th>
                        <th>Преподаватель</th>
                        <th>Аудитория и корпус</th>
                    </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
            </table>
        </div>
    `;
}

function updateScheduleViewButtons() {
    document.querySelectorAll("[data-schedule-view]").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.scheduleView === state.scheduleView);
    });
}

function renderScheduleDayPills() {
    const wrap = document.getElementById("scheduleDayPills");
    if (!wrap) {
        return;
    }
    const todayName = JS_DAY_TO_RU[new Date().getDay()];
    const pills = [
        ...DAYS_ORDER.map((d) => ({ value: d, label: DAYS_SHORT[d] || d, isToday: d === todayName })),
        { value: "ALL", label: "Вся неделя", isToday: false },
    ];
    wrap.innerHTML = pills
        .map((p) => {
            const activeCls = state.selectedDay === p.value ? " active" : "";
            const todayCls = p.isToday ? " is-today" : "";
            const todayDot = p.isToday ? " •" : "";
            return `<button class="day-pill-btn${activeCls}${todayCls}" type="button" data-day-pill="${escapeHtml(p.value)}">${escapeHtml(p.label)}${todayDot}</button>`;
        })
        .join("");
}

function renderScheduleSummaryBar(lessons) {
    const bar = document.getElementById("scheduleSummaryBar");
    if (!bar) {
        return;
    }
    if (!lessons || lessons.length === 0) {
        bar.classList.add("hidden");
        bar.innerHTML = "";
        return;
    }
    let lectures = 0;
    let labs = 0;
    let practices = 0;
    const campuses = new Set();

    lessons.forEach((lesson) => {
        const key = getLessonTypeKey(lesson.lesson_type);
        if (key === "lecture") {
            lectures += 1;
        } else if (key === "lab") {
            labs += 1;
        } else {
            practices += 1;
        }
        const campus = String(lesson.campus || "").trim();
        if (campus) {
            campuses.add(campus);
        }
    });

    const parts = [`<span class="summary-chip">📚 Всего пар: ${lessons.length}</span>`];
    if (lectures > 0) {
        parts.push(`<span class="summary-chip">🟡 Лекций: ${lectures}</span>`);
    }
    if (practices > 0) {
        parts.push(`<span class="summary-chip">🔵 Практик: ${practices}</span>`);
    }
    if (labs > 0) {
        parts.push(`<span class="summary-chip">🟣 Лаб.: ${labs}</span>`);
    }
    if (campuses.size > 0) {
        parts.push(`<span class="summary-chip">📍 ${escapeHtml(Array.from(campuses).join(", "))}</span>`);
    }

    bar.innerHTML = parts.join("");
    bar.classList.remove("hidden");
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
    const tomorrowEl = document.getElementById("homeTomorrowSummary");
    const titleEl = document.getElementById("homeTodayTitle");

    if (state.role !== "student") {
        wrap.classList.add("hidden");
        return;
    }

    wrap.classList.remove("hidden");
    const jsToday = new Date().getDay();
    const todayName = getDefaultDayName();
    const tomorrowRu = JS_DAY_TO_RU[(jsToday + 1) % 7];
    const reqId = ++state.todayReqId;
    titleEl.textContent = jsToday === 0
        ? `📅 Ближайшие пары — понедельник (группа ${state.selectedGroup})`
        : `📅 Пары на ${todayName.toLowerCase()} (группа ${state.selectedGroup})`;
    container.innerHTML = `<div class="empty-state">Загрузка расписания на сегодня...</div>`;
    if (tomorrowEl) {
        tomorrowEl.classList.add("hidden");
    }

    try {
        const data = await fetchWeekSchedule(state.selectedGroup, 0);
        if (reqId !== state.todayReqId) {
            return;
        }
        const rawLessons = (data.days && data.days[todayName]) || [];
        const lessons = filterLessonsByWeekMode(rawLessons, "current", 0);

        if (tomorrowEl) {
            if (!tomorrowRu || tomorrowRu === "Воскресенье") {
                tomorrowEl.innerHTML = `<span>🗓️ <strong>Завтра (воскресенье):</strong> выходной день</span><span class="muted">Хорошего отдыха!</span>`;
            } else {
                const rawTomorrow = (data.days && data.days[tomorrowRu]) || [];
                const tomorrowLessons = filterLessonsByWeekMode(rawTomorrow, "current", 0);
                if (tomorrowLessons.length === 0) {
                    tomorrowEl.innerHTML = `<span>🗓️ <strong>Завтра (${escapeHtml(tomorrowRu.toLowerCase())}):</strong> пар нет</span><span class="muted">Группа ${escapeHtml(state.selectedGroup)}</span>`;
                } else {
                    const first = tomorrowLessons[0];
                    const last = tomorrowLessons[tomorrowLessons.length - 1];
                    const campus = String(first.campus || "").trim() || "Московский Политех";
                    tomorrowEl.innerHTML = `
                        <span>🗓️ <strong>Завтра (${escapeHtml(tomorrowRu.toLowerCase())}):</strong> ${tomorrowLessons.length} пар(ы), ${escapeHtml(first.time_start)}–${escapeHtml(last.time_end)}</span>
                        <span class="muted">Первая: ${escapeHtml(first.subject)} (${escapeHtml(campus)})</span>
                    `;
                }
            }
            tomorrowEl.classList.remove("hidden");
        }

        if (lessons.length === 0) {
            container.innerHTML = `<div class="empty-state">На ${escapeHtml(todayName)} актуальных занятий нет.</div>`;
            return;
        }
        container.innerHTML = lessons.map((lesson) => renderLessonCard(lesson, todayName, true)).join("");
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
    updateScheduleViewButtons();
    renderScheduleDayPills();

    if (!state.selectedGroup) {
        renderScheduleSummaryBar([]);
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
            : data.is_cached
                ? `🟡 Последние загруженные данные rasp.dmami.ru · Группа ${data.group} · ${weekLabel}`
                : `⚠️ Нет связи с расписанием · Группа ${data.group} · ${weekLabel}`;

        renderCurrentPairBanner(data);

        const daysToRender = state.selectedDay === "ALL" ? DAYS_ORDER : [state.selectedDay];
        let renderedSections = 0;
        const allFilteredLessons = [];
        const htmlParts = [];

        for (const dayName of daysToRender) {
            const rawLessons = (data.days && data.days[dayName]) || [];
            const lessons = filterLessonsByWeekMode(rawLessons, state.weekMode, state.session);
            allFilteredLessons.push(...lessons);

            if (state.selectedDay === "ALL" && lessons.length === 0) {
                continue;
            }
            renderedSections += 1;
            let body;
            if (lessons.length === 0) {
                body = `<div class="empty-state">На ${escapeHtml(dayName)} занятий не найдено.</div>`;
            } else if (state.scheduleView === "table") {
                body = renderScheduleTable(lessons, dayName);
            } else {
                body = `<div class="lessons-grid">${lessons.map((lesson) => renderLessonCard(lesson, dayName)).join("")}</div>`;
            }

            htmlParts.push(`
                <div class="day-section">
                    <h3 class="day-title">${escapeHtml(dayName)}</h3>
                    ${body}
                </div>
            `);
        }

        renderScheduleSummaryBar(allFilteredLessons);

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
        renderScheduleSummaryBar([]);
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

function copyTextWithFeedback(text, btnEl) {
    const val = String(text || "").trim();
    if (!val) {
        return;
    }
    const finish = () => {
        if (!btnEl) {
            return;
        }
        const orig = btnEl.dataset.origLabel || btnEl.textContent;
        btnEl.dataset.origLabel = orig;
        btnEl.textContent = "✓ Скопировано";
        btnEl.classList.add("copied");
        setTimeout(() => {
            btnEl.textContent = orig;
            btnEl.classList.remove("copied");
        }, 1400);
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(val).then(finish).catch(() => {});
        return;
    }
    try {
        const ta = document.createElement("textarea");
        ta.value = val;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
        finish();
    } catch {
        // Игнорируем недоступность буфера обмена
    }
}

function formatPhonesHtml(rawPhone) {
    const raw = String(rawPhone || "").trim();
    if (!raw || raw === "—") {
        return escapeHtml(raw || "—");
    }
    const phoneRegex = /(\+?\d[\d\s()-]{5,}\d)/g;
    let out = "";
    let lastIndex = 0;
    let match;
    while ((match = phoneRegex.exec(raw)) !== null) {
        out += escapeHtml(raw.slice(lastIndex, match.index));
        const display = match[1].trim();
        const digits = display.replace(/[^\d+]/g, "");
        if (digits.replace(/\D/g, "").length >= 6) {
            out += `<a href="tel:${escapeHtml(digits)}">${escapeHtml(display)}</a>`;
        } else {
            out += escapeHtml(display);
        }
        lastIndex = phoneRegex.lastIndex;
    }
    out += escapeHtml(raw.slice(lastIndex));
    return out;
}

function formatEmailsHtml(rawEmail) {
    const raw = String(rawEmail || "").trim();
    if (!raw || raw === "—") {
        return escapeHtml(raw || "—");
    }
    const emailRegex = /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;
    let out = "";
    let lastIndex = 0;
    let match;
    while ((match = emailRegex.exec(raw)) !== null) {
        out += escapeHtml(raw.slice(lastIndex, match.index));
        const email = match[1];
        out += `<a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a>`;
        lastIndex = emailRegex.lastIndex;
    }
    out += escapeHtml(raw.slice(lastIndex));
    return out;
}

function updateWikiMatchCount(faqCount, contactCount) {
    const el = document.getElementById("wikiMatchCount");
    if (!el) {
        return;
    }
    el.textContent = `Найдено: статей — ${faqCount} · подразделений — ${contactCount}`;
}

function syncToggleAllFaqButton() {
    const btn = document.getElementById("toggleAllFaqBtn");
    const listEl = document.getElementById("faqList");
    if (!btn || !listEl) {
        return;
    }
    const items = listEl.querySelectorAll("details.faq-item");
    if (items.length === 0) {
        btn.classList.add("hidden");
        return;
    }
    btn.classList.remove("hidden");
    const allOpen = Array.from(items).every((d) => d.open);
    btn.textContent = allOpen ? "📁 Свернуть все" : "📂 Развернуть все";
}

function renderFaqCategoryPills() {
    const pillsRow = document.getElementById("faqCategoryPills");
    const totalCount = state.faqCategories.reduce((sum, c) => sum + ((c.items && c.items.length) || 0), 0);
    const pills = [
        { id: "ALL", title: `Все темы (${totalCount})` },
        ...state.faqCategories.map((cat) => ({
            id: cat.id,
            title: `${cat.title} (${(cat.items && cat.items.length) || 0})`,
        })),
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
    let totalMatchedFaq = 0;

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
        totalMatchedFaq += matchedEntries.length;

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

    state.lastFaqMatchCount = totalMatchedFaq;
    updateWikiMatchCount(state.lastFaqMatchCount || 0, state.lastContactMatchCount || 0);
    syncToggleAllFaqButton();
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

    state.lastContactMatchCount = filtered.length;
    updateWikiMatchCount(state.lastFaqMatchCount || 0, state.lastContactMatchCount || 0);

    if (filtered.length === 0) {
        grid.innerHTML = `<div class="empty-state">Подходящие подразделения не найдены.</div>`;
        return;
    }

    grid.innerHTML = filtered
        .map(({ dep, idx }) => {
            const phoneCopyBtn = dep.phone && dep.phone !== "—"
                ? `<button class="copy-mini-btn" type="button" data-copy-text="${escapeHtml(dep.phone)}">📋 Копировать</button>`
                : "";
            const emailCopyBtn = dep.email && dep.email !== "—"
                ? `<button class="copy-mini-btn" type="button" data-copy-text="${escapeHtml(dep.email)}">📋 Копировать</button>`
                : "";
            return `
            <article class="contact-card" id="contact-card-${idx}">
                <h4>📍 ${escapeHtml(dep.name)}</h4>
                <p class="contact-desc">${escapeHtml(dep.description)}</p>
                <div class="contact-line"><strong>Адрес:</strong> ${escapeHtml(dep.address)}</div>
                <div class="contact-line"><strong>Телефон:</strong> ${formatPhonesHtml(dep.phone)} ${phoneCopyBtn}</div>
                <div class="contact-line"><strong>Email:</strong> ${formatEmailsHtml(dep.email)} ${emailCopyBtn}</div>
                <div class="contact-line"><strong>График:</strong> ${escapeHtml(dep.schedule)}</div>
            </article>
        `;
        })
        .join("");
}

function findFaqItemByQuestion(question) {
    for (const category of state.faqCategories) {
        const item = (category.items || []).find((entry) => entry.question === question);
        if (item) {
            return item;
        }
    }
    return null;
}

function renderGuideFaqItems(containerId, questions) {
    const container = document.getElementById(containerId);
    if (!container) {
        return;
    }

    const items = questions.map(findFaqItemByQuestion).filter(Boolean);
    if (items.length === 0) {
        container.innerHTML = `<div class="empty-state">Раздел пока не заполнен.</div>`;
        return;
    }

    container.innerHTML = items.map((item) => `
        <details class="guide-faq-card">
            <summary>${escapeHtml(item.question)}</summary>
            <div class="guide-faq-answer">${formatAssistantText(item.answer || "")}</div>
            ${item.source ? `<div class="guide-faq-source"><strong>Источник:</strong> ${formatSourceHtml(item.source)}</div>` : ""}
        </details>
    `).join("");
}

function renderApplicantGuide() {
    renderGuideFaqItems("guideFacultyFaq", GUIDE_FAQ_GROUPS.faculties);
    renderGuideFaqItems("guideTuitionItems", GUIDE_FAQ_GROUPS.tuition);
    renderGuideFaqItems("guideScoreItems", GUIDE_FAQ_GROUPS.scores);
    renderGuideFaqItems("guideSeniorItems", GUIDE_FAQ_GROUPS.senior);
    renderGuideFaqItems("guideCalendarItems", GUIDE_FAQ_GROUPS.calendar);

    const grid = document.getElementById("guideFacultyGrid");
    if (!grid) {
        return;
    }
    const faculties = state.contacts.filter((department) => String(department.id || "").startsWith("faculty_"));
    if (faculties.length === 0) {
        grid.innerHTML = `<div class="empty-state">Контакты факультетов пока не загружены.</div>`;
        return;
    }

    grid.innerHTML = faculties.map((faculty) => `
        <article class="guide-faculty-card">
            <h4>${escapeHtml(faculty.name)}</h4>
            <p>${escapeHtml(faculty.description)}</p>
            <div class="contact-line"><strong>Адрес:</strong> ${escapeHtml(faculty.address)}</div>
            <div class="contact-line"><strong>Телефон:</strong> ${formatPhonesHtml(faculty.phone)}</div>
            <div class="contact-line"><strong>Email:</strong> ${formatEmailsHtml(faculty.email)}</div>
        </article>
    `).join("");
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

    // Секретные пасхалки: «Арзамас» (бордово-белая) и «Новосиб» (фиолетово-белая)
    if (qLower.includes("арзамас")) {
        const isArzamas = state.theme === "arzamas";
        itemsHtml.push(`
            <button class="search-dropdown-item search-dropdown-secret" type="button" data-secret-theme="arzamas">
                <span>🍒 ${isArzamas ? "Выключить бордово-белую тему «Арзамас»" : "Секретная тема «Арзамас» · Бордово-белая палитра"}</span>
                <span class="search-dropdown-meta">${isArzamas ? "Вернуть тему по умолчанию" : "Нажмите, чтобы переключить оформление"}</span>
            </button>
        `);
    }
    if (qLower.includes("новосиб")) {
        const isNovosib = state.theme === "novosib";
        itemsHtml.push(`
            <button class="search-dropdown-item search-dropdown-secret" type="button" data-secret-theme="novosib">
                <span>❄️ ${isNovosib ? "Выключить фиолетово-белую тему «Новосиб»" : "Секретная тема «Новосиб» · Фиолетово-белая палитра"}</span>
                <span class="search-dropdown-meta">${isNovosib ? "Вернуть тему по умолчанию" : "Нажмите, чтобы переключить оформление"}</span>
            </button>
        `);
    }
    /* [TEMP_LUDKA_START] */
    if (qLower.includes("лудка")) {
        itemsHtml.push(`
            <button class="search-dropdown-item search-dropdown-secret" type="button" data-secret-ludka="1">
                <span>🎰 Секретное мини-казино «Лудка» · Выбей три «М»!</span>
                <span class="search-dropdown-meta">Нажмите или нажмите Enter, чтобы открыть автомат</span>
            </button>
        `);
    }
    /* [TEMP_LUDKA_END] */

    // Совпадения по учебным группам
    const groupHits = state.groups
        .filter((grp) => grp.toLowerCase().includes(qLower))
        .slice(0, 3);
    groupHits.forEach((grp) => {
        itemsHtml.push(`
            <button class="search-dropdown-item" type="button" data-search-group="${escapeHtml(grp)}">
                <span>📅 Группа ${escapeHtml(grp)}</span>
                <span class="search-dropdown-meta">Открыть расписание группы</span>
            </button>
        `);
    });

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

const WELCOME_CHAT_HTML = "Здравствуйте! Я цифровой консультант <strong>ПолиГид</strong>. Задайте вопрос по поступлению, учебному процессу, оплате обучения, стипендиям или общежитиям Московского Политеха.";
let assistantChatGeneration = 0;

function groupChatSources(sources) {
    const groups = new Map();
    (Array.isArray(sources) ? sources : []).forEach((source) => {
        const excerpt = String(source.excerpt || source.snippet || "").trim();
        const references = Array.isArray(source.references)
            ? source.references
                .map((reference) => ({
                    title: String(reference.title || "").trim(),
                    url: safeHttpUrl(reference.url),
                }))
                .filter((reference) => reference.url)
            : [];

        const entries = references.length > 0
            ? references.map((reference) => ({
                key: `url:${reference.url}`,
                title: reference.title || "Открыть первоисточник",
                url: reference.url,
            }))
            : [{
                key: `material:${source.source || source.title || "unknown"}`,
                title: "Материал базы PolyGuide",
                url: "",
            }];

        entries.forEach((entry) => {
            if (!groups.has(entry.key)) {
                groups.set(entry.key, { ...entry, excerpts: [] });
            }
            const group = groups.get(entry.key);
            const contextTitle = `${String(source.title || source.source || "").trim()}${source.page ? `, стр. ${source.page}` : ""}`;
            if (excerpt && !group.excerpts.some((item) => item.text === excerpt && item.title === contextTitle)) {
                group.excerpts.push({ title: contextTitle, text: excerpt });
            }
        });
    });
    return Array.from(groups.values());
}

function createChatBubbleElement(role, htmlBody, sources = [], rawCopyText = "") {
    const msgDiv = document.createElement("div");
    msgDiv.className = `msg ${role}`;

    let sourcesHtml = "";
    if (Array.isArray(sources) && sources.length > 0) {
        const groupedSources = groupChatSources(sources);
        const itemsHtml = groupedSources
            .map((group) => {
                const titleHtml = group.url
                    ? `<a class="msg-source-link" href="${escapeHtml(group.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(group.title)}</a>`
                    : `<strong>${escapeHtml(group.title)}</strong>`;
                const excerptsHtml = group.excerpts
                    .slice(0, 2)
                    .map((item) => `
                        <div class="msg-source-excerpt">
                            ${item.title ? `<strong>Раздел: ${escapeHtml(item.title)}</strong>` : ""}
                            <div>${escapeHtml(item.text)}</div>
                        </div>
                    `)
                    .join("");
                const sourceNote = group.url
                    ? ""
                    : `<div class="msg-source-origin">Внутренний материал базы знаний</div>`;
                return `
                    <div class="msg-source-item">
                        ${titleHtml}
                        ${sourceNote}
                        ${excerptsHtml}
                    </div>
                `;
            })
            .join("");

        sourcesHtml = `
            <details class="msg-sources">
                <summary>📚 Основания ответа (${groupedSources.length})</summary>
                ${itemsHtml}
            </details>
        `;
    }

    const copyBtnHtml = role === "assistant" && rawCopyText
        ? `<div class="msg-footer-row"><button class="msg-copy-btn" type="button" data-copy-text="${escapeHtml(rawCopyText)}">📋 Копировать ответ</button></div>`
        : "";

    msgDiv.innerHTML = `<div class="msg-answer-body">${htmlBody}</div>${sourcesHtml}${copyBtnHtml}`;
    return msgDiv;
}

function appendChatMessage(role, htmlBody, sources = [], rawCopyText = "") {
    const containers = [
        document.getElementById("chatMessages"),
        document.getElementById("floatingChatMessages"),
    ].filter(Boolean);

    const createdNodes = [];
    containers.forEach((box) => {
        const node = createChatBubbleElement(role, htmlBody, sources, rawCopyText);
        box.appendChild(node);
        box.scrollTop = box.scrollHeight;
        createdNodes.push(node);
    });

    return createdNodes;
}

function clearAssistantChat() {
    assistantChatGeneration += 1;
    state.assistantHistory = [];
    [
        document.getElementById("chatMessages"),
        document.getElementById("floatingChatMessages"),
    ]
        .filter(Boolean)
        .forEach((box) => {
            box.innerHTML = "";
        });
    ["chatSubmitBtn", "floatingChatSubmitBtn"].forEach((id) => {
        const button = document.getElementById(id);
        if (button) {
            button.disabled = false;
        }
    });
    appendChatMessage("assistant", WELCOME_CHAT_HTML);
}

async function sendAssistantQuestion(questionText, sourceContext = "tab") {
    const question = questionText.trim();
    if (!question) {
        return;
    }
    const requestGeneration = assistantChatGeneration;
    const conversationHistory = state.assistantHistory.slice(-8);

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

    const loadingNodes = appendChatMessage(
        "assistant",
        `<div class="typing-dots" aria-label="Идёт поиск ответа"><span></span><span></span><span></span></div> <span class="muted">Ищу информацию в базе знаний...</span>`
    );

    let answerNodes = [];
    let answerText = "";
    let displayedAnswerText = "";
    let queuedAnswerText = "";
    let isDrainingAnswerQueue = false;
    let answerSources = [];
    let streamError = "";

    const ensureAnswerBubble = () => {
        if (answerNodes.length === 0) {
            loadingNodes.forEach((node) => node.remove());
            answerNodes = appendChatMessage(
                "assistant",
                `<div class="typing-dots" aria-label="Формирую ответ"><span></span><span></span><span></span></div> <span class="muted">Формирую ответ...</span>`,
                answerSources
            );
        }
        return answerNodes;
    };

    const renderStreamedAnswer = () => {
        ensureAnswerBubble().forEach((node) => {
            const body = node.querySelector(".msg-answer-body");
            if (body) {
                body.innerHTML = formatAssistantText(displayedAnswerText);
            }
            const messageList = node.parentElement;
            if (messageList) {
                messageList.scrollTop = messageList.scrollHeight;
            }
        });
    };

    const drainAnswerQueue = async () => {
        if (isDrainingAnswerQueue) {
            return;
        }
        isDrainingAnswerQueue = true;
        while (
            queuedAnswerText &&
            !streamError &&
            requestGeneration === assistantChatGeneration
        ) {
            const nextPart = queuedAnswerText.slice(0, 5);
            queuedAnswerText = queuedAnswerText.slice(nextPart.length);
            displayedAnswerText += nextPart;
            renderStreamedAnswer();
            await new Promise((resolve) => setTimeout(resolve, 25));
        }
        isDrainingAnswerQueue = false;
    };

    const waitForAnswerQueue = async () => {
        while (isDrainingAnswerQueue || queuedAnswerText) {
            await new Promise((resolve) => setTimeout(resolve, 25));
        }
    };

    const finalizeStreamedAnswer = () => {
        answerNodes.forEach((node) => {
            const body = node.querySelector(".msg-answer-body");
            if (body) {
                body.innerHTML = formatAssistantText(answerText);
            }
            if (answerText && !node.querySelector(".msg-copy-btn")) {
                const footer = document.createElement("div");
                footer.className = "msg-footer-row";
                const button = document.createElement("button");
                button.className = "msg-copy-btn";
                button.type = "button";
                button.dataset.copyText = answerText;
                button.textContent = "📋 Копировать ответ";
                footer.appendChild(button);
                node.appendChild(footer);
            }
        });
    };

    try {
        const response = await fetch("/api/ask/stream", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                question,
                top_k: 3,
                history: conversationHistory,
                schedule_group: state.selectedGroup,
                schedule_session: state.session,
            }),
        });

        if (!response.ok) {
            const errorText = await response.text();
            let errorMessage = errorText;
            try {
                const errorData = JSON.parse(errorText);
                errorMessage = errorData.detail || errorText;
            } catch {
                // Сервер мог вернуть обычный текст ошибки.
            }
            throw new Error(errorMessage || `HTTP ${response.status}`);
        }
        if (!response.body) {
            throw new Error("Браузер не поддерживает потоковый ответ");
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";

        const handleEventBlock = (block) => {
            const dataLines = block
                .split(/\r?\n/)
                .filter((line) => line.startsWith("data:"))
                .map((line) => line.slice(5).trimStart());
            if (dataLines.length === 0) {
                return;
            }

            const event = JSON.parse(dataLines.join("\n"));
            if (requestGeneration !== assistantChatGeneration) {
                return;
            }
            if (event.type === "meta") {
                loadingNodes.forEach((node) => node.remove());
                answerSources = Array.isArray(event.sources) ? event.sources : [];
                ensureAnswerBubble();
            } else if (event.type === "delta") {
                const text = String(event.text || "");
                answerText += text;
                queuedAnswerText += text;
                void drainAnswerQueue();
            } else if (event.type === "error") {
                streamError = String(event.message || "Не удалось получить ответ от сервера.");
                answerText = streamError;
                displayedAnswerText = streamError;
                queuedAnswerText = "";
                renderStreamedAnswer();
            }
        };

        let finished = false;
        while (!finished) {
            const { value, done } = await reader.read();
            buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
            let separatorIndex;
            while ((separatorIndex = buffer.search(/\r?\n\r?\n/)) !== -1) {
                const block = buffer.slice(0, separatorIndex);
                const separator = buffer.match(/\r?\n\r?\n/)[0];
                buffer = buffer.slice(separatorIndex + separator.length);
                handleEventBlock(block);
            }
            finished = done;
        }
        if (buffer.trim()) {
            handleEventBlock(buffer);
        }
        if (requestGeneration !== assistantChatGeneration) {
            return;
        }
        await waitForAnswerQueue();
        if (!answerText) {
            answerText = streamError || "Ответ не получен. Попробуйте задать вопрос ещё раз.";
        }
        answerText = stripInlineSourceFilename(answerText);
        displayedAnswerText = answerText;
        if (answerNodes.length === 0) {
            loadingNodes.forEach((node) => node.remove());
            answerNodes = appendChatMessage("assistant", formatAssistantText(answerText), answerSources, answerText);
        } else {
            finalizeStreamedAnswer();
        }
        if (!streamError) {
            state.assistantHistory = [
                ...conversationHistory,
                { role: "user", content: question.slice(0, 1200) },
                { role: "assistant", content: answerText.slice(0, 1200) },
            ].slice(-8);
        }
    } catch (err) {
        loadingNodes.forEach((node) => node.remove());
        if (requestGeneration !== assistantChatGeneration) {
            return;
        }
        const errorMessage = `Не удалось получить ответ от сервера: ${err.message}`;
        if (answerNodes.length > 0) {
            answerText = errorMessage;
            displayedAnswerText = errorMessage;
            queuedAnswerText = "";
            finalizeStreamedAnswer();
        } else {
            appendChatMessage("assistant", escapeHtml(errorMessage));
        }
    } finally {
        if (requestGeneration === assistantChatGeneration) {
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

/* [TEMP_LUDKA_START] Временная пасхалка «Лудка» */
function openLudkaModal() {
    const modal = document.getElementById("ludkaModal");
    if (modal) {
        modal.classList.remove("hidden");
    }
}

function closeLudkaModal() {
    const modal = document.getElementById("ludkaModal");
    if (modal) {
        modal.classList.add("hidden");
    }
}

function initLudkaModal() {
    const modal = document.getElementById("ludkaModal");
    const closeBtn = document.getElementById("ludkaCloseBtn");
    const spinBtn = document.getElementById("ludkaSpinBtn");
    const reels = [
        document.getElementById("ludkaReel1"),
        document.getElementById("ludkaReel2"),
        document.getElementById("ludkaReel3"),
        document.getElementById("ludkaReel4"),
        document.getElementById("ludkaReel5"),
    ];
    const banner = document.getElementById("ludkaResultBanner");
    const spinsEl = document.getElementById("ludkaSpinsCount");

    if (!modal || !spinBtn || reels.some((r) => !r) || !banner) {
        return;
    }

    const symbolsPool = ["М", "М", "М", "🍒", "🍋", "🍇", "🔔", "⭐", "7️⃣"];
    const winPhrases3M = [
        "🎉 Вперёд, студент! Выпало «МММ» — стипендия сама себя не заработает! 🚀",
        "🔥 Почти зачёт автоматом! Три «М» заряжают на закрытие всех лаб!",
        "🏆 «МММ» в кармане! Вперёд, студент — на Большую Семёновскую без опозданий!",
        "✨ Комбо из трёх «М»! Даже дедлайн по проектной деятельности отступил!",
        "😎 Три «М» — верный знак: сегодня в буфете попадётся самая свежая сосиска в тесте!",
        "⚡ Легендарный дроп «МММ»! Баллы БРС уже тянутся вверх!",
    ];
    let spinsCount = 0;
    let isSpinning = false;

    function pickRandomSymbol() {
        return symbolsPool[Math.floor(Math.random() * symbolsPool.length)];
    }

    if (closeBtn) {
        closeBtn.addEventListener("click", closeLudkaModal);
    }

    modal.addEventListener("click", (event) => {
        if (event.target === modal) {
            closeLudkaModal();
        }
    });

    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && !modal.classList.contains("hidden")) {
            closeLudkaModal();
        }
    });

    spinBtn.addEventListener("click", () => {
        if (isSpinning) {
            return;
        }
        isSpinning = true;
        spinBtn.disabled = true;
        spinsCount += 1;
        if (spinsEl) {
            spinsEl.textContent = `Попыток: ${spinsCount}`;
        }

        banner.className = "ludka-result-banner";
        banner.textContent = "Барабаны крутятся...";
        reels.forEach((r) => {
            r.classList.remove("win");
            r.classList.add("spinning");
        });

        const finalValues = reels.map(() => pickRandomSymbol());
        const locked = reels.map(() => false);

        const tickTimer = setInterval(() => {
            reels.forEach((r, idx) => {
                if (!locked[idx]) {
                    r.textContent = pickRandomSymbol();
                }
            });
        }, 65);

        [220, 360, 500, 640, 780].forEach((delay, idx) => {
            setTimeout(() => {
                locked[idx] = true;
                reels[idx].textContent = finalValues[idx];
                reels[idx].classList.remove("spinning");

                if (idx === reels.length - 1) {
                    clearInterval(tickTimer);
                    isSpinning = false;
                    spinBtn.disabled = false;

                    const mIndices = finalValues
                        .map((val, i) => (val === "М" ? i : -1))
                        .filter((i) => i !== -1);

                    if (mIndices.length >= 3) {
                        mIndices.forEach((i) => reels[i].classList.add("win"));
                        banner.className = "ludka-result-banner win";
                        if (mIndices.length === 5) {
                            banner.textContent = "👑 М-М-М-М-М! АБСОЛЮТНЫЙ ДЖЕКПОТ ПОЛИТЕХА! Вперёд, студент! 🚀";
                        } else if (mIndices.length === 4) {
                            banner.textContent = "💎 ЧЕТЫРЕ «М»! Мегаудача студента Политеха! 🔥";
                        } else {
                            banner.textContent = winPhrases3M[Math.floor(Math.random() * winPhrases3M.length)];
                        }
                    } else if (mIndices.length === 2) {
                        banner.textContent = `Выпало: ${finalValues.join(" · ")}. Две «М» уже есть — чуть-чуть до тройки!`;
                    } else {
                        banner.textContent = `Выпало: ${finalValues.join(" · ")}. Крути ещё — поймай три «М»!`;
                    }
                }
            }, delay);
        });
    });
}
/* [TEMP_LUDKA_END] */

/* ---------- Инициализация портала ---------- */

async function initPortal() {
    applyTheme(state.theme);

    const themeBtn = document.getElementById("themeToggleBtn");
    if (themeBtn) {
        themeBtn.addEventListener("click", () => {
            applyTheme(state.theme === "retro" ? "modern" : "retro");
        });
    }

    updateScheduleViewButtons();
    document.querySelectorAll("[data-schedule-view]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const view = btn.dataset.scheduleView === "cards" ? "cards" : "table";
            state.scheduleView = view;
            storageSet(STORAGE_KEYS.scheduleView, view);
            loadScheduleView();
        });
    });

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
    renderScheduleDayPills();
    daySelect.addEventListener("change", () => {
        state.selectedDay = VALID_DAYS.has(daySelect.value) ? daySelect.value : "ALL";
        storageSet(STORAGE_KEYS.day, state.selectedDay);
        loadScheduleView();
    });

    const scheduleDayPills = document.getElementById("scheduleDayPills");
    if (scheduleDayPills) {
        scheduleDayPills.addEventListener("click", (event) => {
            const pill = event.target.closest("[data-day-pill]");
            if (!pill) {
                return;
            }
            const nextDay = pill.dataset.dayPill || "ALL";
            state.selectedDay = VALID_DAYS.has(nextDay) ? nextDay : "ALL";
            daySelect.value = state.selectedDay;
            storageSet(STORAGE_KEYS.day, state.selectedDay);
            loadScheduleView();
        });
    }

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

    const toggleAllFaqBtn = document.getElementById("toggleAllFaqBtn");
    if (toggleAllFaqBtn) {
        toggleAllFaqBtn.addEventListener("click", () => {
            const items = faqListEl.querySelectorAll("details.faq-item");
            const shouldOpen = !Array.from(items).every((d) => d.open);
            items.forEach((d) => {
                d.open = shouldOpen;
            });
            syncToggleAllFaqButton();
        });
    }

    faqListEl.addEventListener("toggle", syncToggleAllFaqButton, true);

    // Копирование контактов и ответов ИИ
    document.addEventListener("click", (event) => {
        const copyBtn = event.target.closest("[data-copy-text]");
        if (copyBtn) {
            copyTextWithFeedback(copyBtn.dataset.copyText || "", copyBtn);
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
                    /* [TEMP_LUDKA_START] */
                    if (q.toLowerCase().includes("лудка")) {
                        openLudkaModal();
                        return;
                    }
                    /* [TEMP_LUDKA_END] */
                    openFloatingAi(q);
                }
            }
        });

        globalSearchResults.addEventListener("click", (event) => {
            /* [TEMP_LUDKA_START] */
            const ludkaTarget = event.target.closest("[data-secret-ludka]");
            if (ludkaTarget) {
                hideGlobalSearchDropdown();
                openLudkaModal();
                return;
            }
            /* [TEMP_LUDKA_END] */
            const secretTarget = event.target.closest("[data-secret-theme]");
            if (secretTarget) {
                const targetSecret = secretTarget.dataset.secretTheme === "novosib" ? "novosib" : "arzamas";
                applyTheme(state.theme === targetSecret ? "retro" : targetSecret);
                renderGlobalSearchDropdown(globalSearchInput.value);
                return;
            }
            const groupTarget = event.target.closest("[data-search-group]");
            if (groupTarget) {
                const grp = groupTarget.dataset.searchGroup || "";
                if (grp && state.groups.includes(grp)) {
                    state.selectedGroup = grp;
                    storageSet(STORAGE_KEYS.group, grp);
                    if (groupFilterInput) {
                        groupFilterInput.value = "";
                    }
                    populateGroupSelect(state.groups);
                    hideGlobalSearchDropdown();
                    switchTab("schedule");
                    loadScheduleView();
                    renderHomeTodaySchedule();
                }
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
    /* [TEMP_LUDKA_START] */
    initLudkaModal();
    /* [TEMP_LUDKA_END] */

    appendChatMessage("assistant", WELCOME_CHAT_HTML);

    const clearTabChatBtn = document.getElementById("clearTabChatBtn");
    if (clearTabChatBtn) {
        clearTabChatBtn.addEventListener("click", clearAssistantChat);
    }
    const floatingAiClearBtn = document.getElementById("floatingAiClearBtn");
    if (floatingAiClearBtn) {
        floatingAiClearBtn.addEventListener("click", clearAssistantChat);
    }

    updateFooterClock();
    setInterval(() => {
        updateFooterClock();
        refreshLiveLessonIndicators();
    }, 15000);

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
            const schedLabel = health.schedule_online ? "расписание онлайн" : "сервис расписания пока не проверен / недоступен";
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
                if (state.groups.includes(DEFAULT_SCHEDULE_GROUP)) {
                    state.selectedGroup = DEFAULT_SCHEDULE_GROUP;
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
            renderApplicantGuide();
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
            renderApplicantGuide();
        })
        .catch((err) => {
            document.getElementById("contactsGrid").innerHTML =
                `<div class="empty-state">Не удалось загрузить контакты: ${escapeHtml(err.message)}</div>`;
        });

    await Promise.allSettled([healthPromise, groupsPromise, faqPromise, contactsPromise]);
}

document.addEventListener("DOMContentLoaded", initPortal);
