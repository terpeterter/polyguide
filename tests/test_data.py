import json
from pathlib import Path

import pymupdf
import pytest

from core.document_loader import load_all_documents, load_pdf_file, load_text_file

ROOT = Path(__file__).resolve().parents[1]
DOCUMENTS = sorted((ROOT / "data/documents").glob("*.md"))
CONFIGS = sorted((ROOT / "config").glob("*.json"))


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        assert key not in result, f"Повторяющийся JSON-ключ: {key}"
        result[key] = value
    return result


def nonempty_strings(record, keys):
    for key in keys:
        assert isinstance(record[key], str) and record[key].strip(), key


@pytest.mark.parametrize("path", CONFIGS, ids=lambda p: p.name)
def test_every_config_is_valid_json_object(path):
    assert isinstance(json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique_object), dict)


def test_faq_schema(root):
    categories = json.loads((root / "config/faq.json").read_text(encoding="utf-8"))["categories"]
    assert categories
    ids, questions = set(), set()
    for category in categories:
        nonempty_strings(category, ["id", "title"])
        assert category["id"] not in ids
        ids.add(category["id"])
        assert isinstance(category["items"], list) and category["items"]
        for item in category["items"]:
            nonempty_strings(item, ["question", "answer", "source"])
            question = item["question"].strip().casefold()
            assert question not in questions, f"Дубликат вопроса: {question}"
            questions.add(question)
            # Допускается библиографическая ссылка на распоряжение без URL.
            assert any(prefix in item["source"] for prefix in ("https://", "http://", "Распоряжение №"))


def test_contacts_schema(root):
    departments = json.loads((root / "config/contacts.json").read_text(encoding="utf-8"))["departments"]
    assert departments
    ids = set()
    for department in departments:
        nonempty_strings(department, ["id", "name", "description", "address", "phone", "email", "schedule"])
        assert department["id"] not in ids
        ids.add(department["id"])
        assert "@" in department["email"] or "не опубликован" in department["email"].lower()


@pytest.mark.parametrize("path", DOCUMENTS, ids=lambda p: p.name)
def test_each_document_loads(path):
    chunks = load_text_file(str(path))
    assert chunks
    assert all(c.source == path.name and c.text.strip() and c.page is None for c in chunks)
    assert "Источник:" in path.read_text(encoding="utf-8")


def test_all_documents_are_indexed(root):
    paths = [p for p in (root / "data/documents").iterdir() if p.suffix in {".md", ".txt", ".pdf"} and p.name.lower() != "readme.md" and not p.name.startswith(".")]
    assert paths
    chunks = load_all_documents(str(root / "data/documents"))
    assert {c.source for c in chunks} == {p.name for p in paths}


def test_loader_filters_service_and_bureaucracy_files(tmp_path):
    text = "Содержательный учебный текст для проверки загрузки документов."
    for name in ["guide.md", "note.txt", "README.md", ".hidden.md", "приказ.md", "archive.md", "image.png"]:
        (tmp_path / name).write_text(text, encoding="utf-8")
    (tmp_path / "subfolder").mkdir()
    assert {c.source for c in load_all_documents(str(tmp_path))} == {"guide.md", "note.txt"}
    assert {c.source for c in load_all_documents(str(tmp_path), exclude_bureaucracy=False)} == {"guide.md", "note.txt", "приказ.md", "archive.md"}
    assert load_all_documents(str(tmp_path / "missing")) == []


def test_pdf_pages_and_empty_page(tmp_path):
    path = tmp_path / "example.pdf"
    with pymupdf.open() as doc:
        doc.new_page().insert_text((72, 72), "First page with student information")
        doc.new_page()
        doc.new_page().insert_text((72, 72), "Third page with campus information")
        doc.save(path)
    chunks = load_pdf_file(str(path))
    assert [c.page for c in chunks] == [1, 3]
    assert all(c.source == path.name for c in chunks)
