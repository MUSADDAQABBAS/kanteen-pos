# CampusMart POS — Plan

## 1. Architecture

```
                         ┌──────────────── Caddy (HTTPS, one domain) ────────────────┐
 Browser (terminal) ───► │  /            → static SPA (React build)                  │
  React SPA + SW         │  /api/*       → Django (ASGI, daphne)  REST + sessions    │
  Dexie (IndexedDB)      │  /ws/*        → Django Channels (websocket)               │
                         │  /media/*     → uploaded files (auth-checked via Django)   │
                         └──────────────────────────┬─────────────────────────────────┘
                                                    │
                        PostgreSQL 17 ◄── Django ──► Redis 7 ◄── Celery worker + beat
                                                                 (alerts, backups)
```

* **Backend** `backend/` — Django 5.2 LTS, DRF, Channels, Celery, drf-spectacular, pytest.
  Apps: `core` (settings, outlets, terminals, users, permissions, audit, notifications),
  `catalogue`, `inventory`, `purchasing`, `sales`, `customers`, `expenses`, `reports`.
  Business rules live in `services.py` per app; views/serializers only validate and call services.
* **Frontend** `frontend/` — React 19 + TS strict + Vite, Tailwind 4 + shadcn/ui (Radix),
  TanStack Query/Table, Recharts, Dexie, service worker (vite-plugin-pwa / Workbox).
  Money and quantity arithmetic uses `decimal.js`, never JS floats.
* **Auth** — Django session cookie (HttpOnly, Secure in prod, SameSite=Lax) + CSRF header.
  Nothing secret in localStorage. Terminal binding (which counter this browser is) is stored
  in IndexedDB; it is not a credential — the server re-checks the user's outlet access on every call.
* **Offline** — service worker caches the app shell and font; Dexie caches catalogue, prices,
  customer-less settings and an *outbox* of sales. Sales get a UUID and a receipt number
  `TERMINALCODE-000123` on the terminal, are written to IndexedDB *before* success is shown,
  then synced in order with exponential back-off. The server endpoint is idempotent on the UUID.
* **Live updates** — after a sale commits, `transaction.on_commit` pushes an event to the
  outlet's channel group; the dashboard invalidates its queries.

## 2. Data model (main tables)

Money `NUMERIC(14,2)`, quantities `NUMERIC(14,3)`, unit costs `NUMERIC(14,4)`. Times UTC (`timestamptz`).

| Area | Tables |
|---|---|
| Organisation | `BusinessSettings` (singleton), `Outlet`, `Terminal` (unique short `code`), `User` (role: owner/manager/cashier, hashed PIN, M2M outlets) |
| Catalogue | `Category`, `Unit`, `Product` (type packaged/prepared/ingredient, sale price, estimated/last cost, reorder level, track_stock), `ProductBarcode` (text, unique), `OutletPrice`, `PriceHistory` |
| Stock | `StockLevel` (product+outlet unique, qty, avg_cost, needs_count), `StockMovement` (append-only, DB trigger blocks UPDATE/DELETE), `StockCount`+lines, `Transfer`+lines, `Production` (daily quantity prepared) |
| Buying | `Supplier`, `Purchase`, `PurchaseItem` (incl. expiry date), `SupplierPayment`, `SupplierReturn`+items |
| Selling | `Shift`, `CashMovement`, `Sale` (UUID PK from terminal), `SaleItem` (name, price, discount, tax, **unit cost snapshot**), `Payment`, `Refund`, `RefundItem`, `HeldCart`, `SyncIssue` (review list) |
| Credit | `Customer`, `CreditEntry` (ledger, signed) |
| Money | `ExpenseCategory`, `Expense` (receipt photo) |
| Control | `AuditLog` (old/new JSON), `Notification` |

Key constraints: `CHECK` on non-negative prices/amounts, unique `(terminal, sequence)` on sales,
unique `(product, outlet)` on stock levels and outlet prices, `PROTECT` foreign keys on anything with history.

## 3. Core algorithms

* **Weighted average** on purchase: `(oq·oa + pq·pc)/(oq+pq)`, or `pc` when `oq ≤ 0`.
* **Sale completion** (one transaction): idempotency check on UUID → ensure stock rows exist →
  `SELECT … FOR UPDATE` ordered by product id → recompute totals → insert sale/items/payments with
  cost snapshot → stock movements → `on_commit` broadcast.
* **Discount split**: allocate cart discount by line value in paisa using largest-remainder, so the
  parts sum exactly. Same algorithm in Python and TypeScript, tested against shared cases.
* **Tax**: prices are tax-inclusive (see DECISIONS); tax per line = `line × r/(100+r)`, rounded.
* **Stock invariant**: `manage.py verify_stock` checks `StockLevel.qty == Σ movements` per row.

## 4. Contradictions / gaps found in the brief

1. *1 counter per outlet* vs. test 5 *two terminals selling at once*: the model supports any number of
   terminals per outlet; seed creates one per outlet; the concurrency test uses two.
2. *Net profit = GP − waste and shortages − expenses* vs. *ingredients are counted but their purchase is
   not an expense*: ingredient count shortfalls are **consumption**, already paid for through the estimated
   cost of prepared items. They are booked as `usage`, excluded from P&L shortages, and shown in the
   ingredient-variance report. Otherwise the cost would be counted twice.
3. *Offline sales accepted at an older price* vs. *server recalculates all totals*: the server recalculates from
   the price the customer was actually charged, checks it against current/recent prices and flags any
   difference for the manager; it never silently rewrites what was paid.
4. *Void needs manager approval* + *offline mode*: voids, refunds, credit and over-limit discounts need
   the server (PIN check), so they are online-only; the sale screen explains this when offline.
5. *Shift can't close until synced*: the server cannot know about sales it has never seen, so the client
   sends its last receipt sequence and the server refuses to close if any sequence number is missing.
6. *Roles table* vs. fixed role matrix: roles are a fixed enum (owner/manager/cashier) with configurable
   discount limits and a "managers see cost" switch; a free-form roles table would make the matrix unenforceable.
7. *Expiry alerts* without batch tracking: expiry dates are recorded on purchase lines; an alert is raised
   when a line expires within N days and the outlet still holds stock of that product.

## 5. Phases

1. Foundation — repo, Docker, DB, login, roles, outlets, terminals, design tokens, layout
2. Catalogue & stock — products, barcodes, CSV import, suppliers, purchases, movements
3. Selling — shifts, sale screen, scanner, payments, receipts, holds, voids, refunds
4. Offline — local catalogue, offline sales, sync, review list
5. Money — expenses, waste, credit, P&L, all reports & exports
6. Oversight — live dashboard, alerts, audit log, counts, transfers
7. Release — security review, performance, backups+restore test, deployment, docs

Each phase ends with: tests green, app started, screens checked in a browser (Playwright screenshots), commit.
