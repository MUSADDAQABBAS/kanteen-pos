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
