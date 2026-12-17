"""Lists must not run one query per row (N+1)."""

from __future__ import annotations

from decimal import Decimal

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

pytestmark = pytest.mark.django_db

ENDPOINTS = [
    "/api/products/?outlet={outlet}",
    "/api/sales/",
    "/api/stock/movements/",
    "/api/purchases/",
    "/api/suppliers/",
    "/api/shifts/",
    "/api/customers/",
    "/api/expenses/",
    "/api/audit-log/",
]


def count_queries(client, url):
    with CaptureQueriesContext(connection) as ctx:
        res = client.get(url)
        assert res.status_code == 200, (url, res.content[:200])
    return len(ctx.captured_queries)


def make_rows(n, owner, outlet, make_product, buy, shift, till):
    from sales import services
    from sales.serializers import SaleInput

    for i in range(n):
        p = make_product(f"Item {i}-{make_rows.counter}", "50", barcode=f"bc{i}-{make_rows.counter}")
        make_rows.counter += 1
        buy(p, "5", "20")
        ser = SaleInput(data=till.payload([(p, "1", "50")]))
        ser.is_valid(raise_exception=True)
        services.complete_sale(user=shift.user, data=ser.to_sale_in({}))


make_rows.counter = 0


@pytest.mark.parametrize("url", ENDPOINTS)
def test_list_queries_do_not_grow_with_rows(url, api, owner, outlet, make_product, buy, cashier, manager):
    from conftest import Till
    from sales import services

    shift = services.open_shift(
        user=cashier,
        terminal=__import__("core.models", fromlist=["Terminal"]).Terminal.objects.create(
            outlet=outlet, code="Q1", name="q"
        ),
        opening_cash=Decimal("0"),
    )
    till = Till(shift)
    client = api(owner)
    make_rows(2, owner, outlet, make_product, buy, shift, till)
    few = count_queries(client, url.format(outlet=outlet.id))
    make_rows(12, owner, outlet, make_product, buy, shift, till)
    many = count_queries(client, url.format(outlet=outlet.id))
    assert many <= few, f"{url}: {few} queries for few rows, {many} for many"
