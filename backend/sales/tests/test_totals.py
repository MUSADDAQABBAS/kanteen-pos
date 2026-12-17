from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from sales.totals import LineIn, TotalsError, allocate, compute, prorate

CASES = json.loads((Path(__file__).parent / "totals_cases.json").read_text())


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_shared_cases(case):
    lines = [LineIn(Decimal(x["quantity"]), Decimal(x["unit_price"]), Decimal(x["discount"])) for x in case["lines"]]
    t = compute(lines, Decimal(case["cart_discount"]), Decimal(case["tax_rate"]))
    exp = case["expect"]
    assert tuple(f"{v:.2f}" for v in (t.subtotal, t.discount_total, t.tax_total, t.total)) == (
        exp["subtotal"],
        exp["discount_total"],
        exp["tax_total"],
        exp["total"],
    )
    for got, want in zip(t.lines, exp["lines"], strict=True):
        assert (f"{got.cart_share:.2f}", f"{got.tax:.2f}", f"{got.total:.2f}") == (
            want["cart_share"],
            want["tax"],
            want["total"],
        )


money = st.decimals(min_value=Decimal("0"), max_value=Decimal("5000"), places=2)
qty = st.decimals(min_value=Decimal("0.001"), max_value=Decimal("50"), places=3)


@settings(max_examples=300, deadline=None)
@given(
    st.lists(st.tuples(qty, money), min_size=1, max_size=12),
    st.integers(0, 100),
    st.sampled_from(["0", "5", "16", "17"]),
)
def test_required_9_discount_split_always_adds_up(items, pct, rate):
    """Required test 9 (part 1): any cart discount spreads exactly across the items."""
    lines = [LineIn(q, p) for q, p in items]
    gross = compute(lines, Decimal("0"), Decimal(rate)).total
    disc = (gross * pct / 100).quantize(Decimal("0.01"))
    t = compute(lines, disc, Decimal(rate))
    assert sum(x.cart_share for x in t.lines) == disc
    assert t.total == gross - disc
    assert sum(x.total for x in t.lines) == t.total
    assert all(x.total >= 0 and x.cart_share <= x.subtotal for x in t.lines)
    assert t.subtotal - t.discount_total == t.total


@given(st.lists(st.integers(0, 100000), min_size=1, max_size=20), st.integers(0, 10**6))
def test_allocate_is_exact(weights, amount):
    w = [Decimal(x) / 100 for x in weights]
    a = min(Decimal(amount) / 100, sum(w))
    parts = allocate(a, w)
    assert sum(parts) == a
    assert all(p <= wi for p, wi in zip(parts, w, strict=True))


def test_errors():
    with pytest.raises(TotalsError):
        compute([], Decimal("0"), Decimal("0"))
    with pytest.raises(TotalsError):
        compute([LineIn(Decimal("1"), Decimal("10"))], Decimal("11"), Decimal("0"))
    with pytest.raises(TotalsError):
        compute([LineIn(Decimal("1"), Decimal("10"), Decimal("11"))], Decimal("0"), Decimal("0"))


def test_prorate_partial_refunds_add_up():
    total, qty = Decimal("100.00"), Decimal("3")
    a = prorate(total, Decimal("1"), qty, Decimal("0"), Decimal("0"))
    b = prorate(total, Decimal("1"), qty, Decimal("1"), a)
    c = prorate(total, Decimal("1"), qty, Decimal("2"), a + b)
    assert (a, b, c) == (Decimal("33.33"), Decimal("33.33"), Decimal("33.34"))
    assert prorate(Decimal("600"), Decimal("2"), Decimal("10"), Decimal("0"), Decimal("0")) == Decimal("120.00")
