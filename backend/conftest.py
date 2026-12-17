from __future__ import annotations

import uuid
from collections.abc import Callable
from decimal import Decimal
from typing import Any

import pytest
from django.utils import timezone
from rest_framework.test import APIClient

from core.models import BusinessSettings, Outlet, Role, Terminal, User
from sales import services
from sales.models import Shift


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


# --- Selling fixtures (shared by sales, reports and core tests) ------------------------------


@pytest.fixture
def open_shift(outlet: Any) -> Callable[..., Any]:
    def _open(user: Any, terminal: Any, cash: str = "1000") -> Any:
        return services.open_shift(user=user, terminal=terminal, opening_cash=Decimal(cash))

    return _open


@pytest.fixture
def shift(open_shift: Any, cashier: Any, manager: Any, terminal: Any) -> Any:
    # manager exists so tests can approve with the manager's PIN
    return open_shift(cashier, terminal)


class Till:
    """Builds sale payloads the way a terminal does (sequence per terminal)."""

    def __init__(self, shift: Shift) -> None:
        self.shift = shift
        self.seq = shift.start_sequence - 1

    def payload(
        self,
        items: list[tuple[Any, str, str]],
        *,
        payments: list[dict[str, str]] | None = None,
        discount: str = "0",
        total: str | None = None,
        **extra: Any,
    ) -> dict[str, Any]:
        self.seq += 1
        lines = [{"product": p.id, "quantity": q, "unit_price": price, "discount": "0"} for p, q, price in items]
        if total is None:
            from sales.totals import LineIn, compute

            t = compute([LineIn(Decimal(q), Decimal(pr)) for _, q, pr in items], Decimal(discount), Decimal("0"))
            total = str(t.total)
        return {
            "id": str(uuid.uuid4()),
            "terminal": self.shift.terminal_id,
            "shift": str(self.shift.id),
            "sequence": self.seq,
            "receipt_no": f"{self.shift.terminal.code}-{self.seq:06d}",
            "sold_at": timezone.now().isoformat(),
            "items": lines,
            "cart_discount": discount,
            "total": total,
            "payments": payments or [{"method": "cash", "amount": total}],
            **extra,
        }


@pytest.fixture
def till(shift: Any) -> Till:
    return Till(shift)


@pytest.fixture
def stocked(make_product: Any, buy: Any) -> Any:
    """Juice bought 100 @ 40 then 50 @ 46: 150 in stock at average 42."""
    juice = make_product("Juice", "60", barcode="0001")
    buy(juice, "100", "40")
    buy(juice, "50", "46")
    return juice


@pytest.fixture
def cashier_shift_closer(manager: Any) -> Callable[[Any], Any]:
    """Manager closes a shift from the back office (no knowledge of the terminal's sequence)."""

    def _close(shift: Any) -> Any:
        return services.close_shift(user=manager, shift=shift, denominations={}, last_sequence_seen=0)

    return _close
