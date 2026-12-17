"""Selling: shifts, completing sales (idempotent), voids and refunds.

Every money-changing operation runs in one transaction. Stock rows are locked in product-id
order through ``inventory.services.lock_levels`` so concurrent terminals never deadlock.
"""

from __future__ import annotations

import datetime as dt
import uuid
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any

import structlog
from django.db import IntegrityError, transaction
from django.db.models import Max, Sum
from django.utils import timezone

from catalogue.models import Product, ProductType
from catalogue.services import effective_price
from core import audit
from core.access import outlet_ids, require_outlet
from core.exceptions import BusinessError, ConflictError
from core.models import BusinessSettings, Notification, NotificationKind, NotificationLevel, Role, Terminal, User
from core.services import verify_approval
from customers.models import CreditEntry, Customer
from customers.services import check_credit, lock_customer, post_entry
from inventory.models import MovementKind
from inventory.services import Ref, apply_movement, lock_levels, money, q3

from .models import (
    REFERENCE_METHODS,
    CashMovement,
    Payment,
    PaymentMethod,
    Refund,
    RefundItem,
    Sale,
    SaleItem,
    Shift,
    SyncIssue,
)
from .totals import LineIn, TotalsError, compute, prorate

log = structlog.get_logger("sales")
ZERO = Decimal("0")


def receipt_number(terminal: Terminal, sequence: int) -> str:
    return f"{terminal.code}-{sequence:06d}"


def last_sequence(terminal: Terminal) -> int:
    a = Sale.objects.filter(terminal=terminal).aggregate(m=Max("sequence"))["m"] or 0
    b = SyncIssue.objects.filter(terminal=terminal).aggregate(m=Max("sequence"))["m"] or 0
    return max(a, b)


# --- Shifts ---------------------------------------------------------------------------------


@transaction.atomic
def open_shift(*, user: User, terminal: Terminal, opening_cash: Decimal, request: Any = None) -> Shift:
    require_outlet(user, terminal.outlet)
    if not terminal.is_active:
        raise BusinessError(f"Terminal {terminal.code} is switched off. Ask the owner to activate it.")
    if opening_cash < 0:
        raise BusinessError("Opening cash cannot be negative.")
    Terminal.objects.select_for_update().get(pk=terminal.pk)
    existing = Shift.objects.filter(terminal=terminal, status=Shift.Status.OPEN).select_related("user").first()
    if existing:
        raise ConflictError(f"{existing.user.name} already has a shift open on {terminal.code}.", code="shift_open")
    mine = Shift.objects.filter(user=user, status=Shift.Status.OPEN).select_related("terminal").first()
    if mine:
        raise ConflictError(
            f"You already have a shift open on {mine.terminal.code}. Close it first.", code="shift_open_elsewhere"
        )
    shift = Shift.objects.create(
        terminal=terminal,
        outlet=terminal.outlet,
        user=user,
        opening_cash=money(opening_cash),
        start_sequence=last_sequence(terminal) + 1,
    )
    audit.record(
        "shift_opened",
        user=user,
        entity=shift,
        outlet=terminal.outlet,
        new={"terminal": terminal.code, "opening_cash": shift.opening_cash},
        request=request,
    )
    return shift


def current_shift(terminal: Terminal) -> Shift | None:
    return Shift.objects.filter(terminal=terminal, status=Shift.Status.OPEN).select_related("user").first()


@transaction.atomic
def cash_movement(
    *, user: User, shift: Shift, kind: str, amount: Decimal, reason: str, request: Any = None
) -> CashMovement:
    shift = Shift.objects.select_for_update().get(pk=shift.pk)
    _require_shift_user(shift, user)
    if shift.status != Shift.Status.OPEN:
        raise BusinessError("This shift is closed.")
    if amount <= 0:
        raise BusinessError("Amount must be more than zero.")
    if not reason.strip():
        raise BusinessError("Give a reason for the cash movement.")
    mv = CashMovement.objects.create(shift=shift, kind=kind, amount=money(amount), reason=reason, user=user)
    audit.record(
        f"cash_{kind}",
        user=user,
        entity=shift,
        outlet=shift.outlet,
        new={"amount": mv.amount, "reason": reason},
        request=request,
    )
    return mv


