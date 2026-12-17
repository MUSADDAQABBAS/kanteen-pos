"""Owner/manager dashboard: today's figures for the outlets the user can see."""

from __future__ import annotations

import datetime as dt
from decimal import Decimal
from typing import Any

from django.db.models import Count, F, Sum
from django.db.models.functions import ExtractHour

from core.access import can_see_cost
from core.models import Outlet, User
from inventory.models import StockLevel
from sales.models import Payment, PaymentMethod, Refund, Sale, SaleItem, Shift

from .services import TZ, Filters

ZERO = Decimal("0")


def _money(x: Any) -> str:
    return f"{(x or ZERO):.2f}"


def dashboard(user: User, f: Filters) -> dict[str, Any]:
    cost = can_see_cost(user)
    week_ago = Filters(f.date_from - dt.timedelta(days=7), f.date_to - dt.timedelta(days=7), f.outlets)
    sales = Sale.objects.filter(f.where("sold_at"), status=Sale.Status.COMPLETED)
    agg = sales.aggregate(n=Count("id"), total=Sum("total"), tax=Sum("tax_total"), cost=Sum("cost_total"))
    refunds = Refund.objects.filter(f.where("created_at")).aggregate(
        t=Sum("total"), x=Sum("tax_total"), c=Sum("cost_total")
    )
    net = (agg["total"] or ZERO) - (agg["tax"] or ZERO) - ((refunds["t"] or ZERO) - (refunds["x"] or ZERO))
    count = agg["n"] or 0
    last_week = Sale.objects.filter(week_ago.where("sold_at"), status=Sale.Status.COMPLETED)
    lw_total = last_week.aggregate(t=Sum("total"))["t"] or ZERO

    def hourly(qs: Any) -> dict[int, Decimal]:
        return {
            r["h"]: r["t"]
            for r in qs.annotate(h=ExtractHour("sold_at", tzinfo=TZ)).values("h").annotate(t=Sum("total"))
        }

    today_h, week_h = hourly(sales), hourly(last_week)
    hours = range(7, 21)
    outlets = Outlet.objects.filter(is_active=True)
    if f.outlets is not None:
        outlets = outlets.filter(pk__in=f.outlets)
    by_outlet = {r["outlet"]: r for r in sales.values("outlet").annotate(n=Count("id"), t=Sum("total"))}
    top = (
        SaleItem.objects.filter(sale__in=sales)
        .values("product_name")
        .annotate(q=Sum("quantity"), t=Sum("line_total"))
        .order_by("-t")[:8]
    )
    pays = {
        r["method"]: r["t"] for r in Payment.objects.filter(sale__in=sales).values("method").annotate(t=Sum("amount"))
    }
    low = StockLevel.objects.select_related("product", "outlet").filter(
        product__is_active=True, product__track_stock=True, quantity__lte=F("product__reorder_level")
    )
    if f.outlets is not None:
        low = low.filter(outlet__in=f.outlets)
    shifts = Shift.objects.select_related("terminal", "user", "outlet").filter(status=Shift.Status.OPEN)
    if f.outlets is not None:
        shifts = shifts.filter(outlet__in=f.outlets)
    recent = Sale.objects.filter(f.where("sold_at")).select_related("outlet", "cashier").order_by("-sold_at")[:10]
    data: dict[str, Any] = {
        "date": f.date_from.isoformat(),
        "sales_total": _money(agg["total"]),
        "net_sales": _money(net),
        "sales_count": count,
        "average_sale": _money((agg["total"] or ZERO) / count if count else ZERO),
        "last_week_total": _money(lw_total),
        "refunds_total": _money(refunds["t"]),
        "by_hour": [{"hour": h, "today": _money(today_h.get(h)), "last_week": _money(week_h.get(h))} for h in hours],
        "by_outlet": [
            {
                "id": o.pk,
                "name": o.name,
                "count": by_outlet.get(o.pk, {}).get("n", 0),
                "total": _money(by_outlet.get(o.pk, {}).get("t")),
            }
            for o in outlets
        ],
        "top_items": [
            {"name": r["product_name"], "quantity": str(r["q"].normalize()), "total": _money(r["t"])} for r in top
        ],
        "payments": [
            {"method": m, "label": PaymentMethod(m).label, "total": _money(pays.get(m))} for m in PaymentMethod.values
        ],
        "low_stock_count": low.count(),
        "low_stock": [
            {
                "product": lv.product.name,
                "outlet": lv.outlet.name,
                "quantity": str(lv.quantity.normalize()),
                "reorder_level": str(lv.product.reorder_level.normalize()),
                "product_id": lv.product_id,
            }
            for lv in low.order_by("quantity")[:8]
        ],
        "open_shifts": [
            {
                "id": str(s.id),
                "terminal": s.terminal.code,
                "outlet": s.outlet.name,
                "user": s.user.name,
                "opened_at": s.opened_at.isoformat(),
            }
            for s in shifts
        ],
        "recent_sales": [
            {
                "id": str(s.id),
                "receipt_no": s.receipt_no,
                "outlet": s.outlet.name,
                "cashier": s.cashier.name,
                "sold_at": s.sold_at.isoformat(),
                "total": _money(s.total),
                "status": s.status,
            }
            for s in recent
        ],
    }
    if cost:
        cogs = (agg["cost"] or ZERO) - (refunds["c"] or ZERO)
        data["gross_profit"] = _money(net - cogs)
        data["gross_margin"] = f"{((net - cogs) * 100 / net):.1f}" if net else None
    return data
