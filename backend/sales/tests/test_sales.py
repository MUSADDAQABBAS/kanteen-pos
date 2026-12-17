from __future__ import annotations

from decimal import Decimal
from unittest import mock

import pytest

from core.models import Notification
from inventory.models import StockLevel, StockMovement
from sales.models import Payment, Sale, SaleItem

pytestmark = pytest.mark.django_db


def stock(product, outlet):
    return StockLevel.objects.get(product=product, outlet=outlet).quantity


def test_required_2_sale_records_cost_snapshot(api, cashier, till, stocked, outlet):
    """Sell 10 at Rs 60 from stock averaging Rs 42: sales 600, cost 420, gross profit 180."""
    res = api(cashier).post("/api/sales/", till.payload([(stocked, "10", "60")]), format="json")
    assert res.status_code == 201, res.content
    sale = Sale.objects.get()
    item = sale.items.get()
    assert (sale.total, sale.cost_total, item.unit_cost) == (Decimal("600.00"), Decimal("420.00"), Decimal("42.0000"))
    assert sale.total - sale.cost_total == Decimal("180.00")
    assert stock(stocked, outlet) == Decimal("140")
    assert "cost_total" not in res.json() and "unit_cost" not in res.json()["items"][0]


def test_required_4_price_and_cost_change_does_not_touch_old_sale(api, owner, cashier, till, stocked):
    api(cashier).post("/api/sales/", till.payload([(stocked, "10", "60")]), format="json")
    api(owner).patch(f"/api/products/{stocked.id}/", {"sale_price": "99", "cost_price": "80"}, format="json")
    item = SaleItem.objects.get()
    assert (item.unit_price, item.unit_cost, item.product_name) == (Decimal("60.00"), Decimal("42.0000"), "Juice")


def test_required_6_same_sale_three_times(api, cashier, till, stocked, outlet):
    body = till.payload([(stocked, "3", "60")], offline=True)
    client = api(cashier)
    codes = [client.post("/api/sales/", body, format="json").status_code for _ in range(3)]
    assert codes == [201, 200, 200]
    assert Sale.objects.count() == 1
    assert stock(stocked, outlet) == Decimal("147")
    assert StockMovement.objects.filter(kind="sale").count() == 1


def test_required_7_failure_mid_sale_leaves_nothing(api, cashier, till, stocked, make_product, buy, outlet):
    cola = make_product("Cola", "90")
    buy(cola, "10", "60")
    before = (StockMovement.objects.count(), stock(stocked, outlet), stock(cola, outlet))
    from inventory import services as inv

    real = inv.apply_movement
    calls = {"n": 0}

    def boom(*a, **kw):
        calls["n"] += 1
        if calls["n"] == 2:
            raise RuntimeError("power cut")
        return real(*a, **kw)

    with mock.patch("sales.services.apply_movement", side_effect=boom), pytest.raises(RuntimeError):
        from sales import services
        from sales.serializers import SaleInput

        ser = SaleInput(data=till.payload([(stocked, "1", "60"), (cola, "1", "90")]))
        ser.is_valid(raise_exception=True)
        services.complete_sale(user=cashier, data=ser.to_sale_in({}))
    assert Sale.objects.count() == 0 and SaleItem.objects.count() == 0 and Payment.objects.count() == 0
    assert (StockMovement.objects.count(), stock(stocked, outlet), stock(cola, outlet)) == before


def test_required_8_cashier_cannot_see_cost_or_other_outlets(
    api, cashier, manager, owner, till, stocked, other_outlet, make_user, settings_obj
):
    sale_id = api(cashier).post("/api/sales/", till.payload([(stocked, "1", "60")]), format="json").json()["id"]
    client = api(cashier)
    for url in (f"/api/sales/{sale_id}/", "/api/sales/", "/api/stock/movements/", "/api/purchases/"):
        res = client.get(url)
        assert res.status_code in (200, 403)
        if res.status_code == 200:
            text = res.content.decode()
            assert "cost" not in text and "avg_cost" not in text, url
    assert api(owner).get(f"/api/sales/{sale_id}/").json()["cost_total"] == "42.00"
    # A cashier at another outlet cannot read the sale by id or by receipt number.
    stranger = make_user("cashier", [other_outlet], username="stranger")
    assert api(stranger).get(f"/api/sales/{sale_id}/").status_code == 404
    assert api(stranger).get("/api/sales/receipt/M1-000001/").status_code == 404
    assert api(stranger).get("/api/sales/").json()["count"] == 0
    # Manager without cost access sees no cost either.
    settings_obj.manager_can_see_cost = False
    settings_obj.save()
    assert "cost_total" not in api(manager).get(f"/api/sales/{sale_id}/").json()