def shift_summary(shift: Shift) -> dict[str, Any]:
    sales = Sale.objects.filter(shift=shift)
    done = sales.filter(status=Sale.Status.COMPLETED)
    by_method = {
        r["method"]: r["t"] for r in Payment.objects.filter(sale__in=done).values("method").annotate(t=Sum("amount"))
    }
    refunds = {
        r["method"]: r["t"] for r in Refund.objects.filter(shift=shift).values("method").annotate(t=Sum("total"))
    }
    moves = {r["kind"]: r["t"] for r in shift.cash_movements.values("kind").annotate(t=Sum("amount"))}
    cash_in = moves.get(CashMovement.Kind.IN, ZERO)
    cash_out = moves.get(CashMovement.Kind.OUT, ZERO)
    expected = (
        shift.opening_cash
        + by_method.get(PaymentMethod.CASH, ZERO)
        - refunds.get(PaymentMethod.CASH, ZERO)
        + cash_in
        - cash_out
    )
    totals = done.aggregate(total=Sum("total"), discounts=Sum("discount_total"), tax=Sum("tax_total"))
    return {
        "sales_count": done.count(),
        "voided_count": sales.filter(status=Sale.Status.VOIDED).count(),
        "sales_total": totals["total"] or ZERO,
        "discount_total": totals["discounts"] or ZERO,
        "tax_total": totals["tax"] or ZERO,
        "payments": {m: by_method.get(m, ZERO) for m in PaymentMethod.values},
        "refunds": {m: refunds.get(m, ZERO) for m in PaymentMethod.values},
        "refunds_total": sum(refunds.values(), ZERO),
        "opening_cash": shift.opening_cash,
        "cash_in": cash_in,
        "cash_out": cash_out,
        "expected_cash": expected,
    }


def missing_sequences(shift: Shift, last_seq: int) -> list[int]:
    if last_seq < shift.start_sequence:
        return []
    seen = set(
        Sale.objects.filter(
            terminal=shift.terminal, sequence__gte=shift.start_sequence, sequence__lte=last_seq
        ).values_list("sequence", flat=True)
    )
    seen |= {
        s
        for s in SyncIssue.objects.filter(
            terminal=shift.terminal, sequence__gte=shift.start_sequence, sequence__lte=last_seq
        ).values_list("sequence", flat=True)
        if s is not None
    }
    return [s for s in range(shift.start_sequence, last_seq + 1) if s not in seen]


DENOMINATIONS = [5000, 1000, 500, 100, 50, 20, 10, 5, 2, 1]


@transaction.atomic
def close_shift(
    *,
    user: User,
    shift: Shift,
    denominations: dict[str, int],
    last_sequence_seen: int,
    note: str = "",
    request: Any = None,
) -> Shift:
    shift = Shift.objects.select_for_update().get(pk=shift.pk)
    if shift.status != Shift.Status.OPEN:
        raise BusinessError("This shift is already closed.")
    if shift.user_id != user.pk and user.role == Role.CASHIER:
        raise BusinessError("Only the cashier who opened the shift or a manager can close it.")
    require_outlet(user, shift.outlet)
    missing = missing_sequences(shift, last_sequence_seen)
    if missing:
        raise ConflictError(
            f"{len(missing)} sale(s) from this counter have not reached the server yet. "
            "Reconnect and wait for them to sync before closing.",
            code="unsynced",
            missing=missing[:50],
        )
    counted = ZERO
    clean: dict[str, int] = {}
    for key, count in denominations.items():
        if int(key) not in DENOMINATIONS or int(count) < 0:
            raise BusinessError("Unknown note or coin in the cash count.")
        if int(count):
            clean[str(int(key))] = int(count)
            counted += Decimal(int(key)) * int(count)
    summary = shift_summary(shift)
    shift.status = Shift.Status.CLOSED
    shift.closed_at = timezone.now()
    shift.closed_by = user
    shift.counted_cash = counted
    shift.denominations = clean
    shift.expected_cash = summary["expected_cash"]
    shift.difference = counted - summary["expected_cash"]
    shift.last_sequence = max(last_sequence_seen, shift.start_sequence - 1)
    shift.closing_note = note
    shift.save()
    audit.record(
        "shift_closed",
        user=user,
        entity=shift,
        outlet=shift.outlet,
        new={"counted": counted, "expected": shift.expected_cash, "difference": shift.difference},
        request=request,
    )
    if shift.difference != 0:
        diff = shift.difference
        Notification.objects.create(
            kind=NotificationKind.CASH_DIFFERENCE,
            level=NotificationLevel.WARNING if abs(diff) < 500 else NotificationLevel.CRITICAL,
            outlet=shift.outlet,
            title=f"Cash {'short' if diff < 0 else 'over'} by Rs {abs(diff):,.2f} at {shift.terminal.code}",
            message=f"{shift.user.name}'s shift: counted Rs {counted:,.2f}, expected Rs {shift.expected_cash:,.2f}.",
            link=f"/shifts?shift={shift.pk}",
        )
    return shift


