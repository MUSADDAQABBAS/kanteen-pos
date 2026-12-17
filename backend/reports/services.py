"""Reports. Every report returns a Table (columns, rows, totals) so one renderer serves JSON, CSV and Excel.

Report days are calendar days in the business time zone; times are stored in UTC.
Sales count on the day they were sold, refunds on the day they were made, stock losses on the day they
were recorded and expenses on their expense date.
"""

from __future__ import annotations

import datetime as dt
from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from django.conf import settings
from django.db.models import Count, Max, Q, QuerySet, Sum
from django.db.models.functions import TruncDate

from catalogue.models import ProductType
from core.access import can_see_cost, outlet_ids
from core.exceptions import BusinessError
from core.models import Outlet, User
from expenses.models import Expense
from inventory.models import LOSS_KINDS, MovementKind, StockLevel, StockMovement
from sales.models import Payment, PaymentMethod, Refund, RefundItem, Sale, SaleItem, Shift

ZERO = Decimal("0")
TZ = ZoneInfo(settings.TIME_ZONE)
MAX_DAYS = 400


@dataclass(frozen=True)
class Filters:
    date_from: dt.date
    date_to: dt.date
    outlets: list[int] | None  # None = every outlet

    @property
    def start(self) -> dt.datetime:
        return dt.datetime.combine(self.date_from, dt.time.min, TZ)

    @property
    def end(self) -> dt.datetime:
        return dt.datetime.combine(self.date_to + dt.timedelta(days=1), dt.time.min, TZ)

    @property
    def days(self) -> int:
        return (self.date_to - self.date_from).days + 1

    def previous(self) -> Filters:
        span = dt.timedelta(days=self.days)
        return Filters(self.date_from - span, self.date_to - span, self.outlets)

    def where(self, field_name: str, outlet_field: str = "outlet") -> Q:
        q = Q(**{f"{field_name}__gte": self.start, f"{field_name}__lt": self.end})
        if self.outlets is not None:
            q &= Q(**{f"{outlet_field}__in": self.outlets})
        return q


def build_filters(user: User, params: dict[str, Any]) -> Filters:
    today = dt.datetime.now(TZ).date()
    try:
        date_from = dt.date.fromisoformat(params.get("date_from") or today.isoformat())
        date_to = dt.date.fromisoformat(params.get("date_to") or date_from.isoformat())
    except ValueError as exc:
        raise BusinessError("Dates must look like 2026-12-17.") from exc
    if date_to < date_from:
        raise BusinessError("The end date is before the start date.")
    if (date_to - date_from).days > MAX_DAYS:
        raise BusinessError(f"Choose at most {MAX_DAYS} days.")
    allowed = outlet_ids(user)
    raw = params.get("outlet")
    if raw:
        try:
            oid = int(raw)
        except ValueError as exc:
            raise BusinessError("Unknown outlet.") from exc
        if allowed is not None and oid not in allowed:
            raise BusinessError("Unknown outlet.", code="not_found")
        outlets: list[int] | None = [oid]
    else:
        outlets = allowed
    return Filters(date_from, date_to, outlets)


@dataclass
class Column:
    key: str
    label: str
    kind: str = "text"  # text | money | qty | int | pct | date | datetime
    cost: bool = False  # hidden from users who may not see cost


@dataclass
class Table:
    title: str
    columns: list[Column]
    rows: list[dict[str, Any]]
    totals: dict[str, Any] = field(default_factory=dict)
    notes: list[str] = field(default_factory=list)
    extra: dict[str, Any] = field(default_factory=dict)

    def for_user(self, user: User) -> Table:
        if can_see_cost(user):
            return self
        hidden = {c.key for c in self.columns if c.cost}
        return Table(
            self.title,
            [c for c in self.columns if not c.cost],
            [{k: v for k, v in r.items() if k not in hidden} for r in self.rows],
            {k: v for k, v in self.totals.items() if k not in hidden},
            self.notes,
        )


