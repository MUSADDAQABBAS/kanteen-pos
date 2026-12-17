"""Stock engine. Every change to stock goes through ``apply_movement`` inside a transaction,
after the affected StockLevel rows were locked with ``lock_levels`` (always in the same order)."""

from __future__ import annotations

import datetime as dt
from collections.abc import Iterable
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

from catalogue.models import Product, ProductType
from core import audit
from core.exceptions import BusinessError
from core.models import Notification, NotificationKind, NotificationLevel, Outlet, User

from .models import MovementKind, Production, StockLevel, StockMovement

Q2 = Decimal("0.01")
Q3 = Decimal("0.001")
Q4 = Decimal("0.0001")
ZERO = Decimal("0")


def money(x: Decimal) -> Decimal:
    return x.quantize(Q2, rounding=ROUND_HALF_UP)


def q3(x: Decimal) -> Decimal:
    return x.quantize(Q3, rounding=ROUND_HALF_UP)


def q4(x: Decimal) -> Decimal:
    return x.quantize(Q4, rounding=ROUND_HALF_UP)


def weighted_average(old_qty: Decimal, old_avg: Decimal, in_qty: Decimal, in_cost: Decimal) -> Decimal:
    """New average cost after receiving ``in_qty`` at ``in_cost``.

    If the old quantity is zero or negative, the new average is simply the incoming cost.
    """
    if in_qty <= 0:
        raise ValueError("in_qty must be positive")
    if old_qty <= 0:
        return q4(in_cost)
    return q4((old_qty * old_avg + in_qty * in_cost) / (old_qty + in_qty))


def lock_levels(outlet_id: int, product_ids: Iterable[int]) -> dict[int, StockLevel]:
    """Create missing stock rows, then lock them in product-id order (deadlock-free)."""
    ids = sorted(set(product_ids))
    if not ids:
        return {}
    StockLevel.objects.bulk_create(
        [StockLevel(outlet_id=outlet_id, product_id=pid) for pid in ids], ignore_conflicts=True
    )
    rows = StockLevel.objects.select_for_update().filter(outlet_id=outlet_id, product_id__in=ids).order_by("product_id")
    return {row.product_id: row for row in rows}


def lock_levels_multi(pairs: Iterable[tuple[int, int]]) -> dict[tuple[int, int], StockLevel]:
    """Lock (outlet_id, product_id) rows across outlets, ordered by outlet then product."""
    keys = sorted(set(pairs))
    StockLevel.objects.bulk_create([StockLevel(outlet_id=o, product_id=p) for o, p in keys], ignore_conflicts=True)
    out: dict[tuple[int, int], StockLevel] = {}
    for outlet_id in sorted({o for o, _ in keys}):
        pids = [p for o, p in keys if o == outlet_id]
        rows = (
            StockLevel.objects.select_for_update()
            .filter(outlet_id=outlet_id, product_id__in=pids)
            .order_by("product_id")
        )
        out.update({(outlet_id, r.product_id): r for r in rows})
    return out


@dataclass(frozen=True)
class Ref:
    type: str = ""
    id: str = ""


def apply_movement(
    level: StockLevel,
    *,
    kind: str,
    quantity: Decimal,
    unit_cost: Decimal | None = None,
    user: User | None,
    ref: Ref = Ref(),
    reason: str = "",
) -> StockMovement:
    """Change a locked stock row and write the matching movement.

    Incoming stock (positive quantity) updates the weighted average using ``unit_cost``
    (or the current average when not given). Outgoing stock leaves at ``unit_cost`` if given,
    otherwise at the current average cost.
    """
    quantity = q3(quantity)
    if quantity == 0:
        raise BusinessError("Quantity cannot be zero.")
    cost = q4(unit_cost) if unit_cost is not None else level.avg_cost
    if cost < 0:
        raise BusinessError("Cost cannot be negative.")
    if quantity > 0:
        level.avg_cost = weighted_average(level.quantity, level.avg_cost, quantity, cost)
    level.quantity = level.quantity + quantity
    went_negative = level.quantity < 0
    if went_negative:
        level.needs_count = True
    level.save(update_fields=["quantity", "avg_cost", "needs_count", "updated_at"])
    movement = StockMovement.objects.create(
        product_id=level.product_id,
        outlet_id=level.outlet_id,
        kind=kind,
        quantity=quantity,
        unit_cost=cost,
        value=money(quantity * cost),
        balance_after=level.quantity,
        avg_cost_after=level.avg_cost,
        reason=reason[:255],
        reference_type=ref.type,
        reference_id=str(ref.id),
        user=user if user is not None and user.pk else None,
    )
    if went_negative:
        transaction.on_commit(lambda: flag_negative(level.outlet_id, level.product_id))
    return movement


def flag_negative(outlet_id: int, product_id: int) -> None:
    product = Product.objects.filter(pk=product_id).only("name").first()
    if product is None:
        return
    Notification.objects.update_or_create(
        dedupe_key=f"negative:{outlet_id}:{product_id}",
        defaults={
            "kind": NotificationKind.NEGATIVE_STOCK,
            "level": NotificationLevel.WARNING,
            "outlet_id": outlet_id,
            "title": f"{product.name}: stock below zero",
            "message": "More was sold than the system had. Count this item and correct the stock.",
            "link": f"/stock?product={product_id}&outlet={outlet_id}",
            "resolved_at": None,
        },
    )


