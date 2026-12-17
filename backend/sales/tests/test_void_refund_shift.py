from __future__ import annotations

from decimal import Decimal

import pytest

from core.models import AuditLog, Notification
from inventory.models import StockLevel, StockMovement
from sales.models import Sale

pytestmark = pytest.mark.django_db


def stock(product, outlet):
    return StockLevel.objects.get(product=product, outlet=outlet).quantity


def sell(api, user, till, product, qty="10", price="60", **kw):
    res = api(user).post("/api/sales/", till.payload([(product, qty, price)], **kw), format="json")
    assert res.status_code == 201, res.content
    return res.json()


def test_cashier_void_needs_manager_pin_and_restores_stock(api, cashier, till, stocked, outlet):
    sale = sell(api, cashier, till, stocked)
    client = api(cashier)
    res = client.post(f"/api/sales/{sale['id']}/void/", {"reason": "Wrong item"}, format="json")
    assert res.status_code == 400 and res.json()["code"] == "approval_required"
    res = client.post(
        f"/api/sales/{sale['id']}/void/",
        {"reason": "Wrong item", "approval": {"username": "manager", "pin": "1234"}},
        format="json",
    )
    assert res.status_code == 200 and res.json()["status"] == "voided"
    assert stock(stocked, outlet) == Decimal("150")
    assert AuditLog.objects.filter(action="sale_voided").exists()
    assert client.post(f"/api/sales/{sale['id']}/void/", {"reason": "again"}, format="json").status_code == 400


def test_void_only_in_same_open_shift(api, cashier, manager, till, stocked, shift):
    from sales.services import close_shift

    sale = sell(api, cashier, till, stocked)
    close_shift(user=cashier, shift=shift, denominations={"500": 3, "100": 1}, last_sequence_seen=till.seq)
    res = api(manager).post(f"/api/sales/{sale['id']}/void/", {"reason": "late"}, format="json")
    assert res.status_code == 400 and res.json()["code"] == "use_refund"


def test_required_3_refund_two_back_to_stock(api, cashier, manager, terminal2, open_shift, till, stocked, outlet):
    """Refund 2 of the 10 sold: refund 120 at cost 84; stock back to 142 (141 after the waste in the P&L test)."""
    sale = sell(api, cashier, till, stocked)
    mshift = open_shift(manager, terminal2, "0")
    item = sale["items"][0]
    body = {
        "shift": str(mshift.id),
        "method": "cash",
        "reason": "Unopened, changed mind",
        "items": [{"sale_item": item["id"], "quantity": "2", "restock": True}],
    }
    res = api(manager).post(f"/api/sales/{sale['id']}/refund/", body, format="json")
    assert res.status_code == 201, res.content
    r = res.json()
    assert (r["total"], r["cost_total"]) == ("120.00", "84.00")
    assert stock(stocked, outlet) == Decimal("142")
    # Cannot refund more than is left.
    body["items"][0]["quantity"] = "9"
    assert api(manager).post(f"/api/sales/{sale['id']}/refund/", body, format="json").status_code == 400


def test_refund_to_waste_and_cashier_needs_pin(api, cashier, till, stocked, outlet, shift):
    sale = sell(api, cashier, till, stocked)
    body = {
        "shift": str(shift.id),
        "method": "cash",
        "reason": "Leaking",
        "items": [{"sale_item": sale["items"][0]["id"], "quantity": "1", "restock": False}],
    }
    assert api(cashier).post(f"/api/sales/{sale['id']}/refund/", body, format="json").status_code == 400
    body["approval"] = {"username": "manager", "pin": "1234"}
    assert api(cashier).post(f"/api/sales/{sale['id']}/refund/", body, format="json").status_code == 201
    assert stock(stocked, outlet) == Decimal("140")
    waste = StockMovement.objects.get(kind="waste")
    assert waste.value == Decimal("-42.00")


