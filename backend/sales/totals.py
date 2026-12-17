"""Sale arithmetic. Mirrored exactly in frontend/src/pos/totals.ts and tested against the same
cases (sales/tests/totals_cases.json), so the terminal and the server always agree to the paisa."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from decimal import ROUND_DOWN, ROUND_HALF_UP, Decimal

Q2 = Decimal("0.01")
Q3 = Decimal("0.001")
ZERO = Decimal("0")
HUNDRED = Decimal("100")


def money(x: Decimal) -> Decimal:
    return x.quantize(Q2, rounding=ROUND_HALF_UP)


@dataclass(frozen=True)
class LineIn:
    quantity: Decimal
    unit_price: Decimal
    discount: Decimal = ZERO  # line discount in Rs


@dataclass(frozen=True)
class LineOut:
    subtotal: Decimal
    line_discount: Decimal
    cart_share: Decimal
    tax: Decimal
    total: Decimal


@dataclass(frozen=True)
class Totals:
    lines: list[LineOut]
    subtotal: Decimal
    discount_total: Decimal
    tax_total: Decimal
    total: Decimal

    @property
    def discount_pct(self) -> Decimal:
        return ZERO if self.subtotal == 0 else (self.discount_total * HUNDRED / self.subtotal)


class TotalsError(ValueError):
    pass


def allocate(amount: Decimal, weights: Sequence[Decimal]) -> list[Decimal]:
    """Split ``amount`` across ``weights`` in proportion, in whole paisa, summing exactly.

    Largest-remainder method; ties go to the earlier line. No share exceeds its weight.
    """
    paisa = int((amount * HUNDRED).to_integral_value())
    w = [int((x * HUNDRED).to_integral_value()) for x in weights]
    total_w = sum(w)
    if paisa == 0 or total_w == 0:
        return [ZERO for _ in weights]
    if paisa > total_w:
        raise TotalsError("Discount is larger than the sale.")
    base = [paisa * wi // total_w for wi in w]
    rema = [paisa * wi % total_w for wi in w]
    left = paisa - sum(base)
    order = sorted(range(len(w)), key=lambda i: (-rema[i], i))
    for i in order[:left]:
        base[i] += 1
    return [Decimal(b) / HUNDRED for b in base]


def compute(lines: Sequence[LineIn], cart_discount: Decimal, tax_rate: Decimal) -> Totals:
    if not lines:
        raise TotalsError("The sale has no items.")
    if cart_discount < 0:
        raise TotalsError("Discount cannot be negative.")
    subtotals: list[Decimal] = []
    nets: list[Decimal] = []
    for line in lines:
        if line.quantity <= 0:
            raise TotalsError("Quantity must be more than zero.")
        if line.unit_price < 0:
            raise TotalsError("Price cannot be negative.")
        sub = money(line.quantity.quantize(Q3, rounding=ROUND_HALF_UP) * line.unit_price)
        disc = money(line.discount)
        if disc < 0 or disc > sub:
            raise TotalsError("A line discount is larger than the line.")
        subtotals.append(sub)
        nets.append(sub - disc)
    shares = allocate(money(cart_discount), nets)
    out: list[LineOut] = []
    for line, sub, net, share in zip(lines, subtotals, nets, shares, strict=True):
        total = net - share
        tax = money(total * tax_rate / (HUNDRED + tax_rate)) if tax_rate else ZERO
        out.append(LineOut(subtotal=sub, line_discount=money(line.discount), cart_share=share, tax=tax, total=total))
    subtotal = sum((x.subtotal for x in out), ZERO)
    total = sum((x.total for x in out), ZERO)
    return Totals(
        lines=out,
        subtotal=subtotal,
        discount_total=subtotal - total,
        tax_total=sum((x.tax for x in out), ZERO),
        total=total,
    )


def prorate(total: Decimal, part: Decimal, quantity: Decimal, done_qty: Decimal, done_amount: Decimal) -> Decimal:
    """Money for refunding ``part`` units of a line of ``quantity`` units worth ``total``.

    ``done_qty``/``done_amount`` were refunded before. Partial refunds round down; the refund that
    returns the last unit gets exactly what is left, so all refunds of a line add up to ``total``.
    """
    if done_qty + part >= quantity:
        return total - done_amount
    share = (total * part / quantity).quantize(Q2, rounding=ROUND_DOWN)
    return min(share, total - done_amount)
