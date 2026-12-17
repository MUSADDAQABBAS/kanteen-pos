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
