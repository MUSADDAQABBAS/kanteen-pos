from __future__ import annotations

import uuid
from collections.abc import Callable
from decimal import Decimal
from typing import Any

import pytest
from django.utils import timezone

from sales import services
from sales.models import Shift


@pytest.fixture
def open_shift(outlet: Any) -> Callable[..., Shift]:
    def _open(user: Any, terminal: Any, cash: str = "1000") -> Shift:
        return services.open_shift(user=user, terminal=terminal, opening_cash=Decimal(cash))

    return _open


@pytest.fixture
def shift(open_shift: Any, cashier: Any, manager: Any, terminal: Any) -> Shift:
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
def till(shift: Shift) -> Till:
    return Till(shift)


@pytest.fixture
def stocked(make_product: Any, buy: Any) -> Any:
    """Juice bought 100 @ 40 then 50 @ 46: 150 in stock at average 42."""
    juice = make_product("Juice", "60", barcode="0001")
    buy(juice, "100", "40")
    buy(juice, "50", "46")
    return juice


@pytest.fixture
def cashier_shift_closer(manager: Any) -> Callable[[Shift], Shift]:
    """Manager closes a shift from the back office (no knowledge of the terminal's sequence)."""

    def _close(shift: Shift) -> Shift:
        return services.close_shift(user=manager, shift=shift, denominations={}, last_sequence_seen=0)

    return _close