def _require_shift_user(shift: Shift, user: User) -> None:
    if shift.user_id != user.pk:
        raise BusinessError(
            f"This shift belongs to {shift.user.name}. Sign in as them or open your own shift.", code="wrong_user"
        )


# --- Completing a sale -----------------------------------------------------------------------


@dataclass
class ItemIn:
    product: int
    quantity: Decimal
    unit_price: Decimal
    discount: Decimal = ZERO


@dataclass
class PaymentIn:
    method: str
    amount: Decimal
    reference: str = ""


@dataclass
class SaleIn:
    id: uuid.UUID
    terminal: int
    shift: uuid.UUID
    sequence: int
    receipt_no: str
    sold_at: dt.datetime
    items: list[ItemIn]
    payments: list[PaymentIn]
    cart_discount: Decimal = ZERO
    cash_tendered: Decimal = ZERO
    customer: int | None = None
    note: str = ""
    offline: bool = False
    catalogue_version: dt.datetime | None = None
    client_total: Decimal | None = None
    approver_username: str = ""
    approver_pin: str = ""
    raw: dict[str, Any] = field(default_factory=dict)


def discount_limit(user: User) -> Decimal | None:
    """Max discount % of the sale value the user may give alone; None = unlimited."""
    if user.role == Role.OWNER:
        return None
    s = BusinessSettings.load()
    return s.manager_discount_limit_pct if user.role == Role.MANAGER else s.cashier_discount_limit_pct


def complete_sale(
    *, user: User, data: SaleIn, request: Any = None, allow_closed_shift: bool = False
) -> tuple[Sale, bool]:
    """Record a sale. Idempotent on ``data.id``: a repeat returns the existing sale unchanged."""
    existing = Sale.objects.filter(pk=data.id).first()
    if existing is not None:
        return _same_sale(existing, data), False
    try:
        return _create_sale(user=user, data=data, request=request, allow_closed_shift=allow_closed_shift), True
    except IntegrityError:
        # Another request with the same id won the race: return what it saved.
        existing = Sale.objects.filter(pk=data.id).first()
        if existing is not None:
            return _same_sale(existing, data), False
        raise ConflictError(
            f"Receipt number {data.receipt_no} is already used on this terminal.", code="duplicate_receipt"
        ) from None


def _same_sale(existing: Sale, data: SaleIn) -> Sale:
    if existing.terminal_id != data.terminal or existing.sequence != data.sequence:
        raise ConflictError("A different sale with this id already exists.", code="id_conflict")
    return existing