def _d(x: Any) -> Decimal:
    return x if isinstance(x, Decimal) else Decimal(x or 0)


def _pct(part: Decimal, whole: Decimal) -> Decimal | None:
    return None if not whole else (part * 100 / whole).quantize(Decimal("0.1"))


def _sum_cols(rows: list[dict[str, Any]], keys: list[str]) -> dict[str, Any]:
    return {k: sum((_d(r.get(k)) for r in rows), ZERO) for k in keys}


# --- Profit and loss --------------------------------------------------------------------------


def pnl_figures(f: Filters) -> dict[str, Decimal]:
    sales = Sale.objects.filter(f.where("sold_at"), status=Sale.Status.COMPLETED).aggregate(
        gross=Sum("subtotal"),
        discounts=Sum("discount_total"),
        tax=Sum("tax_total"),
        cost=Sum("cost_total"),
        count=Count("id"),
    )
    refunds = Refund.objects.filter(f.where("created_at")).aggregate(
        total=Sum("total"), tax=Sum("tax_total"), cost=Sum("cost_total")
    )
    losses = StockMovement.objects.filter(f.where("created_at"), kind__in=LOSS_KINDS).aggregate(v=Sum("value"))
    waste = StockMovement.objects.filter(f.where("created_at"), kind=MovementKind.WASTE).aggregate(v=Sum("value"))
    exp_q = Q(expense_date__gte=f.date_from, expense_date__lte=f.date_to, is_void=False)
    if f.outlets is not None:
        exp_q &= Q(outlet__in=f.outlets)
    expenses = Expense.objects.filter(exp_q).aggregate(t=Sum("amount"))["t"] or ZERO
    gross = _d(sales["gross"])
    discounts = _d(sales["discounts"])
    refund_total = _d(refunds["total"])
    tax = _d(sales["tax"]) - _d(refunds["tax"])
    net_sales = gross - discounts - refund_total - tax
    cogs = _d(sales["cost"]) - _d(refunds["cost"])
    gross_profit = net_sales - cogs
    loss_total = -_d(losses["v"])  # movement values are negative for losses
    waste_total = -_d(waste["v"])
    net_profit = gross_profit - loss_total - expenses
    return {
        "sales_count": Decimal(sales["count"] or 0),
        "gross_sales": gross,
        "discounts": discounts,
        "refunds": refund_total,
        "tax": tax,
        "net_sales": net_sales,
        "cogs": cogs,
        "gross_profit": gross_profit,
        "waste": waste_total,
        "shortages": loss_total - waste_total,
        "losses": loss_total,
        "expenses": expenses,
        "net_profit": net_profit,
    }


PNL_LINES: list[tuple[str, str, str]] = [
    ("gross_sales", "Sales (before discounts)", "line"),
    ("discounts", "Less discounts", "line"),
    ("refunds", "Less refunds", "line"),
    ("tax", "Less sales tax", "line"),
    ("net_sales", "Net sales", "total"),
    ("cogs", "Cost of goods sold", "line"),
    ("gross_profit", "Gross profit", "total"),
    ("waste", "Waste", "line"),
    ("shortages", "Stock shortages and adjustments", "line"),
    ("expenses", "Expenses", "line"),
    ("net_profit", "Net profit", "grand"),
]