def test_partial_refunds_add_up_to_line(api, cashier, till, stocked, shift):
    sale = sell(api, cashier, till, stocked, qty="3", price="33.33", discount="0")
    item = sale["items"][0]
    got = []
    for _ in range(3):
        res = api(cashier).post(
            f"/api/sales/{sale['id']}/refund/",
            {
                "shift": str(shift.id),
                "method": "cash",
                "reason": "x",
                "approval": {"username": "manager", "pin": "1234"},
                "items": [{"sale_item": item["id"], "quantity": "1", "restock": True}],
            },
            format="json",
        )
        got.append(Decimal(res.json()["total"]))
    assert sum(got) == Decimal(item["line_total"])


def test_shift_close_expected_cash_and_blind_count(api, cashier, till, stocked, shift):
    client = api(cashier)
    sale = sell(api, cashier, till, stocked)  # +600 cash
    client.post(
        f"/api/sales/{sale['id']}/refund/",
        {
            "shift": str(shift.id),
            "method": "cash",
            "reason": "x",
            "approval": {"username": "manager", "pin": "1234"},
            "items": [{"sale_item": sale["items"][0]["id"], "quantity": "2", "restock": True}],
        },
        format="json",
    )  # -120
    sell(api, cashier, till, stocked, qty="1", payments=[{"method": "card", "amount": "60.00"}])  # card only
    client.post(
        f"/api/shifts/{shift.id}/cash/", {"kind": "in", "amount": "200", "reason": "Float top-up"}, format="json"
    )
    client.post(f"/api/shifts/{shift.id}/cash/", {"kind": "out", "amount": "50", "reason": "Milk"}, format="json")
    summary = client.get(f"/api/shifts/{shift.id}/summary/").json()
    assert "expected_cash" not in summary and summary["shift"]["expected_cash"] is None
    # A missing receipt number blocks closing.
    res = client.post(
        f"/api/shifts/{shift.id}/close/", {"denominations": {"1000": 1}, "last_sequence": till.seq + 1}, format="json"
    )
    assert res.status_code == 409 and res.json()["code"] == "unsynced"
    # 1000 opening + 600 - 120 + 200 - 50 = 1630; counted 1620 → short by 10.
    res = client.post(
        f"/api/shifts/{shift.id}/close/",
        {"denominations": {"1000": 1, "500": 1, "100": 1, "20": 1}, "last_sequence": till.seq},
        format="json",
    )
    assert res.status_code == 200, res.content
    data = res.json()
    assert (data["expected_cash"], data["shift"]["counted_cash"], data["shift"]["difference"]) == (
        "1630.00",
        "1620.00",
        "-10.00",
    )
    assert data["payments"]["card"] == "60.00"
    assert Notification.objects.filter(kind="cash_difference").exists()


def test_one_open_shift_per_terminal_and_user(api, cashier, manager, terminal, terminal2, shift):
    res = api(manager).post("/api/shifts/open/", {"terminal": terminal.id, "opening_cash": "0"}, format="json")
    assert res.status_code == 409
    res = api(cashier).post("/api/shifts/open/", {"terminal": terminal2.id, "opening_cash": "0"}, format="json")
    assert res.status_code == 409


def test_bootstrap_reports_last_sequence(api, cashier, till, stocked, terminal):
    sell(api, cashier, till, stocked, qty="1")
    sell(api, cashier, till, stocked, qty="1")
    data = api(cashier).get(f"/api/pos/bootstrap/?terminal={terminal.id}").json()
    assert data["last_sequence"] == 2 and data["shift"]["user_name"]
    cat = api(cashier).get(f"/api/pos/catalogue/?terminal={terminal.id}").json()
    assert cat["products"][0]["price"] == "60.00" and "cost" not in str(cat)


def test_void_count_in_summary(api, cashier, till, stocked, shift):
    sale = sell(api, cashier, till, stocked, qty="1")
    api(cashier).post(
        f"/api/sales/{sale['id']}/void/",
        {"reason": "x", "approval": {"username": "manager", "pin": "1234"}},
        format="json",
    )
    summary = api(cashier).get(f"/api/shifts/{shift.id}/summary/").json()
    assert summary["voided_count"] == 1 and summary["sales_count"] == 0
    assert Sale.objects.get().status == "voided"