def test_required_9_split_payments_must_add_up(api, cashier, till, stocked):
    client = api(cashier)
    ok = till.payload(
        [(stocked, "3", "60")],
        payments=[
            {"method": "cash", "amount": "100.00"},
            {"method": "card", "amount": "50.00"},
            {"method": "wallet", "amount": "30.00", "reference": "JC-778899"},
        ],
        cash_tendered="500",
    )
    res = client.post("/api/sales/", ok, format="json")
    assert res.status_code == 201, res.content
    assert res.json()["change_given"] == "400.00"
    short = till.payload([(stocked, "1", "60")], payments=[{"method": "cash", "amount": "59.99"}])
    assert client.post("/api/sales/", short, format="json").status_code == 400
    no_ref = till.payload([(stocked, "1", "60")], payments=[{"method": "wallet", "amount": "60.00"}])
    assert "reference" in client.post("/api/sales/", no_ref, format="json").json()["detail"]
    card_change = till.payload(
        [(stocked, "1", "60")], payments=[{"method": "card", "amount": "60.00"}], cash_tendered="100"
    )
    assert client.post("/api/sales/", card_change, format="json").status_code == 400


def test_totals_must_match_terminal(api, cashier, till, stocked):
    res = api(cashier).post(
        "/api/sales/",
        till.payload([(stocked, "2", "60")], total="119.00", payments=[{"method": "cash", "amount": "119.00"}]),
        format="json",
    )
    assert res.status_code == 400 and res.json()["code"] == "total_mismatch"


def test_receipt_number_must_match(api, cashier, till, stocked):
    body = till.payload([(stocked, "1", "60")])
    body["receipt_no"] = "XX-000001"
    assert api(cashier).post("/api/sales/", body, format="json").status_code == 400


def test_negative_stock_allowed_and_flagged(api, cashier, till, make_product, outlet):
    chips = make_product("Chips", "70")
    res = api(cashier).post("/api/sales/", till.payload([(chips, "2", "70")]), format="json")
    assert res.status_code == 201
    lv = StockLevel.objects.get(product=chips, outlet=outlet)
    assert lv.quantity == Decimal("-2") and lv.needs_count


def test_prepared_item_costs_at_estimate(api, cashier, till, make_product):
    samosa = make_product("Samosa", "50", "18", ptype="prepared", track_stock=False)
    api(cashier).post("/api/sales/", till.payload([(samosa, "4", "50")]), format="json")
    assert Sale.objects.get().cost_total == Decimal("72.00")
    assert StockMovement.objects.filter(kind="sale").count() == 0


def test_ingredient_cannot_be_sold(api, cashier, till, make_product):
    flour = make_product("Flour", "0", ptype="ingredient")
    assert api(cashier).post("/api/sales/", till.payload([(flour, "1", "0")]), format="json").status_code == 400


def test_discount_limits_and_approval(api, cashier, manager, till, stocked):
    client = api(cashier)
    big = till.payload([(stocked, "10", "60")], discount="60")  # 10 %
    res = client.post("/api/sales/", big, format="json")
    assert res.status_code == 400 and res.json()["code"] == "discount_approval"
    big["approval"] = {"username": "manager", "pin": "0000"}
    assert client.post("/api/sales/", big, format="json").status_code == 400
    big["approval"] = {"username": "manager", "pin": "1234"}
    res = client.post("/api/sales/", big, format="json")
    assert res.status_code == 201, res.content
    sale = Sale.objects.get()
    assert sale.discount_total == Decimal("60.00") and sale.discount_approved_by == manager
    small = till.payload([(stocked, "10", "60")], discount="30")  # 5 % is within the cashier limit
    assert client.post("/api/sales/", small, format="json").status_code == 201


def test_offline_over_limit_discount_is_kept_and_flagged(
    api, cashier, till, stocked, django_capture_on_commit_callbacks
):
    with django_capture_on_commit_callbacks(execute=True):
        res = api(cashier).post(
            "/api/sales/", till.payload([(stocked, "10", "60")], discount="100", offline=True), format="json"
        )
    assert res.status_code == 201
    assert Sale.objects.get().discount_flag
    assert Notification.objects.filter(title__contains="Discount above limit").exists()


def test_old_price_is_accepted_but_flagged(api, cashier, till, stocked, django_capture_on_commit_callbacks):
    with django_capture_on_commit_callbacks(execute=True):
        res = api(cashier).post("/api/sales/", till.payload([(stocked, "1", "55")], offline=True), format="json")
    assert res.status_code == 201
    sale = Sale.objects.get()
    assert sale.price_flag and sale.items.get().expected_price == Decimal("60.00")
    assert Notification.objects.get(kind="price_mismatch").outlet_id == sale.outlet_id


