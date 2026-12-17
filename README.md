# CampusMart POS

Point of sale and back office for the CampusMart outlets: fast scan-to-receipt selling that keeps
working when the internet drops, weighted-average stock costing, customer credit, shift cash-up,
profit and loss, and a live owner dashboard.

| Part | Stack |
|---|---|
| API | Python 3.13, Django 5.2 LTS, Django REST Framework, Channels, Celery, PostgreSQL 17, Redis 7 |
| Web app | React 19, TypeScript (strict), Vite, Tailwind CSS, shadcn/ui-style components, TanStack Query/Table, Recharts, Dexie |
| Running | Docker Compose (development and production), Caddy with automatic HTTPS |

## Run it in development

Requirements: Docker Desktop (or Docker Engine with Compose v2).

```bash
cp .env.example .env            # then set DJANGO_SECRET_KEY and POSTGRES_PASSWORD
docker compose up -d            # database, redis, API, worker, scheduler and web app
docker compose exec backend python manage.py create_owner      # asks for a password
docker compose exec backend python manage.py seed_demo         # optional: demo outlets, products, 60 days of sales
```

Open http://localhost:5173 and sign in with the owner account you just created.

If ports 5432 or 6379 are already used on your machine, set `DB_HOST_PORT` / `REDIS_HOST_PORT` in `.env`.

### Working on the code without Docker for Python/Node

Postgres and Redis still run in Docker (`docker compose up -d db redis`).

```bash
# API
cd backend
python -m venv .venv && .venv/Scripts/activate      # Windows; use .venv/bin/activate on Linux/macOS
pip install -r requirements-dev.txt
python manage.py migrate
python manage.py runserver                          # http://127.0.0.1:8000, API docs at /api/docs/

# Web app
cd frontend
npm install
npm run dev                                          # http://localhost:5173 (proxies /api to :8000)
```

## Checks

```bash
cd backend  && pytest && ruff check . && mypy .
cd frontend && npm run typecheck && npm run lint && npm test
cd frontend && npm run e2e                           # Playwright browser tests (see frontend/e2e)
```

## Repository layout

```
backend/     Django project (apps: core, catalogue, inventory, purchasing, sales, customers, expenses, reports)
frontend/    React app (src/pos = sale screen, src/pages = back office, src/offline = IndexedDB + sync)
deploy/      Caddyfile and production compose helpers
scripts/     backup and restore scripts
PLAN.md      architecture and data model      DECISIONS.md   choices made where the brief was silent
```
