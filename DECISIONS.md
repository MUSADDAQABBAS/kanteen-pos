# Decisions

Choices made where the brief was silent or ambiguous. Newest at the bottom of each section.

## Platform
- **Django 5.2 LTS** (not 6.1): the brief asks for the current LTS. PostgreSQL 17, Redis 7.
- **Roles are a fixed enum** (owner, manager, cashier). Limits that the brief calls "set limits" are settings.
- **Prices are tax-inclusive.** The shelf price is what the student pays; tax is extracted from it
  (`tax = price × r / (100 + r)`). With the default 0 % rate the two approaches are identical.
- **Money is rounded to 2 decimals (paisa)**; average cost is kept to 4 decimals so it does not drift.
- **Receipt number** = `TERMINALCODE-` + 6-digit per-terminal sequence. The server returns the highest
  sequence it has seen when a terminal starts up, and the terminal uses `max(local, server) + 1`, so
  clearing browser storage cannot reuse a number.

## Stock
- **Ingredient count differences are "usage"**, not shortages (see PLAN §4.2).
- **Transfers are single-step**: stock leaves the source and arrives at the destination in one
  transaction, at the source's average cost.
- **Supplier returns** leave stock at the current average cost; the credit amount defaults to that value
  and can be edited.
- **Prepared items** use their estimated cost as cost of goods sold, both when stock is tracked
  (production enters stock at the estimate) and when it is not. Prepared items cannot be purchased.
- **Ingredients** have no selling price and always track stock. They leave stock as `usage`
  (manual entry or count difference), which is excluded from waste/shortage in profit and loss.
- **Received purchases are final.** Mistakes are corrected with a supplier return, so the stock
  ledger and supplier balance never change behind the user's back.
- **Last purchase cost** is stored on the product for reference (margins, CSV); stock valuation
  always uses the outlet's weighted average cost.
- **Managers who may not see cost can still enter purchases** (they are typing the supplier's
  invoice), but cost, average cost, stock value and profit are hidden everywhere else.
- **CSV import is all-or-nothing:** the preview lists every row's errors and the import is refused
  until the file is clean. Rows match existing products by SKU, then by barcode.
- **CSV exports escape cells starting with = + - @** to prevent spreadsheet formula injection.

## Selling
- **Scanner detection** uses the average gap between keys (default 35 ms) and treats a pause longer
  than 4 × the threshold as a new burst. If a text box had focus, its value is restored to what it
  was before the scan. Fields marked `data-scan="native"` (search boxes, barcode fields) keep the scan.
- **A sale belongs to the shift's cashier.** Only the user who opened the shift on a terminal can sell
  on it; one open shift per terminal and per user (database constraints).
- **Cost snapshot fallback:** if an outlet has never received an item (average cost 0), the sale uses
  the product's last purchase cost so profit is not overstated.
- **Prices:** the server records the price the customer was charged. Any difference from the current
  price (stale catalogue, offline) is accepted and flagged with a notification, online or offline.
- **Discount limits** are a % of the sale before discounts. Above the seller's limit a manager approves
  with their PIN at payment (needs the connection). An offline sale above the limit is kept and flagged,
  because the money has already changed hands.
- **Credit sales and approved discounts are server-first:** the terminal sends them and waits for the
  server to accept before showing success. Ordinary cash/card/wallet/bank sales are saved locally first.
- **Refunds** are paid from the refunder's open shift at the same outlet (cash reduces expected cash),
  or back to the customer's account for credit sales. Partial refunds round down; the last unit gets the
  exact remainder so refunds of a line always add up to what was paid.
- **Prepared items that do not track stock** cannot be "returned to stock"; their cost stays in cost of
  goods sold when refunded (the food is gone).
- **Voids** reverse stock at the original unit cost and are only possible in the shift that is still open.
- **Managers can close an abandoned shift from the back office**; any sales still stored on that counter
  will arrive later and go to the review list.
- **Keyboard map** (F5/F11/F12 untouched): F2 pay, F3 search, F4 hold, F6 held carts, F7 discount,
  F8 customer, F9 clear, Del remove line, +/- quantity, arrows select line. In payment: F2 cash, F3 card,
  F4 wallet, F6 exact, F7–F9 quick cash amounts, Enter complete.
