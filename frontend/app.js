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

const ROLE_SPOTLIGHTS = {
    student: {
        title: "🎓 Режим студента",
        body: "Ниже показаны пары на сегодня для выбранной группы. Полную неделю, экзамены и поиск по 600+ группам смотрите во вкладке «Расписание».",
    },
    applicant: {
        title: "🎒 Приёмная комиссия (Абитуриентам)",
        body: "ул. Большая Семёновская, д. 38, корп. В, ауд. В-202 · Тел.: +7 (495) 223-05-23 · Email: priem@mospolytech.ru",
    },
    parent: {
        title: "👨‍👩‍👧 Договорной отдел (Родителям)",
        body: "ул. Большая Семёновская, д. 38, корп. А, ауд. А-210 · Материнский капитал, налоговый вычет 13%, рассрочка оплаты · Тел.: +7 (495) 223-05-23 доб. 1520",
    },
    staff: {
        title: "🏛️ Режим сотрудника и гостя",
        body: "Доступны расписание учебных групп, регламенты университета в базе знаний, контакты подразделений и ИИ-консультант.",
    },
};

const state = {
    role: "student",
    groups: [],
    selectedGroup: "241-321",
    selectedDay: getDefaultDayName(),
    session: 0,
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
    return safe
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
        .replace(/\n/g, "<br>");
}

function safeHttpUrl(url) {
    if (typeof url !== "string") {
        return null;
    }
    const trimmed = url.trim();
    return /^https?:\/\//i.test(trimmed) ? trimmed : null;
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

function renderLessonCard(lesson) {
    const badgeClass = getBadgeClass(lesson.lesson_type);
    const link = safeHttpUrl(lesson.e_link);
    const teacherName = lesson.teacher && lesson.teacher.trim()
        ? lesson.teacher.trim()
        : "Преподаватель не указан";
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
                <span>📍 ауд. ${roomHtml} (${escapeHtml(lesson.campus)})</span>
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
        const lessons = (data.days && data.days[todayName]) || [];
        if (lessons.length === 0) {
            container.innerHTML = `<div class="empty-state">На ${escapeHtml(todayName)} занятий нет.</div>`;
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
        statusText.textContent = data.is_online
            ? `🟢 Онлайн-данные rasp.dmami.ru · Группа ${data.group}`
            : `🟡 Локальный кэш расписания · Группа ${data.group}`;

        const daysToRender = state.selectedDay === "ALL" ? DAYS_ORDER : [state.selectedDay];
        let renderedSections = 0;
        const htmlParts = [];

        for (const dayName of daysToRender) {
            const lessons = (data.days && data.days[dayName]) || [];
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
                ? " Если группа заочная или модульная, попробуйте переключить режим на «Экзаменационная сессия»."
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
            renderFaqCategoryPills();
            renderFaqList();
        });
    });
}

function renderFaqList() {
    const listEl = document.getElementById("faqList");
    const q = state.wikiQuery.trim().toLowerCase();
    const sections = [];

    for (const category of state.faqCategories) {
        if (state.selectedFaqCategory !== "ALL" && category.id !== state.selectedFaqCategory) {
            continue;
        }
        const items = (category.items || []).filter((item) => {
            if (!q) {
                return true;
            }
            return (
                String(item.question || "").toLowerCase().includes(q) ||
                String(item.answer || "").toLowerCase().includes(q)
            );
        });

        if (items.length === 0) {
            continue;
        }

        const itemsHtml = items
            .map(
                (item) => `
                <details class="faq-item">
                    <summary>${escapeHtml(item.question)}</summary>
                    <p class="faq-answer">${escapeHtml(item.answer)}</p>
                    <div class="faq-source">📜 Источник: ${escapeHtml(item.source || "Регламент университета")}</div>
                </details>
            `
            )
            .join("");

        sections.push(`<h3 class="faq-category-title">${escapeHtml(category.title)}</h3>${itemsHtml}`);
    }

    listEl.innerHTML = sections.length > 0
        ? sections.join("")
        : `<div class="empty-state">По вашему запросу статьи в базе знаний не найдены.</div>`;
}