@transaction.atomic
def _create_sale(*, user: User, data: SaleIn, request: Any, allow_closed_shift: bool = False) -> Sale:
    terminal = Terminal.objects.select_related("outlet").filter(pk=data.terminal).first()
    if terminal is None:
        raise BusinessError("Unknown terminal.", code="bad_terminal")
    ids = outlet_ids(user)
    if ids is not None and terminal.outlet_id not in ids:
        raise BusinessError("You do not have access to this terminal's outlet.", code="bad_terminal")
    outlet = terminal.outlet
    shift = Shift.objects.select_related("user").filter(pk=data.shift, terminal=terminal).first()
    if shift is None:
        raise BusinessError("The shift for this sale was not found on this terminal.", code="bad_shift")
    if shift.status != Shift.Status.OPEN and not allow_closed_shift:
        raise BusinessError("The shift for this sale is already closed.", code="shift_closed")
    _require_shift_user(shift, user)
    if data.receipt_no != receipt_number(terminal, data.sequence):
        raise BusinessError("Receipt number does not match the terminal and sequence.", code="bad_receipt")
    if data.sequence < shift.start_sequence:
        raise BusinessError("Receipt sequence is older than this shift.", code="bad_receipt")
    if not data.items:
        raise BusinessError("The sale has no items.")
    if len(data.items) > 300:
        raise BusinessError("Too many lines in one sale.")

    products = (
        Product.objects.select_related("unit")
        .prefetch_related("outlet_prices")
        .in_bulk({i.product for i in data.items})
    )
    for item in data.items:
        product = products.get(item.product)
        if product is None:
            raise BusinessError(f"Product #{item.product} does not exist.", code="unknown_product")
        if product.product_type == ProductType.INGREDIENT:
            raise BusinessError(f"{product.name} is an ingredient and cannot be sold.", code="not_sellable")
        if not product.unit.allow_decimal and item.quantity != item.quantity.to_integral_value():
            raise BusinessError(f"{product.name} is sold in whole {product.unit.symbol}.")

    settings_obj = BusinessSettings.load()
    try:
        totals = compute(
            [LineIn(i.quantity, i.unit_price, i.discount) for i in data.items],
            data.cart_discount,
            settings_obj.tax_rate,
        )
    except TotalsError as exc:
        raise BusinessError(str(exc), code="bad_totals") from exc
    if data.client_total is not None and money(data.client_total) != totals.total:
        raise BusinessError(
            f"Total does not match: terminal says Rs {data.client_total}, server Rs {totals.total}.",
            code="total_mismatch",
        )

    # Payments must add up exactly; only cash can produce change.
    paid = sum((p.amount for p in data.payments), ZERO)
    if paid != totals.total:
        raise BusinessError(f"Payments (Rs {paid}) do not equal the total (Rs {totals.total}).", code="bad_payments")
    cash_amount = ZERO
    credit_amount = ZERO
    for p in data.payments:
        if p.method not in PaymentMethod.values:
            raise BusinessError(f"Unknown payment method {p.method}.")
        if p.amount <= 0:
            raise BusinessError("Each payment must be more than zero.")
        if p.method in REFERENCE_METHODS and not p.reference.strip():
            raise BusinessError(f"Enter the reference number for the {PaymentMethod(p.method).label} payment.")
        if p.method == PaymentMethod.CASH:
            cash_amount += p.amount
        if p.method == PaymentMethod.CREDIT:
            credit_amount += p.amount
    if data.cash_tendered == 0:
        data.cash_tendered = cash_amount  # exact cash
    if data.cash_tendered < cash_amount:
        raise BusinessError("Cash given is less than the cash payment.")
    change = data.cash_tendered - cash_amount
    if cash_amount == 0 and change > 0:
        raise BusinessError("Change can only be given on cash payments.")

    if credit_amount > 0:
        if data.offline:
            raise BusinessError("Credit sales need a connection to the server.", code="credit_offline")
        if data.customer is None:
            raise BusinessError("Choose the customer for a credit sale.")
    customer: Customer | None = None
    if data.customer is not None:
        customer = Customer.objects.filter(pk=data.customer).first()
        if customer is None:
            raise BusinessError("Customer not found.", code="unknown_customer")

    # Discount limit.
    approver: User | None = None
    discount_flag = False
    limit = discount_limit(user)
    if limit is not None and totals.discount_total > 0 and totals.discount_pct > limit:
        if data.approver_username and data.approver_pin:
            approver = verify_approval(
                approver_username=data.approver_username,
                pin=data.approver_pin,
                outlet=outlet,
                request=request,
                action="discount",
            )
            approver_limit = discount_limit(approver)
            if approver_limit is not None and totals.discount_pct > approver_limit:
                raise BusinessError(f"{approver.name} can approve discounts up to {approver_limit}% only.")
        elif data.offline:
            discount_flag = True  # money already taken: keep the sale, flag it for the manager
        else:
            raise BusinessError(f"Discounts above {limit}% need a manager's approval.", code="discount_approval")

    # --- Locks: customer first, then stock rows in product order -------------------------------
    if customer is not None and credit_amount > 0:
        customer = lock_customer(customer.pk)
        check_credit(customer, credit_amount)
    tracked = [i.product for i in data.items if products[i.product].track_stock]
    levels = lock_levels(outlet.pk, tracked)

    sale = Sale.objects.create(
        id=data.id,
        outlet=outlet,
        terminal=terminal,
        shift=shift,
        cashier=user,
        customer=customer,
        sequence=data.sequence,
        receipt_no=data.receipt_no,
        sold_at=data.sold_at,
        subtotal=totals.subtotal,
        discount_total=totals.discount_total,
        cart_discount=money(data.cart_discount),
        tax_total=totals.tax_total,
        total=totals.total,
        cash_tendered=money(data.cash_tendered),
        change_given=money(change),
        note=data.note[:255],
        is_offline=data.offline,
        discount_flag=discount_flag,
        catalogue_version=data.catalogue_version,
        discount_approved_by=approver,
    )
    cost_total = ZERO
    mismatches: list[str] = []
    for n, (item, line) in enumerate(zip(data.items, totals.lines, strict=True), start=1):
        product = products[item.product]
        qty = q3(item.quantity)
        expected = effective_price(product, outlet.pk)
        if product.product_type == ProductType.PREPARED:
            unit_cost = product.cost_price  # estimated cost is the cost of goods sold
        else:
            level = levels.get(product.pk)
            unit_cost = level.avg_cost if level is not None and level.avg_cost > 0 else product.cost_price
        line_cost = money(qty * unit_cost)
        cost_total += line_cost
        SaleItem.objects.create(
            sale=sale,
            line_no=n,
            product=product,
            product_name=product.name,
            quantity=qty,
            unit_price=money(item.unit_price),
            expected_price=expected,
            line_subtotal=line.subtotal,
            line_discount=line.line_discount,
            cart_discount_share=line.cart_share,
            tax=line.tax,
            line_total=line.total,
            unit_cost=unit_cost,
            cost_total=line_cost,
        )
        if money(item.unit_price) != expected:
            mismatches.append(f"{product.name}: sold at Rs {money(item.unit_price)}, price is Rs {expected}")
        if product.track_stock:
            apply_movement(
                levels[product.pk],
                kind=MovementKind.SALE,
                quantity=-qty,
                unit_cost=unit_cost,
                user=user,
                ref=Ref("sale", str(sale.pk)),
                reason=sale.receipt_no,
            )
    sale.cost_total = cost_total
    sale.price_flag = bool(mismatches)
    sale.save(update_fields=["cost_total", "price_flag"])

    Payment.objects.bulk_create(
        [
            Payment(sale=sale, method=p.method, amount=money(p.amount), reference=p.reference.strip()[:80])
            for p in data.payments
        ]
    )
    if customer is not None and credit_amount > 0:
        post_entry(
            customer,
            kind=CreditEntry.Kind.SALE,
            amount=credit_amount,
            user=user,
            outlet=outlet,
            sale=sale,
            note=sale.receipt_no,
        )

    if totals.discount_total > 0:
        audit.record(
            "sale_discount",
            user=user,
            entity=sale,
            outlet=outlet,
            request=request,
            new={
                "discount": totals.discount_total,
                "percent": f"{totals.discount_pct:.1f}",
                "approved_by": approver.username if approver else None,
                "over_limit_offline": discount_flag,
            },
        )
    if mismatches or discount_flag:
        transaction.on_commit(lambda: _flag_sale(sale, mismatches, discount_flag))
    transaction.on_commit(lambda: _broadcast_sale(sale))
    return sale