def profit_and_loss(f: Filters) -> Table:
    cur = pnl_figures(f)
    prev_f = f.previous()
    prev = pnl_figures(prev_f)
    rows = []
    for key, label, kind in PNL_LINES:
        change = None if not prev[key] else ((cur[key] - prev[key]) * 100 / abs(prev[key])).quantize(Decimal("0.1"))
        rows.append(
            {"line": label, "key": key, "style": kind, "amount": cur[key], "previous": prev[key], "change_pct": change}
        )
    margin = _pct(cur["gross_profit"], cur["net_sales"])
    return Table(
        "Profit and loss",
        [
            Column("line", "Line"),
            Column("amount", "This period", "money", cost=False),
            Column("previous", f"{prev_f.date_from:%d %b} – {prev_f.date_to:%d %b %Y}", "money"),
            Column("change_pct", "Change", "pct"),
        ],
        rows,
        notes=[
            f"{int(cur['sales_count'])} sales. Gross margin {margin if margin is not None else '—'}%.",
            "Prices include tax; net sales exclude it. Prepared items are costed at their estimated cost.",
            "Ingredient usage is not a loss here: it is inside the estimated cost of prepared items.",
        ],
        extra={
            "current": {k: str(v) for k, v in cur.items()},
            "previous": {k: str(v) for k, v in prev.items()},
            "previous_from": prev_f.date_from.isoformat(),
            "previous_to": prev_f.date_to.isoformat(),
        },
    )


# --- Sales reports ----------------------------------------------------------------------------

SALES_COLUMNS = [
    Column("sales", "Sales", "int"),
    Column("gross", "Sales value", "money"),
    Column("discounts", "Discounts", "money"),
    Column("refunds", "Refunds", "money"),
    Column("net", "Net sales (ex tax)", "money"),
    Column("cost", "Cost", "money", cost=True),
    Column("profit", "Gross profit", "money", cost=True),
    Column("margin", "Margin", "pct", cost=True),
]


def _finish(row: dict[str, Any]) -> dict[str, Any]:
    row["profit"] = row["net"] - row["cost"]
    row["margin"] = _pct(row["profit"], row["net"])
    return row


def _grouped_sales(f: Filters, sale_key: str, refund_key: str, label: Callable[[Any], str]) -> list[dict[str, Any]]:
    out: dict[Any, dict[str, Any]] = defaultdict(
        lambda: {"sales": 0, "gross": ZERO, "discounts": ZERO, "refunds": ZERO, "net": ZERO, "cost": ZERO}
    )
    for r in (
        Sale.objects.filter(f.where("sold_at"), status=Sale.Status.COMPLETED)
        .values(sale_key)
        .annotate(n=Count("id"), g=Sum("subtotal"), d=Sum("discount_total"), t=Sum("tax_total"), c=Sum("cost_total"))
    ):
        row = out[r[sale_key]]
        row.update(sales=r["n"], gross=_d(r["g"]), discounts=_d(r["d"]), cost=_d(r["c"]))
        row["net"] += _d(r["g"]) - _d(r["d"]) - _d(r["t"])
    for r in (
        Refund.objects.filter(f.where("created_at"))
        .values(refund_key)
        .annotate(t=Sum("total"), x=Sum("tax_total"), c=Sum("cost_total"))
    ):
        row = out[r[refund_key]]
        row["refunds"] += _d(r["t"])
        row["net"] -= _d(r["t"]) - _d(r["x"])
        row["cost"] -= _d(r["c"])
    rows = []
    for key, row in out.items():
        rows.append(_finish({"name": label(key), "_key": key, **row}))
    return rows


def _annotate_day(qs: QuerySet[Any], field_name: str) -> QuerySet[Any]:
    return qs.annotate(day=TruncDate(field_name, tzinfo=TZ))


def _outlet_names() -> dict[int, str]:
    return dict(Outlet.objects.values_list("id", "name"))


def sales_by_outlet(f: Filters) -> Table:
    names = _outlet_names()
    rows = _grouped_sales(f, "outlet", "outlet", lambda k: names.get(k, "?"))
    return Table(
        "Sales by outlet",
        [Column("name", "Outlet"), *SALES_COLUMNS],
        sorted(rows, key=lambda r: -r["net"]),
        _sum_cols(rows, ["sales", "gross", "discounts", "refunds", "net", "cost", "profit"]),
    )