def resolve_negative(outlet_id: int, product_id: int) -> None:
    Notification.objects.filter(dedupe_key=f"negative:{outlet_id}:{product_id}", resolved_at__isnull=True).update(
        resolved_at=timezone.now()
    )


# --- Manual stock operations -------------------------------------------------------------

ADJUST_KINDS = {
    MovementKind.OPENING: "Opening stock",
    MovementKind.ADJUSTMENT: "Adjustment",
    MovementKind.WASTE: "Waste",
    MovementKind.USAGE: "Ingredient usage",
}


@transaction.atomic
def adjust_stock(
    *,
    actor: User,
    outlet: Outlet,
    product: Product,
    kind: str,
    quantity: Decimal,
    reason: str,
    unit_cost: Decimal | None = None,
    request: Any = None,
) -> StockMovement:
    """Opening stock, adjustment (+/-), waste (removes) or ingredient usage (removes)."""
    if kind not in ADJUST_KINDS:
        raise BusinessError("Unknown adjustment type.")
    if not product.track_stock:
        raise BusinessError(f"{product.name} does not track stock.")
    if not reason.strip():
        raise BusinessError("Give a reason for the stock change.")
    if kind == MovementKind.USAGE and product.product_type != ProductType.INGREDIENT:
        raise BusinessError("Usage can only be recorded for ingredients.")
    signed = quantity
    if kind in (MovementKind.WASTE, MovementKind.USAGE):
        if quantity <= 0:
            raise BusinessError("Enter how many were removed as a positive number.")
        signed = -quantity
        unit_cost = None  # leaves at average cost
    elif kind == MovementKind.OPENING:
        if quantity <= 0:
            raise BusinessError("Opening stock must be a positive quantity.")
        if unit_cost is None:
            raise BusinessError("Give the cost per unit for opening stock.")
    elif quantity < 0:
        unit_cost = None
    level = lock_levels(outlet.pk, [product.pk])[product.pk]
    before = {"quantity": level.quantity, "avg_cost": level.avg_cost}
    movement = apply_movement(
        level, kind=kind, quantity=signed, unit_cost=unit_cost, user=actor, ref=Ref("manual", ""), reason=reason
    )
    audit.record(
        f"stock_{kind}",
        user=actor,
        entity=product,
        outlet=outlet,
        old=before,
        new={"quantity": level.quantity, "avg_cost": level.avg_cost, "change": signed, "reason": reason},
        request=request,
    )
    return movement


@transaction.atomic
def record_production(
    *, actor: User, outlet: Outlet, business_date: dt.date, items: list[tuple[Product, Decimal]], request: Any = None
) -> list[Production]:
    """'Quantity prepared' for prepared items that track stock; enters stock at the estimated cost."""
    out: list[Production] = []
    levels = lock_levels(outlet.pk, [p.pk for p, _ in items])
    for product, qty in items:
        if product.product_type != ProductType.PREPARED or not product.track_stock:
            raise BusinessError(f"{product.name} is not a prepared item with stock tracking.")
        if qty <= 0:
            raise BusinessError("Prepared quantity must be positive.")
        prod = Production.objects.create(
            outlet=outlet,
            product=product,
            quantity=q3(qty),
            unit_cost=product.cost_price,
            business_date=business_date,
            created_by=actor,
        )
        apply_movement(
            levels[product.pk],
            kind=MovementKind.PRODUCTION,
            quantity=qty,
            unit_cost=product.cost_price,
            user=actor,
            ref=Ref("production", str(prod.pk)),
            reason=f"Prepared on {business_date:%d %b %Y}",
        )
        out.append(prod)
    audit.record(
        "production_recorded",
        user=actor,
        entity_type="production",
        label=f"{len(items)} item(s) on {business_date}",
        outlet=outlet,
        new={"items": [{"product": p.name, "quantity": q} for p, q in items]},
        request=request,
    )
    return out


def verify_stock() -> list[dict[str, Any]]:
    """Rows where the stock level differs from the sum of its movements (should be empty)."""
    sums = {
        (r["outlet_id"], r["product_id"]): r["total"]
        for r in StockMovement.objects.values("outlet_id", "product_id").annotate(total=Sum("quantity"))
    }
    problems: list[dict[str, Any]] = []
    seen: set[tuple[int, int]] = set()
    for level in StockLevel.objects.all().only("outlet_id", "product_id", "quantity").iterator():
        key = (level.outlet_id, level.product_id)
        seen.add(key)
        expected = sums.get(key) or ZERO
        if level.quantity != expected:
            problems.append({"outlet": key[0], "product": key[1], "level": level.quantity, "movements": expected})
    for key, total in sums.items():
        if key not in seen:
            problems.append({"outlet": key[0], "product": key[1], "level": None, "movements": total})
    return problems