def _flag_sale(sale: Sale, mismatches: list[str], discount_flag: bool) -> None:
    if mismatches:
        Notification.objects.create(
            kind=NotificationKind.PRICE_MISMATCH,
            level=NotificationLevel.WARNING,
            outlet_id=sale.outlet_id,
            title=f"Price difference on {sale.receipt_no}",
            message="; ".join(mismatches[:5]) + (" (sold offline with an older price list)" if sale.is_offline else ""),
            link=f"/sales?receipt={sale.receipt_no}",
        )
    if discount_flag:
        Notification.objects.create(
            kind=NotificationKind.PRICE_MISMATCH,
            level=NotificationLevel.WARNING,
            outlet_id=sale.outlet_id,
            title=f"Discount above limit on {sale.receipt_no}",
            message=f"Rs {sale.discount_total} discount given offline without approval.",
            link=f"/sales?receipt={sale.receipt_no}",
        )


def _broadcast_sale(sale: Sale) -> None:
    from core.consumers import broadcast

    broadcast(
        sale.outlet_id,
        {
            "type": "sale",
            "outlet": sale.outlet_id,
            "receipt_no": sale.receipt_no,
            "total": str(sale.total),
            "status": sale.status,
        },
    )


# --- Voids ------------------------------------------------------------------------------------