def sales_by_cashier(f: Filters) -> Table:
    names = {u.pk: u.name for u in User.objects.all()}
    rows = _grouped_sales(f, "cashier", "created_by", lambda k: names.get(k, "?"))
    for r in rows:
        r["average"] = (r["gross"] - r["discounts"]) / r["sales"] if r["sales"] else ZERO
    return Table(
        "Sales by cashier",
        [Column("name", "Cashier"), *SALES_COLUMNS, Column("average", "Average sale", "money")],
        sorted(rows, key=lambda r: -r["net"]),
        _sum_cols(rows, ["sales", "gross", "discounts", "refunds", "net", "cost", "profit"]),
    )


def _item_rows(f: Filters, key: str) -> dict[Any, dict[str, Any]]:
    out: dict[Any, dict[str, Any]] = defaultdict(
        lambda: {"quantity": ZERO, "net": ZERO, "cost": ZERO, "refunded_qty": ZERO}
    )
    items = SaleItem.objects.filter(f.where("sale__sold_at", "sale__outlet"), sale__status=Sale.Status.COMPLETED)
    for r in items.values(key).annotate(q=Sum("quantity"), t=Sum("line_total"), x=Sum("tax"), c=Sum("cost_total")):
        row = out[r[key]]
        row["quantity"] += _d(r["q"])
        row["net"] += _d(r["t"]) - _d(r["x"])
        row["cost"] += _d(r["c"])
    rkey = f"sale_item__{key}"
    for r in (
        RefundItem.objects.filter(f.where("refund__created_at", "refund__outlet"))
        .values(rkey)
        .annotate(q=Sum("quantity"), a=Sum("amount"), x=Sum("tax"), c=Sum("cost_total"))
    ):
        row = out[r[rkey]]
        row["refunded_qty"] += _d(r["q"])
        row["quantity"] -= _d(r["q"])
        row["net"] -= _d(r["a"]) - _d(r["x"])
        row["cost"] -= _d(r["c"])
    return out


ITEM_COLUMNS = [
    Column("quantity", "Qty sold (net)", "qty"),
    Column("refunded_qty", "Qty refunded", "qty"),
    Column("net", "Net sales (ex tax)", "money"),
    Column("cost", "Cost", "money", cost=True),
    Column("profit", "Gross profit", "money", cost=True),
    Column("margin", "Margin", "pct", cost=True),
]


def sales_by_product(f: Filters) -> Table:
    data = _item_rows(f, "product")
    from catalogue.models import Product

    products = {p.pk: p for p in Product.objects.filter(pk__in=list(data)).select_related("category")}
    rows = []
    for pid, row in data.items():
        p = products.get(pid)
        rows.append(
            _finish({"name": p.name if p else "?", "category": p.category.name if p and p.category else "", **row})
        )
    rows.sort(key=lambda r: -r["net"])
    return Table(
        "Sales by product",
        [Column("name", "Product"), Column("category", "Category"), *ITEM_COLUMNS],
        rows,
        _sum_cols(rows, ["quantity", "refunded_qty", "net", "cost", "profit"]),
    )


def sales_by_category(f: Filters) -> Table:
    data = _item_rows(f, "product__category__name")
    rows = [_finish({"name": k or "No category", **v}) for k, v in data.items()]
    rows.sort(key=lambda r: -r["net"])
    return Table(
        "Sales by category",
        [Column("name", "Category"), *ITEM_COLUMNS],
        rows,
        _sum_cols(rows, ["quantity", "refunded_qty", "net", "cost", "profit"]),
    )