def test_sale_on_someone_elses_shift_is_refused(api, manager, till, stocked):
    res = api(manager).post("/api/sales/", till.payload([(stocked, "1", "60")]), format="json")
    assert res.status_code == 400 and "belongs to" in res.json()["detail"]


def test_credit_sale_respects_limit(api, cashier, till, stocked):
    from customers.models import Customer

    ali = Customer.objects.create(name="Ali", code="BS-101", credit_limit=Decimal("200"))
    client = api(cashier)
    over = till.payload([(stocked, "4", "60")], customer=ali.id, payments=[{"method": "credit", "amount": "240.00"}])
    res = client.post("/api/sales/", over, format="json")
    assert res.status_code == 400 and res.json()["code"] == "credit_limit"
    ok = till.payload([(stocked, "3", "60")], customer=ali.id, payments=[{"method": "credit", "amount": "180.00"}])
    assert client.post("/api/sales/", ok, format="json").status_code == 201
    ali.refresh_from_db()
    assert ali.balance == Decimal("180.00")
    offline = till.payload(
        [(stocked, "1", "60")], customer=ali.id, offline=True, payments=[{"method": "credit", "amount": "60.00"}]
    )
    assert client.post("/api/sales/", offline, format="json").json()["code"] == "credit_offline"
    # Paying off credit reduces the balance and is not a sale.
    from customers.services import receive_payment

    receive_payment(actor=cashier, customer_id=ali.id, amount=Decimal("100"), method="cash")
    ali.refresh_from_db()
    assert ali.balance == Decimal("80.00") and Sale.objects.count() == 1


def test_sync_stores_refused_sale_for_review(api, cashier, till, stocked, shift):
    from sales.models import SyncIssue

    body = till.payload(
        [(stocked, "1", "60")], offline=True, payments=[{"method": "cash", "amount": "50.00"}], total="60.00"
    )
    res = api(cashier).post("/api/sales/sync/", body, format="json")
    assert res.status_code == 200 and res.json()["status"] == "review"
    assert SyncIssue.objects.get().receipt_no == body["receipt_no"]
    again = api(cashier).post("/api/sales/sync/", body, format="json").json()
    assert again["status"] == "review" and SyncIssue.objects.count() == 1
    good = till.payload([(stocked, "1", "60")], offline=True)
    assert api(cashier).post("/api/sales/sync/", good, format="json").json()["status"] == "synced"
    assert Notification.objects.filter(kind="sync_issue").count() == 1


def test_sale_from_another_user_waits_instead_of_review(api, manager, till, stocked):
    from sales.models import SyncIssue

    res = api(manager).post("/api/sales/sync/", till.payload([(stocked, "1", "60")], offline=True), format="json")
    assert res.status_code == 400 and res.json()["code"] == "wrong_user"
    assert SyncIssue.objects.count() == 0


def test_manager_retries_sale_into_closed_shift_and_dismisses(
    api, cashier, manager, cashier_shift_closer, till, stocked, shift
):
    from sales.models import SyncIssue

    late = till.payload([(stocked, "2", "60")], offline=True)
    cashier_shift_closer(shift)
    res = api(cashier).post("/api/sales/sync/", late, format="json")
    assert res.json()["status"] == "review"
    issue = SyncIssue.objects.get()
    assert api(cashier).post(f"/api/sync-issues/{issue.id}/retry/").status_code == 403
    res = api(manager).post(f"/api/sync-issues/{issue.id}/retry/")
    assert res.status_code == 200, res.content
    assert Sale.objects.get(receipt_no=late["receipt_no"]).total == Decimal("120.00")
    issue.refresh_from_db()
    assert issue.status == "accepted"
    # A sale with payments that do not add up can only be dismissed, with a note.
    bad = till.payload(
        [(stocked, "1", "60")], offline=True, payments=[{"method": "cash", "amount": "10.00"}], total="60.00"
    )
    api(cashier).post("/api/sales/sync/", bad, format="json")
    bad_issue = SyncIssue.objects.get(status="open")
    assert api(manager).post(f"/api/sync-issues/{bad_issue.id}/retry/").status_code == 400
    assert (
        api(manager).post(f"/api/sync-issues/{bad_issue.id}/dismiss/", {"note": ""}, format="json").status_code == 400
    )
    res = api(manager).post(
        f"/api/sync-issues/{bad_issue.id}/dismiss/", {"note": "Cashier paid the Rs 50 gap"}, format="json"
    )
    assert res.json()["status"] == "dismissed"