function renderContactsGrid() {
    const grid = document.getElementById("contactsGrid");
    const q = state.wikiQuery.trim().toLowerCase();

    const filtered = state.contacts.filter((dep) => {
        if (!q) {
            return true;
        }
        return (
            String(dep.name || "").toLowerCase().includes(q) ||
            String(dep.description || "").toLowerCase().includes(q) ||
            String(dep.address || "").toLowerCase().includes(q)
        );
    });

    if (filtered.length === 0) {
        grid.innerHTML = `<div class="empty-state">Подходящие подразделения не найдены.</div>`;
        return;
    }

    grid.innerHTML = filtered
        .map(
            (dep) => `
            <article class="contact-card">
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

function appendChatMessage(role, htmlBody, sources = []) {
    const messagesEl = document.getElementById("chatMessages");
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
    messagesEl.appendChild(msgDiv);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    return msgDiv;
}

async function sendAssistantQuestion(questionText) {
    const question = questionText.trim();
    if (!question) {
        return;
    }

    const inputEl = document.getElementById("chatInput");
    const submitBtn = document.getElementById("chatSubmitBtn");

    appendChatMessage("user", escapeHtml(question));
    inputEl.value = "";
    submitBtn.disabled = true;

    const loadingMsg = appendChatMessage("assistant", "Ищу информацию в базе знаний...");

    try {
        const data = await fetchJson("/api/ask", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ question, top_k: 3 }),
        });
        loadingMsg.remove();
        appendChatMessage("assistant", formatAssistantText(data.answer), data.sources || []);
    } catch (err) {
        loadingMsg.remove();
        appendChatMessage("assistant", `Не удалось получить ответ от сервера: ${escapeHtml(err.message)}`);
    } finally {
        submitBtn.disabled = false;
        inputEl.focus();
    }
}

async function initPortal() {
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
                renderFaqCategoryPills();
                renderFaqList();
                renderContactsGrid();
            }
        });
    });

    // Роль пользователя
    const roleSelect = document.getElementById("roleSelect");
    roleSelect.addEventListener("change", () => {
        state.role = roleSelect.value;
        renderRoleSpotlight();
    });

    // Фильтры расписания
    const daySelect = document.getElementById("daySelect");
    daySelect.value = state.selectedDay;
    daySelect.addEventListener("change", () => {
        state.selectedDay = daySelect.value;
        loadScheduleView();
    });

    const sessionSelect = document.getElementById("sessionSelect");
    sessionSelect.addEventListener("change", () => {
        state.session = Number(sessionSelect.value) || 0;
        loadScheduleView();
    });

    const groupSelect = document.getElementById("groupSelect");
    groupSelect.addEventListener("change", () => {
        state.selectedGroup = groupSelect.value;
        loadScheduleView();
        renderHomeTodaySchedule();
    });

    const groupFilterInput = document.getElementById("groupFilterInput");
    groupFilterInput.addEventListener("input", () => {
        const query = groupFilterInput.value.trim().toLowerCase();
        const filtered = query
            ? state.groups.filter((g) => g.toLowerCase().includes(query))
            : state.groups;
        const previousGroup = state.selectedGroup;
        populateGroupSelect(filtered);
        if (state.selectedGroup && state.selectedGroup !== previousGroup) {
            loadScheduleView();
            renderHomeTodaySchedule();
        }
    });

    // Поиск по FAQ и контактам (обновляет только списки, не пересоздавая input)
    const wikiSearchInput = document.getElementById("wikiSearchInput");
    wikiSearchInput.addEventListener("input", () => {
        state.wikiQuery = wikiSearchInput.value;
        renderFaqList();
        renderContactsGrid();
    });

    // Чат ИИ-консультанта
    appendChatMessage(
        "assistant",
        "Здравствуйте! Я цифровой консультант <strong>ПолиГид</strong>. Задайте вопрос по поступлению, учебному процессу, оплате обучения, стипендиям или общежитиям Московского Политеха."
    );

    document.getElementById("chatForm").addEventListener("submit", (event) => {
        event.preventDefault();
        sendAssistantQuestion(document.getElementById("chatInput").value);
    });

    document.querySelectorAll("[data-question]").forEach((chip) => {
        chip.addEventListener("click", () => {
            sendAssistantQuestion(chip.dataset.question || "");
        });
    });

    renderRoleSpotlight();

    // Параллельная загрузка начальных данных из FastAPI
    const statusBadge = document.getElementById("systemStatusBadge");

    const healthPromise = fetchJson("/api/health")
        .then((health) => {
            const schedLabel = health.schedule_online ? "расписание онлайн" : "кэш расписания";
            statusBadge.textContent = `🟢 API активен · документов: ${health.chunks_loaded} · ${schedLabel}`;
        })
        .catch(() => {
            statusBadge.textContent = "⚠️ Нет связи с API";
        });

    const groupsPromise = fetchJson("/api/groups")
        .then((data) => {
            state.groups = data.groups || [];
            if (state.groups.includes("241-321")) {
                state.selectedGroup = "241-321";
            } else if (state.groups.length > 0) {
                state.selectedGroup = state.groups[0];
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
            renderContactsGrid();
        })
        .catch((err) => {
            document.getElementById("contactsGrid").innerHTML =
                `<div class="empty-state">Не удалось загрузить контакты: ${escapeHtml(err.message)}</div>`;
        });

    await Promise.allSettled([healthPromise, groupsPromise, faqPromise, contactsPromise]);
}

document.addEventListener("DOMContentLoaded", initPortal);
