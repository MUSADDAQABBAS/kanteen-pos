from __future__ import annotations

from decimal import Decimal

import pytest

from inventory.models import StockLevel, StockMovement
from purchasing.models import Purchase

pytestmark = pytest.mark.django_db


def test_purchase_api_receives_stock_and_tracks_supplier_balance(api, manager, outlet, supplier, make_product):
    juice = make_product()
    client = api(manager)
    res = client.post(
        "/api/purchases/",
        {
            "outlet": outlet.id,
            "supplier": supplier.id,
            "invoice_number": "INV-9",
            "purchase_date": "2026-12-17",
            "items": [{"product": juice.id, "quantity": "100", "unit_cost": "40", "expiry_date": "2027-02-01"}],
            "paid_amount": "1000",
            "payment_method": "cash",
        },
        format="json",
    )
    assert res.status_code == 201, res.content
    assert res.json()["total"] == "4000.00" and res.json()["paid"] == "1000.00"
    assert StockLevel.objects.get(product=juice, outlet=outlet).quantity == Decimal("100")
    sup = client.get(f"/api/suppliers/{supplier.id}/").json()
    assert sup["balance"] == "3000.00"
    client.post(
        "/api/supplier-payments/",
        {"supplier": supplier.id, "amount": "500", "payment_date": "2026-12-18", "method": "bank", "reference": "TRX1"},
        format="json",
    )
    ledger = client.get(f"/api/suppliers/{supplier.id}/ledger/").json()
    assert [r["balance"] for r in ledger["rows"]] == ["4000.00", "3000.00", "2500.00"]
    dup = client.post(
        "/api/purchases/",
        {
            "outlet": outlet.id,
            "supplier": supplier.id,
            "invoice_number": "inv-9",
            "purchase_date": "2026-12-17",
            "items": [{"product": juice.id, "quantity": "1", "unit_cost": "1"}],
        },
        format="json",
    )
    assert dup.status_code == 400 and "already recorded" in dup.json()["detail"]


def test_prepared_items_cannot_be_purchased(buy, make_product):
    from core.exceptions import BusinessError

    with pytest.raises(BusinessError):
        buy(make_product("Chai", ptype="prepared", track_stock=False), "1", "1")


def test_supplier_return_removes_stock_at_average_cost(api, manager, outlet, supplier, buy, make_product):
    juice = make_product()
    buy(juice, "100", "40")
    buy(juice, "50", "46")
    res = api(manager).post(
        "/api/supplier-returns/",
        {
            "supplier": supplier.id,
            "outlet": outlet.id,
            "return_date": "2026-12-17",
            "reason": "Damaged cartons",
            "items": [{"product": juice.id, "quantity": "10"}],
        },
        format="json",
    )
    assert res.status_code == 201, res.content
    assert res.json()["credit_total"] == "420.00"
    assert StockLevel.objects.get(product=juice, outlet=outlet).quantity == Decimal("140")
    assert api(manager).get(f"/api/suppliers/{supplier.id}/").json()["balance"] == "5880.00"


def test_purchase_failure_leaves_nothing(buy, make_product, outlet, owner, supplier):
    import datetime as dt

    from core.exceptions import BusinessError
    from purchasing.services import PurchaseLine, create_purchase

    good, bad = make_product("A"), make_product("B")
    with pytest.raises(BusinessError):
        create_purchase(
            actor=owner,
            outlet=outlet,
            supplier=supplier,
            purchase_date=dt.date.today(),
            lines=[PurchaseLine(good, Decimal("5"), Decimal("1")), PurchaseLine(bad, Decimal("-1"), Decimal("1"))],
        )
    assert Purchase.objects.count() == 0 and StockMovement.objects.count() == 0


def test_cashier_and_other_outlet_blocked(api, cashier, manager, other_outlet, supplier, make_product):
    p = make_product()
    body = {
        "outlet": other_outlet.id,
        "supplier": supplier.id,
        "purchase_date": "2026-12-17",
        "items": [{"product": p.id, "quantity": "1", "unit_cost": "1"}],
    }
    assert api(cashier).get("/api/purchases/").status_code == 403
    assert api(cashier).get("/api/suppliers/").status_code == 403
    assert api(manager).post("/api/purchases/", body, format="json").status_code == 404


def test_manager_sees_only_own_outlets_supplier_figures(
    api, owner, manager, outlet, other_outlet, supplier, buy, make_product
):
    p = make_product()
    buy(p, "10", "10")  # Rs 100 at the manager's outlet
    buy(p, "10", "50", at=other_outlet)  # Rs 500 elsewhere
    api(owner).post(
        "/api/supplier-payments/",
        {
            "supplier": supplier.id,
            "amount": "200",
            "payment_date": "2026-12-17",
            "method": "cash",
            "outlet": other_outlet.id,
        },
        format="json",
    )
    assert api(owner).get(f"/api/suppliers/{supplier.id}/").json()["balance"] == "400.00"
    mgr = api(manager)
    assert mgr.get(f"/api/suppliers/{supplier.id}/").json()["balance"] == "100.00"
    rows = mgr.get(f"/api/suppliers/{supplier.id}/ledger/").json()["rows"]
    assert [r["outlet"] for r in rows] == [outlet.name]
    assert mgr.get("/api/supplier-payments/").json()["count"] == 0
