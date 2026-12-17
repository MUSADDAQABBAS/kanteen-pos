from __future__ import annotations

from decimal import Decimal

import pytest
from django.core.management import call_command
from django.db import DatabaseError, transaction

from inventory.models import MovementKind, StockLevel, StockMovement
from inventory.services import adjust_stock, verify_stock, weighted_average

pytestmark = pytest.mark.django_db


def level(product, outlet):
    return StockLevel.objects.get(product=product, outlet=outlet)


def test_required_1_weighted_average(buy, make_product, outlet):
    """Buy 100 at Rs 40, then 50 at Rs 46: average cost is Rs 42.00."""
    juice = make_product()
    buy(juice, "100", "40")
    buy(juice, "50", "46")
    lv = level(juice, outlet)
    assert lv.quantity == Decimal("150")
    assert lv.avg_cost.quantize(Decimal("0.01")) == Decimal("42.00")


def test_weighted_average_rules():
    assert weighted_average(Decimal("0"), Decimal("10"), Decimal("5"), Decimal("7")) == Decimal("7.0000")
    assert weighted_average(Decimal("-3"), Decimal("10"), Decimal("5"), Decimal("7")) == Decimal("7.0000")
    assert weighted_average(Decimal("10"), Decimal("10"), Decimal("10"), Decimal("20")) == Decimal("15.0000")


def test_movements_are_append_only(buy, make_product):
    buy(make_product(), "10", "5")
    mv = StockMovement.objects.get()
    with pytest.raises(DatabaseError), transaction.atomic():
        StockMovement.objects.filter(pk=mv.pk).update(quantity=Decimal("99"))
    with pytest.raises(DatabaseError), transaction.atomic():
        StockMovement.objects.filter(pk=mv.pk).delete()


def test_negative_stock_flags_count(owner, outlet, make_product, django_capture_on_commit_callbacks):
    from core.models import Notification

    p = make_product()
    with django_capture_on_commit_callbacks(execute=True):
        adjust_stock(
            actor=owner, outlet=outlet, product=p, kind=MovementKind.WASTE, quantity=Decimal("2"), reason="dropped"
        )
    lv = level(p, outlet)
    assert lv.quantity == Decimal("-2") and lv.needs_count
    note = Notification.objects.get(kind="negative_stock")
    assert note.outlet == outlet and p.name in note.title


def test_waste_leaves_at_average_cost(buy, owner, outlet, make_product):
    p = make_product()
    buy(p, "100", "40")
    buy(p, "50", "46")
    mv = adjust_stock(
        actor=owner, outlet=outlet, product=p, kind=MovementKind.WASTE, quantity=Decimal("1"), reason="expired"
    )
    assert mv.value == Decimal("-42.00")
    assert level(p, outlet).quantity == Decimal("149")


def test_adjust_api_requires_reason_and_manager(api, manager, cashier, outlet, make_product):
    p = make_product()
    body = {
        "outlet": outlet.id,
        "product": p.id,
        "kind": "opening",
        "quantity": "10",
        "unit_cost": "5",
        "reason": "Opening count",
    }
    assert api(cashier).post("/api/stock/adjust/", body, format="json").status_code == 403
    assert api(manager).post("/api/stock/adjust/", {**body, "reason": " "}, format="json").status_code == 400
    res = api(manager).post("/api/stock/adjust/", body, format="json")
    assert res.status_code == 201, res.content
    assert level(p, outlet).avg_cost == Decimal("5")


def test_manager_cannot_touch_other_outlet_stock(api, manager, other_outlet, make_product):
    p = make_product()
    body = {"outlet": other_outlet.id, "product": p.id, "kind": "adjustment", "quantity": "5", "reason": "x"}
    assert api(manager).post("/api/stock/adjust/", body, format="json").status_code == 404
    assert api(manager).get(f"/api/stock/movements/?outlet={other_outlet.id}").json()["count"] == 0


def test_production_for_prepared_items(api, manager, outlet, make_product):
    samosa = make_product("Samosa", "50", "18", ptype="prepared", track_stock=True)
    res = api(manager).post(
        "/api/stock/production/",
        {"outlet": outlet.id, "business_date": "2026-12-17", "items": [{"product": samosa.id, "quantity": "40"}]},
        format="json",
    )
    assert res.status_code == 201, res.content
    lv = level(samosa, outlet)
    assert lv.quantity == Decimal("40") and lv.avg_cost == Decimal("18")


def test_verify_stock_command(buy, make_product, capsys):
    buy(make_product(), "10", "5")
    call_command("verify_stock")
    assert verify_stock() == []
    StockLevel.objects.update(quantity=Decimal("11"))
    with pytest.raises(Exception, match="do not match"):
        call_command("verify_stock")
