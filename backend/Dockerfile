# syntax=docker/dockerfile:1
FROM python:3.13.11-slim-trixie AS base
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1
# postgresql-client: pg_dump/pg_restore for backups (must be >= server version 17)
# rclone: optional off-server copy of backups
RUN apt-get update \
 && apt-get install -y --no-install-recommends postgresql-client-17 rclone curl \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS dev
COPY requirements.txt requirements-dev.txt ./
RUN pip install -r requirements-dev.txt
CMD ["python", "manage.py", "runserver", "0.0.0.0:8000"]

FROM base AS prod
COPY requirements.txt ./
RUN pip install -r requirements.txt
RUN useradd --create-home --uid 10001 app && mkdir -p /app/media /backups && chown -R app /app /backups
COPY --chown=app . .
USER app
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD curl -fsS http://127.0.0.1:8000/api/health/ || exit 1
CMD ["daphne", "-b", "0.0.0.0", "-p", "8000", "--proxy-headers", "campusmart.asgi:application"]