def sales_by_payment(f: Filters) -> Table:
    out: dict[str, dict[str, Any]] = {m: {"count": 0, "received": ZERO, "refunded": ZERO} for m in PaymentMethod.values}
    for r in (
        Payment.objects.filter(f.where("sale__sold_at", "sale__outlet"), sale__status=Sale.Status.COMPLETED)
        .values("method")
        .annotate(n=Count("id"), t=Sum("amount"))
    ):
        out[r["method"]].update(count=r["n"], received=_d(r["t"]))
    for r in Refund.objects.filter(f.where("created_at")).values("method").annotate(t=Sum("total")):
        out[r["method"]]["refunded"] = _d(r["t"])
    rows = [{"name": PaymentMethod(m).label, **v, "net": v["received"] - v["refunded"]} for m, v in out.items()]
    total = sum((r["net"] for r in rows), ZERO)
    for r in rows:
        r["share"] = _pct(r["net"], total)
    return Table(
        "Sales by payment method",
        [
            Column("name", "Method"),
            Column("count", "Payments", "int"),
            Column("received", "Received", "money"),
            Column("refunded", "Refunded", "money"),
            Column("net", "Net", "money"),
            Column("share", "Share", "pct"),
        ],
        rows,
        _sum_cols(rows, ["count", "received", "refunded", "net"]),
        notes=["Credit sales are money owed, not received. Customer payments are in the customer ledger."],
    )


# --- Stock reports ----------------------------------------------------------------------------


def _level_qs(f: Filters) -> QuerySet[StockLevel]:
    qs = StockLevel.objects.select_related("product__category", "outlet", "product__unit").exclude(quantity=0)
    return qs if f.outlets is None else qs.filter(outlet__in=f.outlets)


def stock_value(f: Filters) -> Table:
    rows = [
        {
            "name": lv.product.name,
            "category": lv.product.category.name if lv.product.category else "",
            "outlet": lv.outlet.name,
            "type": lv.product.get_product_type_display(),
            "quantity": lv.quantity,
            "unit": lv.product.unit.symbol,
            "avg_cost": lv.avg_cost,
            "value": (lv.quantity * lv.avg_cost).quantize(Decimal("0.01")),
        }
        for lv in _level_qs(f).order_by("outlet__name", "product__name")
    ]
    return Table(
        "Stock value (now)",
        [
            Column("name", "Product"),
            Column("category", "Category"),
            Column("outlet", "Outlet"),
            Column("type", "Type"),
            Column("quantity", "Quantity", "qty"),
            Column("unit", "Unit"),
            Column("avg_cost", "Average cost", "money", cost=True),
            Column("value", "Value", "money", cost=True),
        ],
        rows,
        _sum_cols(rows, ["value"]),
        notes=["Current stock at weighted average cost. Dates do not apply to this report."],
    )


def slow_moving(f: Filters) -> Table:
    sold = {
        (r["sale__outlet"], r["product"]): r
        for r in SaleItem.objects.filter(f.where("sale__sold_at", "sale__outlet"), sale__status=Sale.Status.COMPLETED)
        .values("sale__outlet", "product")
        .annotate(q=Sum("quantity"))
    }
    last = {
        (r["sale__outlet"], r["product"]): r["m"]
        for r in SaleItem.objects.filter(sale__status=Sale.Status.COMPLETED)
        .values("sale__outlet", "product")
        .annotate(m=Max("sale__sold_at"))
    }
    rows = []
    for lv in _level_qs(f).filter(quantity__gt=0).exclude(product__product_type=ProductType.INGREDIENT):
        key = (lv.outlet_id, lv.product_id)
        qty = _d(sold.get(key, {}).get("q"))
        last_sold = last.get(key)
        per_day = qty / f.days
        rows.append(
            {
                "name": lv.product.name,
                "outlet": lv.outlet.name,
                "stock": lv.quantity,
                "sold": qty,
                "per_day": per_day.quantize(Decimal("0.01")),
                "days_of_stock": (lv.quantity / per_day).quantize(Decimal("1")) if per_day else None,
                "last_sold": last_sold.astimezone(TZ).date().isoformat() if last_sold else "",
                "value": (lv.quantity * lv.avg_cost).quantize(Decimal("0.01")),
            }
        )
    rows.sort(key=lambda r: (_d(r["sold"]), -_d(r["value"])))
    return Table(
        "Slow-moving items",
        [
            Column("name", "Product"),
            Column("outlet", "Outlet"),
            Column("stock", "In stock", "qty"),
            Column("sold", "Sold in period", "qty"),
            Column("per_day", "Per day", "qty"),
            Column("days_of_stock", "Days of stock", "int"),
            Column("last_sold", "Last sold", "date"),
            Column("value", "Stock value", "money", cost=True),
        ],
        rows[:300],
        notes=["Items in stock, slowest sellers first."],
    )