@transaction.atomic
def void_sale(
    *,
    user: User,
    sale_id: uuid.UUID,
    reason: str,
    approver_username: str = "",
    approver_pin: str = "",
    request: Any = None,
) -> Sale:
    sale = Sale.objects.select_for_update().select_related("shift", "outlet").filter(pk=sale_id).first()
    if sale is None:
        raise BusinessError("Sale not found.", code="not_found")
    require_outlet(user, sale.outlet)
    if not reason.strip():
        raise BusinessError("Give a reason for the void.")
    if sale.status != Sale.Status.COMPLETED:
        raise BusinessError("This sale is already voided.")
    if sale.shift.status != Shift.Status.OPEN:
        raise BusinessError("The shift for this sale is closed. Use a refund instead.", code="use_refund")
    items = list(sale.items.select_related("product"))
    if any(i.refunded_quantity > 0 for i in items):
        raise BusinessError("Part of this sale was refunded. Refund the rest instead of voiding.")
    approver = None
    if user.role == Role.CASHIER:
        if not (approver_username and approver_pin):
            raise BusinessError("A manager must approve the void with their PIN.", code="approval_required")
        approver = verify_approval(
            approver_username=approver_username, pin=approver_pin, outlet=sale.outlet, request=request, action="void"
        )
    customer_credit = sale.payments.filter(method=PaymentMethod.CREDIT).aggregate(t=Sum("amount"))["t"] or ZERO
    if customer_credit and sale.customer_id:
        customer = lock_customer(sale.customer_id)
        post_entry(
            customer,
            kind=CreditEntry.Kind.VOID,
            amount=-customer_credit,
            user=user,
            outlet=sale.outlet,
            sale=sale,
            note=f"Void {sale.receipt_no}",
        )
    levels = lock_levels(sale.outlet_id, [i.product_id for i in items if i.product.track_stock])
    for item in items:
        if item.product.track_stock:
            apply_movement(
                levels[item.product_id],
                kind=MovementKind.SALE_VOID,
                quantity=item.quantity,
                unit_cost=item.unit_cost,
                user=user,
                ref=Ref("sale", str(sale.pk)),
                reason=f"Void {sale.receipt_no}: {reason}",
            )
    sale.status = Sale.Status.VOIDED
    sale.void_reason = reason
    sale.voided_at = timezone.now()
    sale.voided_by = user
    sale.void_approved_by = approver
    sale.save(update_fields=["status", "void_reason", "voided_at", "voided_by", "void_approved_by"])
    audit.record(
        "sale_voided",
        user=user,
        entity=sale,
        outlet=sale.outlet,
        request=request,
        old={"status": "completed", "total": sale.total},
        new={"status": "voided", "reason": reason, "approved_by": approver.username if approver else None},
    )
    transaction.on_commit(lambda: _broadcast_sale(sale))
    return sale


# --- Refunds ----------------------------------------------------------------------------------


@dataclass
class RefundLine:
    sale_item: int
    quantity: Decimal
    restock: bool


