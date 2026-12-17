"""Required tests 1-4 as one story through the real API, plus required test 10."""

from __future__ import annotations

import datetime as dt
import random
from decimal import Decimal

import pytest
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

from inventory.models import MovementKind, StockLevel
from inventory.services import adjust_stock, verify_stock

pytestmark = pytest.mark.django_db


def pnl(client, outlet):
    today = dt.date.today().isoformat()
    res = client.get(f"/api/reports/pnl/?date_from={today}&date_to={today}&outlet={outlet.id}")
    assert res.status_code == 200, res.content
    return {r["key"]: Decimal(r["amount"]) for r in res.json()["rows"]}


def test_required_1_to_4_money_story(api, owner, manager, cashier, till, shift, outlet, make_product, buy):
    juice = make_product("Juice", "60")
    # 1. Buy 100 at Rs 40, then 50 at Rs 46: average cost Rs 42.00.
    buy(juice, "100", "40")
    buy(juice, "50", "46")
    assert StockLevel.objects.get(product=juice, outlet=outlet).avg_cost == Decimal("42.0000")

    # 2. Sell 10 at Rs 60; waste 1; expense Rs 50.
    sale = api(cashier).post("/api/sales/", till.payload([(juice, "10", "60")]), format="json").json()
    client = api(owner)
    client.post(
        "/api/stock/adjust/",
        {"outlet": outlet.id, "product": juice.id, "kind": "waste", "quantity": "1", "reason": "Dropped"},
        format="json",
    )
    cat = client.post("/api/expense-categories/", {"name": "Gas"}, format="json").json()
    res = client.post(
        "/api/expenses/",
        {
            "outlet": outlet.id,
            "category": cat["id"],
            "expense_date": dt.date.today().isoformat(),
            "amount": "50",
            "description": "Gas cylinder",
        },
        format="json",
    )
    assert res.status_code == 201, res.content
    p = pnl(client, outlet)
    assert (p["net_sales"], p["cogs"], p["gross_profit"]) == (Decimal("600"), Decimal("420"), Decimal("180"))
    assert (p["waste"], p["expenses"], p["net_profit"]) == (Decimal("42"), Decimal("50"), Decimal("88"))

    # 3. Refund 2 of those items back to stock.
    body = {
        "shift": str(shift.id),
        "method": "cash",
        "reason": "Returned unopened",
        "approval": {"username": "manager", "pin": "1234"},
        "items": [{"sale_item": sale["items"][0]["id"], "quantity": "2", "restock": True}],
    }
    assert api(cashier).post(f"/api/sales/{sale['id']}/refund/", body, format="json").status_code == 201
    p = pnl(client, outlet)
    assert (p["net_sales"], p["cogs"], p["gross_profit"], p["net_profit"]) == (
        Decimal("480"),
        Decimal("336"),
        Decimal("144"),
        Decimal("52"),
    )
    assert StockLevel.objects.get(product=juice, outlet=outlet).quantity == Decimal("141")

    # 4. Change the product's price and cost afterwards: the old report does not change.
    client.patch(f"/api/products/{juice.id}/", {"sale_price": "75", "cost_price": "55"}, format="json")
    buy(juice, "10", "70")  # a new, dearer purchase moves the average cost
    assert pnl(client, outlet) == p
    assert verify_stock() == []


def test_pnl_excludes_tax_and_previous_period(
    api, owner, cashier, till, shift, outlet, make_product, buy, settings_obj
):
    settings_obj.tax_rate = Decimal("17")
    settings_obj.save()
    tea = make_product("Tea", "117")
    buy(tea, "10", "50")
    api(cashier).post("/api/sales/", till.payload([(tea, "1", "117")]), format="json")
    today = dt.date.today().isoformat()
    data = api(owner).get(f"/api/reports/pnl/?date_from={today}&date_to={today}").json()
    rows = {r["key"]: r for r in data["rows"]}
    assert rows["tax"]["amount"] == "17.00" and rows["net_sales"]["amount"] == "100.00"
    assert rows["net_sales"]["previous"] == "0.00"
    assert data["extra"]["previous_to"] == (dt.date.today() - dt.timedelta(days=1)).isoformat()


def test_reports_access_and_cost_hiding(
    api, owner, manager, cashier, till, shift, outlet, other_outlet, make_product, buy, settings_obj
):
    juice = make_product("Juice", "60")
    buy(juice, "10", "40")
    api(cashier).post("/api/sales/", till.payload([(juice, "2", "60")]), format="json")
    assert api(cashier).get("/api/reports/").status_code == 403
    assert api(cashier).get("/api/reports/sales_by_product/").status_code == 403
    settings_obj.manager_can_see_cost = False
    settings_obj.save()
    mgr = api(manager)
    keys = {r["key"] for r in mgr.get("/api/reports/").json()}
    assert "pnl" not in keys and "sales_by_product" in keys
    assert mgr.get("/api/reports/pnl/").status_code == 400
    data = mgr.get("/api/reports/sales_by_product/").json()
    assert "cost" not in {c["key"] for c in data["columns"]} and "cost" not in data["rows"][0]
    # A manager cannot ask for another outlet's figures.
    assert mgr.get(f"/api/reports/sales_by_day/?outlet={other_outlet.id}").status_code == 400
    full = api(owner).get("/api/reports/sales_by_product/").json()
    assert full["rows"][0]["cost"] == "80.00" and full["rows"][0]["profit"] == "40.00"