- **Toasts appear at the top centre** so they never cover the Pay button.

## Offline
- **Who is signed in is cached on the terminal** (IndexedDB) so the sale screen starts offline. It is not
  a credential: every upload still needs the session cookie, and the server checks the user owns the shift.
- **Stored sales are sent only by the cashier who made them.** If another user signs in, those sales wait
  (and the status bar says so) instead of being refused.
- **Refused offline sales go to "Sales to review".** A manager can retry (also into a shift already closed
  from the back office) or dismiss with a note on how the money was handled. They are never deleted.
- **Rate limits count failures only** (10 per username and 30 per IP per 15 minutes for sign-in, 5 wrong PINs
  per manager per 5 minutes), so normal sign-ins on a shared counter PC never lock it.
- **Browser tests** run against the production build with the service worker, using a separate test outlet
  (E2E / counter E1) reset by `manage.py e2e_setup`, which refuses to run in production.

## Money and reports
- **Report days are calendar days in Asia/Karachi.** Sales count on the day sold, refunds on the day refunded,
  stock losses on the day recorded, expenses on their expense date.
- **Net sales** = sales before discounts − discounts − refunds − sales tax. **Gross profit** = net sales − cost
  of goods sold (sale cost snapshots minus refunded cost). **Net profit** = gross profit − waste − stock
  shortages/adjustments (positive counts reduce the loss) − expenses. Comparison is the same number of days
  immediately before.
- **Expenses are voided, never deleted**; a receipt can be a photo or PDF (type checked from the file bytes).
- **Customer payments** reduce the balance and are recorded in the credit ledger only; they are not sales.
- **Exports**: CSV (UTF-8 with BOM for Excel) and real .xlsx files with number formats; text cells that look
  like formulas are escaped.
- **seed_demo** writes history in bulk for speed but builds every stock movement exactly like the stock engine;
  it finishes by running the stock check. It refuses to run in production and, unless `--flush` is given,
  on a database that already has products or sales.

## Oversight
- **Dashboard** shows one calendar day (today by default) for the outlets the user can see; it refreshes on
  every sale, void or refund through the websocket and also polls every minute as a fallback.
- **Chart colours** were checked with the palette validator: series green #1f7a55 (light) / #3fae7c (dark);
  the comparison series is a context grey, and the hourly chart has a table view because that grey is below
  3:1 contrast in light mode.
- **Stock counts are blind:** the system quantity is captured when the count is posted, not shown while
  counting. Partial counts are allowed (only counted items change). Ingredient differences post as usage.
- **Alerts** (Celery beat): low stock every 30 minutes (opened once per item and outlet, resolved when restocked),
  expiry each morning from purchase expiry dates while the outlet still holds the item, plus cash differences,
  negative stock, price differences and sales to review raised as they happen.

## Release
- **Suppliers are business-wide, figures are not:** a manager sees supplier balances, ledgers and payments for
  their own outlets only; the owner sees everything, including the opening balance. A manager's supplier payment
  always belongs to an outlet. **Customers are shared** across outlets on purpose (a student can buy anywhere).
- **Backups** are `pg_dump` custom-format files, checked with `pg_restore --list` right after writing, copied
  off-server with rclone when `BACKUP_REMOTE` is set, and pruned after `BACKUP_KEEP_DAYS`. `test_restore.sh`
  restores into a scratch database, compares row counts and runs the stock check.
- **HTTPS** is terminated by Caddy; Django also redirects to HTTPS in production (health check exempt) and sends
  HSTS for one year. HSTS preload is left to the domain owner. drf-spectacular schema-inference warnings are
  silenced because they only affect the API docs page.
- **Let's Encrypt contact email is optional** (`ACME_EMAIL`); Caddy works without it.

- **Staff can request an account from the sign-in page; the owner approves it.** A request is stored separately
  from users (password hashed at once), grants no access, and the person cannot choose their role or outlets.
  Requests are CSRF-protected and limited to 5 per IP per hour. Only the owner sees requests and their alerts.