def waste_report(f: Filters) -> Table:
    qs = (
        StockMovement.objects.filter(f.where("created_at"), kind__in=LOSS_KINDS)
        .select_related("product", "outlet", "user")
        .order_by("-created_at")
    )
    rows = [
        {
            "when": m.created_at,
            "outlet": m.outlet.name,
            "name": m.product.name,
            "type": m.get_kind_display(),
            "quantity": m.quantity,
            "value": -m.value,
            "reason": m.reason,
            "user": m.user.name if m.user else "",
        }
        for m in qs[:2000]
    ]
    return Table(
        "Waste and stock losses",
        [
            Column("when", "When", "datetime"),
            Column("outlet", "Outlet"),
            Column("name", "Product"),
            Column("type", "Type"),
            Column("quantity", "Quantity", "qty"),
            Column("value", "Loss at cost", "money", cost=True),
            Column("reason", "Reason"),
            Column("user", "By"),
        ],
        rows,
        _sum_cols(rows, ["value"]),
        notes=["Positive count or adjustment differences show as negative losses (stock found)."],
    )


def voids_refunds(f: Filters) -> Table:
    rows: list[dict[str, Any]] = []
    for s in Sale.objects.filter(f.where("voided_at"), status=Sale.Status.VOIDED).select_related(
        "outlet", "voided_by", "void_approved_by", "cashier"
    ):
        rows.append(
            {
                "when": s.voided_at,
                "type": "Void",
                "receipt": s.receipt_no,
                "outlet": s.outlet.name,
                "cashier": s.cashier.name,
                "by": s.voided_by.name if s.voided_by else "",
                "approved_by": s.void_approved_by.name if s.void_approved_by else "",
                "amount": s.total,
                "reason": s.void_reason,
            }
        )
    for r in Refund.objects.filter(f.where("created_at")).select_related(
        "outlet", "created_by", "approved_by", "sale__cashier"
    ):
        rows.append(
            {
                "when": r.created_at,
                "type": f"Refund ({PaymentMethod(r.method).label.lower()})",
                "receipt": r.sale.receipt_no,
                "outlet": r.outlet.name,
                "cashier": r.sale.cashier.name,
                "by": r.created_by.name,
                "approved_by": r.approved_by.name if r.approved_by else "",
                "amount": r.total,
                "reason": r.reason,
            }
        )
    rows.sort(key=lambda r: r["when"], reverse=True)
    return Table(
        "Voids and refunds",
        [
            Column("when", "When", "datetime"),
            Column("type", "Type"),
            Column("receipt", "Receipt"),
            Column("outlet", "Outlet"),
            Column("cashier", "Sold by"),
            Column("by", "Done by"),
            Column("approved_by", "Approved by"),
            Column("amount", "Amount", "money"),
            Column("reason", "Reason"),
        ],
        rows,
        _sum_cols(rows, ["amount"]),
    )


def discounts(f: Filters) -> Table:
    qs = (
        Sale.objects.filter(f.where("sold_at"), status=Sale.Status.COMPLETED, discount_total__gt=0)
        .select_related("outlet", "cashier", "discount_approved_by")
        .order_by("-sold_at")
    )
    rows = [
        {
            "when": s.sold_at,
            "receipt": s.receipt_no,
            "outlet": s.outlet.name,
            "cashier": s.cashier.name,
            "approved_by": s.discount_approved_by.name if s.discount_approved_by else "",
            "gross": s.subtotal,
            "discount": s.discount_total,
            "pct": _pct(s.discount_total, s.subtotal),
            "flag": "Over limit (offline)" if s.discount_flag else "",
        }
        for s in qs[:3000]
    ]
    return Table(
        "Discounts",
        [
            Column("when", "When", "datetime"),
            Column("receipt", "Receipt"),
            Column("outlet", "Outlet"),
            Column("cashier", "Cashier"),
            Column("approved_by", "Approved by"),
            Column("gross", "Sale value", "money"),
            Column("discount", "Discount", "money"),
            Column("pct", "Discount %", "pct"),
            Column("flag", "Flag"),
        ],
        rows,
        _sum_cols(rows, ["gross", "discount"]),
    )