@transaction.atomic
def refund_sale(
    *,
    user: User,
    sale_id: uuid.UUID,
    shift_id: uuid.UUID,
    lines: list[RefundLine],
    method: str,
    reason: str,
    approver_username: str = "",
    approver_pin: str = "",
    request: Any = None,
) -> Refund:
    sale = Sale.objects.select_for_update().select_related("outlet").filter(pk=sale_id).first()
    if sale is None:
        raise BusinessError("Sale not found.", code="not_found")
    require_outlet(user, sale.outlet)
    if sale.status != Sale.Status.COMPLETED:
        raise BusinessError("This sale was voided; there is nothing to refund.")
    if not reason.strip():
        raise BusinessError("Give a reason for the refund.")
    shift = Shift.objects.select_related("user").filter(pk=shift_id, status=Shift.Status.OPEN).first()
    if shift is None or shift.outlet_id != sale.outlet_id:
        raise BusinessError("Refunds are paid from an open shift at the outlet where the sale was made.")
    _require_shift_user(shift, user)
    if method not in PaymentMethod.values:
        raise BusinessError("Unknown refund method.")
    if method == PaymentMethod.CREDIT and not sale.customer_id:
        raise BusinessError("Only sales to a customer account can be refunded to credit.")
    if not lines:
        raise BusinessError("Choose at least one item to refund.")
    approver = None
    if user.role == Role.CASHIER:
        if not (approver_username and approver_pin):
            raise BusinessError("A manager must approve the refund with their PIN.", code="approval_required")
        approver = verify_approval(
            approver_username=approver_username, pin=approver_pin, outlet=sale.outlet, request=request, action="refund"
        )
    items = {
        i.pk: i
        for i in SaleItem.objects.select_for_update(of=("self",)).select_related("product__unit").filter(sale=sale)
    }
    done = {
        r["sale_item"]: (r["a"], r["t"], r["c"])
        for r in RefundItem.objects.filter(sale_item__sale=sale)
        .values("sale_item")
        .annotate(a=Sum("amount"), t=Sum("tax"), c=Sum("cost_total"))
    }
    refund = Refund.objects.create(
        sale=sale,
        outlet=sale.outlet,
        shift=shift,
        method=method,
        reason=reason,
        total=ZERO,
        created_by=user,
        approved_by=approver,
    )
    tracked = [
        items[ln.sale_item].product_id
        for ln in lines
        if ln.sale_item in items and items[ln.sale_item].product.track_stock
    ]
    levels = lock_levels(sale.outlet_id, tracked)
    total = tax_total = cost_total = ZERO
    seen: set[int] = set()
    for ln in lines:
        item = items.get(ln.sale_item)
        if item is None or ln.sale_item in seen:
            raise BusinessError("A refund line does not belong to this sale.")
        seen.add(ln.sale_item)
        qty = q3(ln.quantity)
        left = item.quantity - item.refunded_quantity
        if qty <= 0 or qty > left:
            raise BusinessError(f"You can refund at most {left.normalize()} of {item.product_name}.")
        if not item.product.unit.allow_decimal and qty != qty.to_integral_value():
            raise BusinessError(f"{item.product_name} is refunded in whole units.")
        prev_amount, prev_tax, prev_cost = done.get(item.pk, (ZERO, ZERO, ZERO))
        amount = prorate(item.line_total, qty, item.quantity, item.refunded_quantity, prev_amount or ZERO)
        tax = prorate(item.tax, qty, item.quantity, item.refunded_quantity, prev_tax or ZERO)
        tracked_item = item.product.track_stock
        # Untracked prepared items cannot go back to stock: their cost stays in cost of goods sold.
        line_cost = (
            prorate(item.cost_total, qty, item.quantity, item.refunded_quantity, prev_cost or ZERO)
            if tracked_item
            else ZERO
        )
        restock = ln.restock and tracked_item
        RefundItem.objects.create(
            refund=refund,
            sale_item=item,
            quantity=qty,
            amount=amount,
            tax=tax,
            unit_cost=item.unit_cost,
            cost_total=line_cost,
            restock=restock,
        )
        if tracked_item:
            level = levels[item.product_id]
            ref = Ref("refund", str(refund.pk))
            apply_movement(
                level,
                kind=MovementKind.REFUND,
                quantity=qty,
                unit_cost=item.unit_cost,
                user=user,
                ref=ref,
                reason=f"Refund {sale.receipt_no}: {reason}",
            )
            if not restock:
                apply_movement(
                    level,
                    kind=MovementKind.WASTE,
                    quantity=-qty,
                    unit_cost=item.unit_cost,
                    user=user,
                    ref=ref,
                    reason=f"Returned item not resellable ({sale.receipt_no})",
                )
        item.refunded_quantity = item.refunded_quantity + qty
        item.save(update_fields=["refunded_quantity"])
        total += amount
        tax_total += tax
        cost_total += line_cost
    refund.total, refund.tax_total, refund.cost_total = total, tax_total, cost_total
    refund.save(update_fields=["total", "tax_total", "cost_total"])
    if method == PaymentMethod.CREDIT and sale.customer_id:
        customer = lock_customer(sale.customer_id)
        post_entry(
            customer,
            kind=CreditEntry.Kind.REFUND,
            amount=-total,
            user=user,
            outlet=sale.outlet,
            sale=sale,
            refund=refund,
            note=f"Refund {sale.receipt_no}",
        )
    audit.record(
        "sale_refunded",
        user=user,
        entity=sale,
        outlet=sale.outlet,
        request=request,
        new={
            "refund": str(refund.pk),
            "amount": total,
            "method": method,
            "reason": reason,
            "approved_by": approver.username if approver else None,
            "items": [
                {"line": items[ln.sale_item].product_name, "qty": ln.quantity, "restock": ln.restock} for ln in lines
            ],
        },
    )
    transaction.on_commit(lambda: _broadcast_sale(sale))
    return refund


