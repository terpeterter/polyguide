"""Модуль загрузки и нарезки документов.Загрузка, очистка и смысловая нарезка документов для базы знаний.

Ответственный разработчик: Разработчик 2 (Загрузка данных)
Задача:
1. Прочитать файлы из папки data/documents/ (PDF, MD, TXT).
2. Разбить длинные тексты на небольшие смысловые части (чанки по 300-500 слов).
3. Вернуть список объектов Chunk.
"""

from pathlib import Path
import re
from typing import List, Optional

import pymupdf  # PyMuPDF

from core import Chunk


# Служебные файлы и папки, не предназначенные для студенческой базы знаний.
IGNORED_FILES = {"readme.md", ".gitkeep", ".gitignore"}
EXCLUDED_KEYWORDS = ("распоряжение", "приказ", "бюрократ", "bureaucracy", "archive")
SUPPORTED_EXTENSIONS = {".pdf", ".md", ".txt"}


def clean_text(text: str) -> str:
    """Нормализует извлечённый текст, сохраняя абзацы и структуру списков."""
    text = text.replace("\x00", "").replace("\u00ad", "")
    # Переносы внутри слов часто появляются при извлечении из PDF.
    text = re.sub(r"(?<=\w)-\s*\n\s*(?=\w)", "", text)
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    lines = [re.sub(r"[\t\f\v ]+", " ", line).strip() for line in text.split("\n")]
    cleaned = "\n".join(lines)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


def _word_count(text: str) -> int:
    return len(re.findall(r"\S+", text))


def _split_oversized_block(block: str, max_words: int) -> List[str]:
    """Делит крупный абзац по предложениям, а длинные предложения — по словам."""
    sentences = re.split(r"(?<=[.!?…])\s+(?=[А-ЯЁA-Z0-9«\"(])", block)
    pieces: List[str] = []
    current: List[str] = []
    current_words = 0

    def flush() -> None:
        nonlocal current, current_words
        if current:
            pieces.append(" ".join(current))
            current, current_words = [], 0

    for sentence in sentences:
        words = sentence.split()
        if len(words) > max_words:
            flush()
            for start in range(0, len(words), max_words):
                pieces.append(" ".join(words[start:start + max_words]))
            continue
        if current and current_words + len(words) > max_words:
            flush()
        current.append(sentence)
        current_words += len(words)
    flush()
    return pieces


def _is_heading(block: str) -> bool:
    return bool(re.match(r"^#{1,6}\s+", block.lstrip()))


def _semantic_chunks(
    text: str,
    source: str,
    page: Optional[int] = None,
    target_words: int = 400,
    max_words: int = 500,
    respect_headings: bool = False,
) -> List[Chunk]:
    """Собирает соседние абзацы в чанки, не разрывая смысловые границы и разделы Markdown."""
    if target_words < 1 or max_words < target_words:
        raise ValueError("Ожидается 1 <= target_words <= max_words")

    blocks = [part.strip() for part in re.split(r"\n\s*\n", clean_text(text)) if part.strip()]
    chunks: List[Chunk] = []
    current: List[str] = []
    current_words = 0

    def flush() -> None:
        nonlocal current, current_words
        if current:
            chunks.append(Chunk(text="\n\n".join(current), source=source, page=page))
            current, current_words = [], 0

    for block in blocks:
        # Не склеиваем разные ##-разделы базы знаний в один чанк;
        # одиночный заголовок документа (# ...) оставляем прикреплённым к первому разделу.
        if respect_headings and _is_heading(block) and current:
            only_doc_title = len(current) == 1 and re.match(r"^#\s+", current[0].lstrip())
            if not only_doc_title:
                flush()

        parts = [block] if _word_count(block) <= max_words else _split_oversized_block(block, max_words)
        for part in parts:
            count = _word_count(part)
            if current and current_words + count > max_words:
                flush()
            current.append(part)
            current_words += count
            if current_words >= target_words:
                flush()
    flush()
    return chunks


def load_text_file(file_path: str, target_words: int = 400, max_words: int = 500) -> List[Chunk]:
    """Читает .txt/.md и возвращает смысловые фрагменты с именем источника."""
    path = Path(file_path)
    text = path.read_text(encoding="utf-8-sig", errors="replace")
    is_markdown = path.suffix.lower() == ".md"
    return _semantic_chunks(
        text,
        path.name,
        target_words=target_words,
        max_words=max_words,
        respect_headings=is_markdown,
    )


def load_pdf_file(file_path: str, target_words: int = 400, max_words: int = 500) -> List[Chunk]:
    """Извлекает PDF постранично и сохраняет номер страницы у каждого чанка."""
    path = Path(file_path)
    chunks: List[Chunk] = []
    with pymupdf.open(path) as document:
        for page_number, page in enumerate(document, start=1):
            chunks.extend(
                _semantic_chunks(
                    page.get_text("text"), path.name, page=page_number,
                    target_words=target_words, max_words=max_words,
                )
            )
    return chunks


def _is_excluded(path: Path, exclude_bureaucracy: bool) -> bool:
    if path.name.startswith(".") or path.name.lower() in IGNORED_FILES:
        return True
    if exclude_bureaucracy:
        searchable_name = "/".join(path.parts).lower()
        return any(keyword in searchable_name for keyword in EXCLUDED_KEYWORDS)
    return False


def load_all_documents(
    folder_path: str = "data/documents",
    exclude_bureaucracy: bool = True,
    target_words: int = 400,
    max_words: int = 500,
) -> List[Chunk]:
    """Рекурсивно загружает PDF/MD/TXT из папки и нарезает их на чанки."""
    folder = Path(folder_path)
    if not folder.is_dir():
        return []

    all_chunks: List[Chunk] = []
    for path in sorted(folder.rglob("*")):
        if not path.is_file() or path.suffix.lower() not in SUPPORTED_EXTENSIONS:
            continue
        if _is_excluded(path.relative_to(folder), exclude_bureaucracy):
            continue
        if path.suffix.lower() == ".pdf":
            all_chunks.extend(load_pdf_file(str(path), target_words, max_words))
        else:
            all_chunks.extend(load_text_file(str(path), target_words, max_words))
    return all_chunks


if __name__ == "__main__":
    chunks = load_all_documents()
    print(f"Загружено фрагментов: {len(chunks)}")
    if chunks:
        print(f"Пример первого фрагмента из [{chunks[0].source}]:")
        print(chunks[0].text[:200] + "...")
