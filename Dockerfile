FROM python:3.12-slim

# Отключаем буферизацию вывода (логи сразу в stdout) и запись .pyc-файлов
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

# Запускаем приложение от обычного пользователя (безопасная практика)
RUN useradd -m -u 1000 user

WORKDIR /home/user/app

# Сначала ставим зависимости — слой кэшируется, пока не изменится requirements.txt
COPY --chown=user:user requirements.txt .
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r requirements.txt

# Копируем остальные файлы проекта с правами для user
COPY --chown=user:user . .

USER user

# По умолчанию слушаем 8000, а на Render автоматически подхватится переменная $PORT
EXPOSE 8000

CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000}"]