def cash_differences(f: Filters) -> Table:
    qs = (
        Shift.objects.filter(f.where("closed_at"), status=Shift.Status.CLOSED)
        .select_related("terminal", "outlet", "user", "closed_by")
        .order_by("-closed_at")
    )
    rows = [
        {
            "when": s.closed_at,
            "outlet": s.outlet.name,
            "terminal": s.terminal.code,
            "cashier": s.user.name,
            "expected": s.expected_cash,
            "counted": s.counted_cash,
            "difference": s.difference,
            "closed_by": s.closed_by.name if s.closed_by else "",
            "note": s.closing_note,
        }
        for s in qs
    ]
    return Table(
        "Cash differences",
        [
            Column("when", "Closed", "datetime"),
            Column("outlet", "Outlet"),
            Column("terminal", "Counter"),
            Column("cashier", "Cashier"),
            Column("expected", "Expected", "money"),
            Column("counted", "Counted", "money"),
            Column("difference", "Difference", "money"),
            Column("closed_by", "Closed by"),
            Column("note", "Note"),
        ],
        rows,
        _sum_cols(rows, ["expected", "counted", "difference"]),
        notes=["Negative difference = drawer short. Every closed shift is listed."],
    )


def ingredient_variance(f: Filters) -> Table:
    names = _outlet_names()
    est: dict[int, Decimal] = defaultdict(lambda: ZERO)
    for r in (
        SaleItem.objects.filter(
            f.where("sale__sold_at", "sale__outlet"),
            sale__status=Sale.Status.COMPLETED,
            product__product_type=ProductType.PREPARED,
        )
        .values("sale__outlet")
        .annotate(c=Sum("cost_total"))
    ):
        est[r["sale__outlet"]] += _d(r["c"])
    for r in (
        RefundItem.objects.filter(
            f.where("refund__created_at", "refund__outlet"), sale_item__product__product_type=ProductType.PREPARED
        )
        .values("refund__outlet")
        .annotate(c=Sum("cost_total"))
    ):
        est[r["refund__outlet"]] -= _d(r["c"])
    actual: dict[int, Decimal] = defaultdict(lambda: ZERO)
    used = StockMovement.objects.filter(
        f.where("created_at"), kind=MovementKind.USAGE, product__product_type=ProductType.INGREDIENT
    )
    for r in used.values("outlet").annotate(v=Sum("value")):
        actual[r["outlet"]] -= _d(r["v"])
    rows = []
    for oid in sorted(set(est) | set(actual), key=lambda o: names.get(o, "")):
        diff = actual[oid] - est[oid]
        rows.append(
            {
                "name": names.get(oid, "?"),
                "estimated": est[oid],
                "actual": actual[oid],
                "variance": diff,
                "variance_pct": _pct(diff, est[oid]),
            }
        )
    detail = [
        {
            "name": r["product__name"],
            "outlet": names.get(r["outlet"], "?"),
            "quantity": -_d(r["q"]),
            "value": -_d(r["v"]),
        }
        for r in used.values("outlet", "product__name")
        .annotate(q=Sum("quantity"), v=Sum("value"))
        .order_by("outlet", "-v")
    ]
    return Table(
        "Ingredient variance",
        [
            Column("name", "Outlet"),
            Column("estimated", "Estimated cost of prepared items sold", "money", cost=True),
            Column("actual", "Ingredients actually used", "money", cost=True),
            Column("variance", "Difference", "money", cost=True),
            Column("variance_pct", "Difference %", "pct", cost=True),
        ],
        rows,
        _sum_cols(rows, ["estimated", "actual", "variance"]),
        notes=[
            "Positive difference: ingredients cost more than the estimates. Raise the estimated cost of "
            "prepared items, or look for waste.",
            "Actual use comes from ingredient usage entries and ingredient stock counts.",
        ],
        extra={"ingredients": [{k: str(v) if isinstance(v, Decimal) else v for k, v in d.items()} for d in detail]},
    )


