"""Required test 5: two terminals sell the same product at the same moment."""

from __future__ import annotations

import threading
import uuid
from decimal import Decimal

import pytest
from django.db import connection
from django.utils import timezone

from inventory.models import StockLevel
from sales import services
from sales.models import Sale
from sales.services import ItemIn, PaymentIn, SaleIn

pytestmark = pytest.mark.django_db(transaction=True)


def test_required_5_two_terminals_same_product(make_user, outlet, terminal, terminal2, make_product, buy):
    juice = make_product("Juice", "60")
    buy(juice, "100", "40")
    a = make_user("cashier", [outlet], username="a")
    b = make_user("cashier", [outlet], username="b")
    shifts = {
        a: services.open_shift(user=a, terminal=terminal, opening_cash=Decimal("0")),
        b: services.open_shift(user=b, terminal=terminal2, opening_cash=Decimal("0")),
    }
    per_terminal = 15
    barrier = threading.Barrier(2)
    errors: list[BaseException] = []

    def run(user):
        shift = shifts[user]
        try:
            barrier.wait()
            for seq in range(1, per_terminal + 1):
                services.complete_sale(
                    user=user,
                    data=SaleIn(
                        id=uuid.uuid4(),
                        terminal=shift.terminal_id,
                        shift=shift.id,
                        sequence=seq,
                        receipt_no=f"{shift.terminal.code}-{seq:06d}",
                        sold_at=timezone.now(),
                        items=[ItemIn(product=juice.id, quantity=Decimal("2"), unit_price=Decimal("60"))],
                        payments=[PaymentIn(method="cash", amount=Decimal("120"))],
                    ),
                )
        except BaseException as exc:  # noqa: BLE001
            errors.append(exc)
        finally:
            connection.close()

    threads = [threading.Thread(target=run, args=(u,)) for u in (a, b)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert not errors, errors
    assert Sale.objects.count() == 2 * per_terminal
    assert StockLevel.objects.get(product=juice, outlet=outlet).quantity == Decimal("100") - 2 * 2 * per_terminal
    from inventory.services import verify_stock

    assert verify_stock() == []


def test_same_sale_sent_concurrently_creates_one(make_user, outlet, terminal, make_product, buy):
    juice = make_product("Juice", "60")
    buy(juice, "10", "40")
    a = make_user("cashier", [outlet], username="a")
    shift = services.open_shift(user=a, terminal=terminal, opening_cash=Decimal("0"))
    sale_id = uuid.uuid4()
    barrier = threading.Barrier(3)
    results: list[object] = []

    def run():
        try:
            barrier.wait()
            results.append(
                services.complete_sale(
                    user=a,
                    data=SaleIn(
                        id=sale_id,
                        terminal=terminal.id,
                        shift=shift.id,
                        sequence=1,
                        receipt_no="M1-000001",
                        sold_at=timezone.now(),
                        items=[ItemIn(product=juice.id, quantity=Decimal("1"), unit_price=Decimal("60"))],
                        payments=[PaymentIn(method="cash", amount=Decimal("60"))],
                    ),
                )[1]
            )
        except BaseException as exc:  # noqa: BLE001
            results.append(exc)
        finally:
            connection.close()

    threads = [threading.Thread(target=run) for _ in range(3)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(map(str, results)) == ["False", "False", "True"]
    assert Sale.objects.count() == 1
    assert StockLevel.objects.get(product=juice, outlet=outlet).quantity == Decimal("9")