# --- Offline sync -----------------------------------------------------------------------------

# Refusals that mean "this request is wrong", not "this sale needs a person to look at it".
NOT_REVIEWABLE = {"bad_terminal", "id_conflict", "wrong_user"}


def sync_sale(*, user: User, data: SaleIn, request: Any = None) -> tuple[Sale | None, SyncIssue | None]:
    """Like complete_sale, but a sale the server cannot accept is stored for review instead of lost."""
    issue = SyncIssue.objects.filter(sale_id=data.id).first()
    if issue is not None and issue.status == SyncIssue.Status.OPEN:
        return None, issue
    try:
        sale, _ = complete_sale(user=user, data=data, request=request)
        return sale, None
    except BusinessError as exc:
        if exc.code in NOT_REVIEWABLE:
            raise
        return None, record_issue(user=user, data=data, error=exc.message)


def record_issue(*, user: User, data: SaleIn, error: str) -> SyncIssue:
    terminal = Terminal.objects.get(pk=data.terminal)
    issue, created = SyncIssue.objects.get_or_create(
        sale_id=data.id,
        defaults={
            "terminal": terminal,
            "outlet_id": terminal.outlet_id,
            "sequence": data.sequence,
            "receipt_no": data.receipt_no,
            "submitted_by": user,
            "payload": data.raw,
            "error": error,
            "total": data.client_total,
        },
    )
    if created:
        log.warning("sale_needs_review", receipt=data.receipt_no, error=error)
        Notification.objects.create(
            kind=NotificationKind.SYNC_ISSUE,
            level=NotificationLevel.CRITICAL,
            outlet_id=terminal.outlet_id,
            title=f"Sale {data.receipt_no} needs review",
            message=f"The server could not accept this offline sale: {error}",
            link="/sync-issues",
        )
    return issue


@transaction.atomic
def retry_issue(*, user: User, issue_id: int, request: Any = None) -> Sale:
    """Manager retries a refused sale (e.g. after fixing a product, or the shift was closed early)."""
    from .serializers import SaleInput

    issue = SyncIssue.objects.select_for_update().select_related("submitted_by").get(pk=issue_id)
    require_outlet(user, issue.outlet)
    if issue.status != SyncIssue.Status.OPEN:
        raise BusinessError("This sale was already dealt with.")
    ser = SaleInput(data=issue.payload)
    if not ser.is_valid():
        raise BusinessError("The stored sale is damaged and cannot be accepted. Dismiss it with a note.")
    data = ser.to_sale_in(issue.payload)
    sale, _ = complete_sale(user=issue.submitted_by, data=data, request=request, allow_closed_shift=True)
    issue.status = SyncIssue.Status.ACCEPTED
    issue.resolved_by = user
    issue.resolved_at = timezone.now()
    issue.resolution_note = f"Accepted as {sale.receipt_no}"
    issue.save()
    audit.record(
        "sync_issue_accepted",
        user=user,
        entity=issue,
        outlet=issue.outlet,
        request=request,
        new={"receipt": sale.receipt_no, "total": sale.total},
    )
    return sale


@transaction.atomic
def dismiss_issue(*, user: User, issue_id: int, note: str, request: Any = None) -> SyncIssue:
    issue = SyncIssue.objects.select_for_update().get(pk=issue_id)
    require_outlet(user, issue.outlet)
    if issue.status != SyncIssue.Status.OPEN:
        raise BusinessError("This sale was already dealt with.")
    if not note.strip():
        raise BusinessError("Explain why the sale is dismissed (for example how the money was handled).")
    issue.status = SyncIssue.Status.DISMISSED
    issue.resolved_by = user
    issue.resolved_at = timezone.now()
    issue.resolution_note = note
    issue.save()
    audit.record(
        "sync_issue_dismissed",
        user=user,
        entity=issue,
        outlet=issue.outlet,
        request=request,
        old={"error": issue.error},
        new={"note": note, "total": issue.total},
    )
    return issue
