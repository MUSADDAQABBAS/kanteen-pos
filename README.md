# CampusMart POS

Point of sale and back office for CampusMart's college outlets: scan-to-receipt selling that keeps working
when the internet drops, weighted-average stock costing, customer credit, shift cash-up, profit and loss
with exports, and a live owner dashboard.

| Part | Stack |
|---|---|
| API | Python 3.13, Django 5.2 LTS, Django REST Framework, Channels, Celery, PostgreSQL 17, Redis 7 |
| Web app | React 19, TypeScript (strict), Vite, Tailwind CSS, shadcn/ui-style components on Radix, TanStack Query and Table, Recharts, Dexie, Workbox service worker |
| Running | Docker Compose (development and production), Caddy with automatic HTTPS |

Documents: [PLAN.md](PLAN.md) (architecture and data model), [DECISIONS.md](DECISIONS.md) (choices made
where the brief was silent), [DEPLOYMENT.md](DEPLOYMENT.md) (production server), [USER_GUIDE.md](USER_GUIDE.md)
(cashiers and owner).

## Run it in development

Requirements: Docker Desktop (or Docker Engine with Compose v2).

```bash
cp .env.example .env        # set DJANGO_SECRET_KEY and POSTGRES_PASSWORD (any values for development)
docker compose up -d        # database, Redis, API, worker, scheduler, web app (first start ~3 minutes)
docker compose exec backend python manage.py create_owner    # asks for a password
docker compose exec backend python manage.py seed_demo       # optional demo data (see below)
```

Open **http://localhost:5173** and sign in as the owner. The sale screen is at `/pos`.

`seed_demo` loads 3 outlets, about 50 products and 60 days of trading. It creates managers `manager1-3` and
cashiers `cashier1-3` with the password `Demo-pass-2026`; an existing owner keeps their own password.
It refuses to run in production or on a database that already has products (use `--flush` in development
to replace everything).

If ports 5432, 6379, 8000 or 5173 are taken on your machine, set `DB_HOST_PORT`, `REDIS_HOST_PORT` or
`FRONTEND_PORT` in `.env`.

### Working on the code outside Docker

Keep Postgres and Redis in Docker (`docker compose up -d db redis`) and point `.env` at them
(`DATABASE_URL=postgres://campusmart:<password>@localhost:5432/campusmart`, `REDIS_URL=redis://localhost:6379/0`).

```bash
cd backend
python -m venv .venv && . .venv/bin/activate         # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
python manage.py migrate && python manage.py runserver   # http://127.0.0.1:8000, API docs at /api/docs/

cd frontend
npm install && npm run dev                           # http://localhost:5173, proxies /api and /ws to :8000
```

## Tests and checks

```bash
cd backend
pytest                      # unit, API, concurrency and property tests (PostgreSQL, never SQLite)
ruff check . && mypy .      # lint and types

cd frontend
npm run typecheck && npm run lint && npm test        # TypeScript strict, ESLint, Vitest
npm run e2e                 # Playwright: builds the app, serves it with the service worker on :4173
```

The browser tests need the API on :8000 (`docker compose up -d backend`). They reset their own test outlet
(`E2E`, counter `E1`) with `manage.py e2e_setup`. Install the browser once with `npx playwright install chromium`.

The brief's ten required tests are covered by:

| # | Test |
|---|---|
| 1–4 | `backend/reports/tests/test_required_money.py::test_required_1_to_4_money_story` (plus `inventory/tests`, `sales/tests`) |
| 5 | `backend/sales/tests/test_concurrency.py::test_required_5_two_terminals_same_product` |
| 6 | `backend/sales/tests/test_sales.py::test_required_6_same_sale_three_times` and the concurrent variant |
| 7 | `backend/sales/tests/test_sales.py::test_required_7_failure_mid_sale_leaves_nothing` |
| 8 | `backend/sales/tests/test_sales.py::test_required_8_cashier_cannot_see_cost_or_other_outlets` and others |
| 9 | `backend/sales/tests/test_totals.py` (property test) and `test_required_9_split_payments_must_add_up` |
| 10 | `backend/reports/tests/test_required_money.py::test_required_10_stock_equals_movements_after_random_operations` |

## Useful commands

| Command | What it does |
|---|---|
| `python manage.py create_owner` | First owner account (asks for the password) |
| `python manage.py verify_stock` | Checks every stock level equals the sum of its movements |
| `python manage.py backup_now` | Database backup now (also runs nightly) |
| `sh scripts/test_restore.sh` | Restores the latest backup into a scratch database and verifies it |
| `python manage.py seed_demo [--flush]` | Demo data (development only) |

## Repository layout

```
backend/
  campusmart/   settings, URLs, ASGI (HTTP + websocket), Celery
  core/         outlets, terminals, users and roles, settings, access rules, audit log, alerts, backups
  catalogue/    products, barcodes, prices, CSV import/export
  inventory/    stock engine (weighted average, append-only movements), counts, transfers, alerts
  purchasing/   suppliers, purchases, payments, returns
  sales/        shifts, sales, payments, voids, refunds, held carts, offline sync and review
  customers/    credit accounts and ledger
  expenses/     expense categories and expenses
  reports/      profit and loss, all reports, exports, dashboard
  scripts/      restore.sh, test_restore.sh
frontend/
  src/pos/      sale screen (scanner, cart, payment, receipts, shifts)
  src/offline/  IndexedDB storage and the sync engine
  src/pages/    back office screens
  e2e/          Playwright tests
deploy/Caddyfile
docker-compose.yml        development
docker-compose.prod.yml   production
```