def sales_by_day(f: Filters) -> Table:
    out: dict[Any, dict[str, Any]] = defaultdict(
        lambda: {"sales": 0, "gross": ZERO, "discounts": ZERO, "refunds": ZERO, "net": ZERO, "cost": ZERO}
    )
    sales = _annotate_day(Sale.objects.filter(f.where("sold_at"), status=Sale.Status.COMPLETED), "sold_at")
    for r in sales.values("day").annotate(
        n=Count("id"), g=Sum("subtotal"), d=Sum("discount_total"), t=Sum("tax_total"), c=Sum("cost_total")
    ):
        row = out[r["day"]]
        row.update(sales=r["n"], gross=_d(r["g"]), discounts=_d(r["d"]), cost=_d(r["c"]))
        row["net"] += _d(r["g"]) - _d(r["d"]) - _d(r["t"])
    refunds = _annotate_day(Refund.objects.filter(f.where("created_at")), "created_at")
    for r in refunds.values("day").annotate(t=Sum("total"), x=Sum("tax_total"), c=Sum("cost_total")):
        row = out[r["day"]]
        row["refunds"] += _d(r["t"])
        row["net"] -= _d(r["t"]) - _d(r["x"])
        row["cost"] -= _d(r["c"])
    rows = [_finish({"name": day.isoformat(), **row}) for day, row in sorted(out.items())]
    return Table(
        "Sales by day",
        [Column("name", "Day", "date"), *SALES_COLUMNS],
        rows,
        _sum_cols(rows, ["sales", "gross", "discounts", "refunds", "net", "cost", "profit"]),
    )


@dataclass(frozen=True)
class ReportDef:
    key: str
    title: str
    group: str
    fn: Callable[[Filters], Table]
    needs_cost: bool = False
    dated: bool = True


REPORTS: dict[str, ReportDef] = {
    r.key: r
    for r in [
        ReportDef("pnl", "Profit and loss", "Money", profit_and_loss, needs_cost=True),
        ReportDef("sales_by_day", "Sales by day", "Sales", sales_by_day),
        ReportDef("sales_by_product", "Sales by product", "Sales", sales_by_product),
        ReportDef("sales_by_category", "Sales by category", "Sales", sales_by_category),
        ReportDef("sales_by_cashier", "Sales by cashier", "Sales", sales_by_cashier),
        ReportDef("sales_by_outlet", "Sales by outlet", "Sales", sales_by_outlet),
        ReportDef("sales_by_payment", "Sales by payment method", "Sales", sales_by_payment),
        ReportDef("stock_value", "Stock value", "Stock", stock_value, needs_cost=True, dated=False),
        ReportDef("slow_moving", "Slow-moving items", "Stock", slow_moving),
        ReportDef("waste", "Waste and stock losses", "Stock", waste_report),
        ReportDef("ingredient_variance", "Ingredient variance", "Stock", ingredient_variance, needs_cost=True),
        ReportDef("voids_refunds", "Voids and refunds", "Control", voids_refunds),
        ReportDef("discounts", "Discounts", "Control", discounts),
        ReportDef("cash_differences", "Cash differences", "Control", cash_differences),
    ]
}


def run(key: str, user: User, f: Filters) -> Table:
    spec = REPORTS.get(key)
    if spec is None:
        raise BusinessError("Unknown report.", code="not_found")
    if spec.needs_cost and not can_see_cost(user):
        raise BusinessError("This report shows cost and profit, which you do not have access to.", code="forbidden")
    return spec.fn(f).for_user(user)
