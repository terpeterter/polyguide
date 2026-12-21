"use strict";

try {
    let theme = localStorage.getItem("polyguide_theme");
    if (theme === "dark") theme = "modern";
    if (["modern", "arzamas", "novosib"].includes(theme)) {
        document.documentElement.dataset.theme = theme;
    }
} catch {
    // Тема по умолчанию остаётся доступной, если localStorage запрещён.
}