def test_every_report_runs_and_exports(api, owner, cashier, till, shift, outlet, make_product, buy):
    juice = make_product("Juice", "60")
    buy(juice, "10", "40")
    api(cashier).post("/api/sales/", till.payload([(juice, "2", "60")], discount="6"), format="json")
    client = api(owner)
    for r in client.get("/api/reports/").json():
        res = client.get(f"/api/reports/{r['key']}/?date_from=2026-01-01&date_to={dt.date.today().isoformat()}")
        assert res.status_code == 200, (r["key"], res.content)
        csv_res = client.get(f"/api/reports/{r['key']}/?export=csv")
        assert csv_res["Content-Type"].startswith("text/csv")
        xlsx = client.get(f"/api/reports/{r['key']}/?export=xlsx")
        assert xlsx.content[:2] == b"PK"


def test_ingredient_variance(api, owner, outlet, make_product, buy, cashier, till, shift):
    flour = make_product("Flour", "0", ptype="ingredient")
    samosa = make_product("Samosa", "50", "18", ptype="prepared", track_stock=False)
    buy(flour, "10", "100")
    api(cashier).post("/api/sales/", till.payload([(samosa, "10", "50")]), format="json")  # estimated 180
    adjust_stock(
        actor=owner, outlet=outlet, product=flour, kind=MovementKind.USAGE, quantity=Decimal("2"), reason="Used today"
    )  # actual 200
    row = api(owner).get("/api/reports/ingredient_variance/").json()["rows"][0]
    assert (row["estimated"], row["actual"], row["variance"]) == ("180.00", "200.00", "20.00")
    p = pnl(api(owner), outlet)
    assert p["waste"] == 0 and p["shortages"] == 0  # usage is not a loss


ops = st.lists(
    st.tuples(
        st.sampled_from(["buy", "sell", "waste", "adjust", "refund", "void"]), st.integers(1, 3), st.integers(1, 9)
    ),
    min_size=5,
    max_size=25,
)


@settings(max_examples=12, deadline=None, suppress_health_check=[HealthCheck.function_scoped_fixture])
@given(ops)
def test_required_10_stock_equals_movements_after_random_operations(owner, manager, outlet, make_product, buy, seq):
    """Required test 10: after any mix of operations, every stock level equals the sum of its movements."""
    from core.models import Terminal
    from sales import services
    from sales.models import Sale, Shift
    from sales.tests.conftest import Till

    terminal = Terminal.objects.get_or_create(code="RT", defaults={"outlet": outlet, "name": "random"})[0]
    Shift.objects.filter(terminal=terminal, status="open").update(status="closed")
    Shift.objects.filter(user=manager, status="open").update(status="closed")
    products = [make_product(f"P{i}-{random.random()}", "50") for i in range(3)]
    shift = services.open_shift(user=manager, terminal=terminal, opening_cash=Decimal("0"))
    till = Till(shift)
    till.seq = max(till.seq, Sale.objects.filter(terminal=terminal).count() + shift.start_sequence - 1)
    from sales.serializers import SaleInput

    sold: list[Sale] = []
    for op, which, qty in seq:
        p = products[which - 1]
        if op == "buy":
            buy(p, str(qty), str(10 + qty))
        elif op == "sell":
            ser = SaleInput(data=till.payload([(p, str(qty), "50")]))
            ser.is_valid(raise_exception=True)
            sold.append(services.complete_sale(user=manager, data=ser.to_sale_in({}))[0])
        elif op == "waste":
            adjust_stock(
                actor=owner, outlet=outlet, product=p, kind=MovementKind.WASTE, quantity=Decimal(qty), reason="x"
            )
        elif op == "adjust":
            adjust_stock(
                actor=owner,
                outlet=outlet,
                product=p,
                kind=MovementKind.ADJUSTMENT,
                quantity=Decimal(qty - 5),
                reason="x",
            ) if qty != 5 else None
        elif op == "refund" and sold:
            s = sold[-1]
            item = s.items.first()
            left = item.quantity - item.refunded_quantity
            if left > 0:
                services.refund_sale(
                    user=manager,
                    sale_id=s.pk,
                    shift_id=shift.pk,
                    method="cash",
                    reason="x",
                    lines=[services.RefundLine(item.pk, min(left, Decimal(qty)), qty % 2 == 0)],
                )
        elif op == "void" and sold:
            s = sold.pop()
            s.refresh_from_db()
            if not s.items.filter(refunded_quantity__gt=0).exists():
                services.void_sale(user=manager, sale_id=s.pk, reason="x")
    assert verify_stock() == []
