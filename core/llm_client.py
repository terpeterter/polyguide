"""Модуль взаимодействия с языковой моделью (LLM).

Ответственный разработчик: Разработчик 4 (Интеграция с LLM и промпты)
Задача:
1. Сформировать системный промпт с правилами (строго по контексту, указывать источник).
2. Отправить контекст и вопрос студента в API нейросети (GigaChat / YandexGPT / OpenAI).
3. Вернуть сформулированный ответ.
"""


import os
from typing import List
from dotenv import load_dotenv
from core import Chunk
from pathlib import Path
from gigachat import GigaChat
from gigachat.models import Chat, Messages, MessagesRole

BASE_DIR = Path(__file__).resolve().parent
load_dotenv()


class LLMClient():
    def __init__(self):
        """ ---------- Подключение к GigaChat ---------- """
        self.config = \
        {
            "credentials": os.getenv("LLM_AUTHORIZATION_KEY"), # Ключ авторизации
            "model": os.getenv("LLM_MODEL"), # Модель нейросети
            "ca_bundle_file": os.getenv("RUSSIAN_TRUSTED_ROOT_CERTIFICATE_CA"), # Сертификат НУЦ Минцифры для работы GigaChat
            "system_prompt": os.getenv("SYSTEM_PROMPT"), # Систмный промпт - отвечает за характер чат-бота
        }


    def message_formation(self, context_text, query):
        # Формирование сообщения: системный промпт + контекст + вопрос
        messages = [
            Messages(role=MessagesRole.SYSTEM, content=self.config["system_prompt"]),
            Messages(
                role=MessagesRole.USER,
                content=(
                    f"Контекст из документов:\n\n{context_text}\n\n"
                    f"Вопрос студента: {query}"
                ),
            ),
        ]

        return messages


    def generate_answer(self, query: str, context_chunks: List[Chunk]) -> str:
        """Генерация ответа по найденному контексту."""

        if not context_chunks:
            return (
                "К сожалению, в базе знаний нет информации по вашему вопросу.\n\n"
                "📌 Рекомендуем обратиться в **Студенческий офис** Московского Политеха."
            )

        # Собираем контекст из найденных фрагментов
        context_text = "\n\n---\n\n".join(
            [f"[Источник: {c.source}" + (f", стр. {c.page}]" if c.page else "]") + f"\n{c.text}"
             for c in context_chunks]
        )

        messages = self.message_formation(context_text, query)

        # Отправляем запрос и возвращаем строку с ответом
        with GigaChat(**self.config) as client:
            response = client.chat(Chat(messages=messages))
            
            return response.choices[0].message.content
