from __future__ import annotations

from collections.abc import Callable
from typing import Any

import pytest
from rest_framework.test import APIClient

from core.models import BusinessSettings, Outlet, Role, Terminal, User


@pytest.fixture(autouse=True)
def _clear_cache() -> Any:
    from django.core.cache import cache

    cache.clear()
    yield
    cache.clear()


@pytest.fixture
def outlet(db: Any) -> Outlet:
    return Outlet.objects.create(code="MAIN", name="Main Block Outlet")


@pytest.fixture
def other_outlet(db: Any) -> Outlet:
    return Outlet.objects.create(code="SCI", name="Science Block Outlet")


@pytest.fixture
def terminal(outlet: Outlet) -> Terminal:
    return Terminal.objects.create(outlet=outlet, code="M1", name="Main counter")


@pytest.fixture
def terminal2(outlet: Outlet) -> Terminal:
    return Terminal.objects.create(outlet=outlet, code="M2", name="Second counter")


@pytest.fixture
def make_user(db: Any) -> Callable[..., User]:
    def _make(
        role: str = Role.CASHIER,
        outlets: list[Outlet] | None = None,
        username: str | None = None,
        pin: str | None = None,
    ) -> User:
        username = username or f"{role}{User.objects.count() + 1}"
        user = User(username=username, role=role, display_name=username.title())
        user.set_password("Str0ng-pass!")
        if pin:
            user.set_pin(pin)
        user.save()
        if outlets:
            user.outlets.set(outlets)
        return user

    return _make


@pytest.fixture
def owner(make_user: Callable[..., User]) -> User:
    return make_user(Role.OWNER, username="owner", pin="9999")


@pytest.fixture
def manager(make_user: Callable[..., User], outlet: Outlet) -> User:
    return make_user(Role.MANAGER, [outlet], username="manager", pin="1234")


@pytest.fixture
def cashier(make_user: Callable[..., User], outlet: Outlet) -> User:
    return make_user(Role.CASHIER, [outlet], username="cashier")


@pytest.fixture
def settings_obj(db: Any) -> BusinessSettings:
    return BusinessSettings.load()


def client_for(user: User | None) -> APIClient:
    client = APIClient()
    if user is not None:
        client.force_authenticate(user)
    return client


@pytest.fixture
def api() -> Callable[[User | None], APIClient]:
    return client_for


# --- Catalogue / stock fixtures --------------------------------------------------------


@pytest.fixture
def unit(db: Any) -> Any:
    from catalogue.models import Unit

    return Unit.objects.get_or_create(symbol="pcs", defaults={"name": "Pieces"})[0]


@pytest.fixture
def category(db: Any) -> Any:
    from catalogue.models import Category

    return Category.objects.get_or_create(name="Drinks")[0]


@pytest.fixture
def make_product(unit: Any, category: Any) -> Callable[..., Any]:
    from decimal import Decimal

    from catalogue.models import Product, ProductBarcode

    def _make(
        name: str = "Juice",
        price: str = "60",
        cost: str = "0",
        ptype: str = "packaged",
        barcode: str | None = None,
        track_stock: bool = True,
    ) -> Any:
        p = Product.objects.create(
            name=name,
            sale_price=Decimal(price),
            cost_price=Decimal(cost),
            product_type=ptype,
            unit=unit,
            category=category,
            track_stock=track_stock,
        )
        if barcode:
            ProductBarcode.objects.create(product=p, code=barcode)
        return p

    return _make


@pytest.fixture
def supplier(db: Any) -> Any:
    from purchasing.models import Supplier

    return Supplier.objects.create(name="Shan Distributors")


@pytest.fixture
def buy(owner: User, outlet: Outlet, supplier: Any) -> Callable[..., Any]:
    """Receive a purchase: buy(product, qty, cost)."""
    import datetime as dt
    from decimal import Decimal

    from purchasing.services import PurchaseLine, create_purchase

    def _buy(product: Any, qty: str, cost: str, at: Outlet | None = None, **kw: Any) -> Any:
        return create_purchase(
            actor=owner,
            outlet=at or outlet,
            supplier=supplier,
            purchase_date=dt.date.today(),
            lines=[PurchaseLine(product=product, quantity=Decimal(qty), unit_cost=Decimal(cost), **kw)],
        )

    return _buy
