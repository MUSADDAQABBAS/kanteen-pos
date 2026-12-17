from __future__ import annotations

import datetime as dt
from decimal import Decimal

import pytest
from asgiref.sync import async_to_sync
from channels.testing import WebsocketCommunicator

from core.models import Notification, Role
from inventory.models import StockLevel, StockMovement
from inventory.tasks import expiry_alerts, stock_alerts

pytestmark = pytest.mark.django_db


def level(p, o):
    return StockLevel.objects.get(product=p, outlet=o)


def test_dashboard_today(api, owner, manager, cashier, till, shift, outlet, make_product, buy, settings_obj):
    juice = make_product("Juice", "60")
    juice.reorder_level = Decimal("50")
    juice.save()
    buy(juice, "40", "40")
    api(cashier).post("/api/sales/", till.payload([(juice, "3", "60")]), format="json")
    data = api(owner).get("/api/dashboard/").json()
    assert (data["sales_total"], data["sales_count"], data["average_sale"]) == ("180.00", 1, "180.00")
    assert data["gross_profit"] == "60.00"
    assert data["low_stock_count"] == 1 and data["low_stock"][0]["product"] == "Juice"
    assert data["open_shifts"][0]["user"] == cashier.name
    assert data["top_items"][0]["name"] == "Juice"
    settings_obj.manager_can_see_cost = False
    settings_obj.save()
    assert "gross_profit" not in api(manager).get("/api/dashboard/").json()
    assert api(cashier).get("/api/dashboard/").status_code == 403


def test_count_posts_differences_and_clears_flag(api, manager, outlet, make_product, buy):
    juice = make_product("Juice", "60")
    flour = make_product("Flour", "0", ptype="ingredient")
    buy(juice, "20", "40")
    buy(flour, "10", "100")
    lv = level(juice, outlet)
    lv.needs_count = True
    lv.save()
    client = api(manager)
    count = client.post("/api/stock/counts/", {"outlet": outlet.id, "note": "Month end"}, format="json").json()
    res = client.put(
        f"/api/stock/counts/{count['id']}/lines/",
        {"lines": [{"product": juice.id, "quantity": "18"}, {"product": flour.id, "quantity": "7.5"}]},
        format="json",
    )
    assert res.status_code == 200, res.content
    assert all(r["expected_quantity"] is None for r in res.json())  # blind count
    assert client.post(f"/api/stock/counts/{count['id']}/post/").json()["status"] == "posted"
    assert (level(juice, outlet).quantity, level(juice, outlet).needs_count) == (Decimal("18"), False)
    shortfall = StockMovement.objects.get(product=juice, kind="count")
    assert shortfall.value == Decimal("-80.00")
    assert StockMovement.objects.get(product=flour, kind="usage").quantity == Decimal("-2.5")  # ingredients: usage
    lines = client.get(f"/api/stock/counts/{count['id']}/lines/").json()
    assert {r["product_name"]: r["difference"] for r in lines} == {"Juice": "-2.000", "Flour": "-2.500"}
    assert client.post(f"/api/stock/counts/{count['id']}/post/").status_code == 400


def test_transfer_moves_stock_at_source_cost(api, owner, manager, outlet, other_outlet, make_product, buy):
    juice = make_product("Juice", "60")
    buy(juice, "10", "40")
    body = {"from_outlet": outlet.id, "to_outlet": other_outlet.id, "lines": [{"product": juice.id, "quantity": "4"}]}
    assert api(manager).post("/api/stock/transfers/", body, format="json").status_code == 404  # no access to target
    res = api(owner).post("/api/stock/transfers/", body, format="json")
    assert res.status_code == 201, res.content
    assert level(juice, outlet).quantity == Decimal("6")
    dest = level(juice, other_outlet)
    assert (dest.quantity, dest.avg_cost) == (Decimal("4"), Decimal("40"))
    assert api(manager).get("/api/stock/transfers/").json()["count"] == 1


def test_low_stock_alert_opens_and_resolves(outlet, make_product, buy):
    juice = make_product("Juice", "60")
    juice.reorder_level = Decimal("10")
    juice.save()
    buy(juice, "5", "40")
    assert stock_alerts() == 1 and stock_alerts() == 1
    note = Notification.objects.get(kind="low_stock")
    assert note.resolved_at is None and "5 left" in note.title
    buy(juice, "20", "40")
    stock_alerts()
    note.refresh_from_db()
    assert note.resolved_at is not None


def test_expiry_alert_only_when_stock_held(outlet, make_product, buy):
    juice = make_product("Juice", "60")
    buy(juice, "5", "40", expiry_date=dt.date.today() + dt.timedelta(days=3))
    assert expiry_alerts() == 1 and expiry_alerts() == 0
    assert "expires" in Notification.objects.get(kind="expiry").title


@pytest.mark.django_db(transaction=True)
def test_live_websocket_requires_manager_and_receives_sales(make_user, outlet):
    from channels.layers import get_channel_layer

    from core.consumers import LiveConsumer, outlet_group

    cashier = make_user(Role.CASHIER, [outlet], username="ws_cashier")
    manager = make_user(Role.MANAGER, [outlet], username="ws_manager")

    async def scenario():
        refused = WebsocketCommunicator(LiveConsumer.as_asgi(), "/ws/live/")
        refused.scope["user"] = cashier
        connected, _ = await refused.connect()
        assert not connected
        comm = WebsocketCommunicator(LiveConsumer.as_asgi(), "/ws/live/")
        comm.scope["user"] = manager
        connected, _ = await comm.connect()
        assert connected
        await get_channel_layer().group_send(
            outlet_group(outlet.id), {"type": "live.event", "payload": {"type": "sale", "receipt_no": "M1-000001"}}
        )
        msg = await comm.receive_json_from(timeout=3)
        await comm.disconnect()
        return msg

    assert async_to_sync(scenario)()["receipt_no"] == "M1-000001"
