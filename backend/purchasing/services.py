from __future__ import annotations

import datetime as dt
from dataclasses import dataclass
from decimal import Decimal
from typing import Any

from django.db import transaction
from django.db.models import DecimalField, OuterRef, QuerySet, Subquery, Sum, Value
from django.db.models.functions import Coalesce

from catalogue.models import Product, ProductType
from core import audit
from core.exceptions import BusinessError
from core.models import Outlet, User
from inventory.models import MovementKind
from inventory.services import Ref, apply_movement, lock_levels, money, q3, q4

from .models import Purchase, PurchaseItem, Supplier, SupplierPayment, SupplierReturn, SupplierReturnItem

ZERO = Decimal("0")


@dataclass
class PurchaseLine:
    product: Product
    quantity: Decimal
    unit_cost: Decimal
    expiry_date: dt.date | None = None


@transaction.atomic
def create_purchase(
    *,
    actor: User,
    outlet: Outlet,
    supplier: Supplier,
    purchase_date: dt.date,
    lines: list[PurchaseLine],
    invoice_number: str = "",
    notes: str = "",
    paid_amount: Decimal = ZERO,
    payment_method: str = "cash",
    payment_reference: str = "",
    request: Any = None,
) -> Purchase:
    if not lines:
        raise BusinessError("Add at least one item to the purchase.")
    if not supplier.is_active:
        raise BusinessError(f"Supplier {supplier.name} is inactive.")
    invoice_number = invoice_number.strip()
    if invoice_number and Purchase.objects.filter(supplier=supplier, invoice_number__iexact=invoice_number).exists():
        raise BusinessError(f"Invoice {invoice_number} from {supplier.name} is already recorded.", code="duplicate")
    for line in lines:
        if line.product.product_type == ProductType.PREPARED:
            raise BusinessError(f"{line.product.name} is made in the outlet; record it as prepared, not purchased.")
        if line.quantity <= 0:
            raise BusinessError(f"Quantity for {line.product.name} must be more than zero.")
        if line.unit_cost < 0:
            raise BusinessError(f"Cost for {line.product.name} cannot be negative.")
    total = sum((money(q3(line.quantity) * line.unit_cost) for line in lines), ZERO)
    if paid_amount < 0 or paid_amount > total:
        raise BusinessError("Amount paid now must be between zero and the purchase total.")
    purchase = Purchase.objects.create(
        outlet=outlet,
        supplier=supplier,
        invoice_number=invoice_number,
        purchase_date=purchase_date,
        notes=notes,
        total=total,
        created_by=actor,
    )
    levels = lock_levels(outlet.pk, [line.product.pk for line in lines])
    for line in lines:
        qty = q3(line.quantity)
        cost = q4(line.unit_cost)
        PurchaseItem.objects.create(
            purchase=purchase,
            product=line.product,
            quantity=qty,
            unit_cost=cost,
            line_total=money(qty * cost),
            expiry_date=line.expiry_date,
        )
        apply_movement(
            levels[line.product.pk],
            kind=MovementKind.PURCHASE,
            quantity=qty,
            unit_cost=cost,
            user=actor,
            ref=Ref("purchase", str(purchase.pk)),
            reason=f"{supplier.name}{' inv ' + invoice_number if invoice_number else ''}",
        )
        # Reference "last cost" on the product (packaged / ingredient only; prepared use estimates).
        Product.objects.filter(pk=line.product.pk).update(cost_price=cost)
    if paid_amount > 0:
        SupplierPayment.objects.create(
            supplier=supplier,
            outlet=outlet,
            purchase=purchase,
            payment_date=purchase_date,
            amount=money(paid_amount),
            method=payment_method,
            reference=payment_reference,
            notes="Paid on delivery",
            created_by=actor,
        )
    audit.record(
        "purchase_received",
        user=actor,
        entity=purchase,
        outlet=outlet,
        new={
            "supplier": supplier.name,
            "invoice": invoice_number,
            "total": total,
            "items": len(lines),
            "paid": paid_amount,
        },
        request=request,
    )
    return purchase


@transaction.atomic
def record_payment(
    *,
    actor: User,
    supplier: Supplier,
    amount: Decimal,
    payment_date: dt.date,
    method: str,
    reference: str = "",
    notes: str = "",
    outlet: Outlet | None = None,
    request: Any = None,
) -> SupplierPayment:
    if amount <= 0:
        raise BusinessError("Payment amount must be more than zero.")
    payment = SupplierPayment.objects.create(
        supplier=supplier,
        outlet=outlet,
        payment_date=payment_date,
        amount=money(amount),
        method=method,
        reference=reference,
        notes=notes,
        created_by=actor,
    )
    audit.record(
        "supplier_payment",
        user=actor,
        entity=payment,
        outlet=outlet,
        new={"supplier": supplier.name, "amount": payment.amount, "method": method},
        request=request,
    )
    return payment


@dataclass
class ReturnLine:
    product: Product
    quantity: Decimal
    credit_amount: Decimal | None = None  # defaults to quantity × average cost


@transaction.atomic
def create_supplier_return(
    *,
    actor: User,
    supplier: Supplier,
    outlet: Outlet,
    return_date: dt.date,
    reason: str,
    lines: list[ReturnLine],
    request: Any = None,
) -> SupplierReturn:
    if not lines:
        raise BusinessError("Add at least one item to return.")
    if not reason.strip():
        raise BusinessError("Give a reason for the return.")
    levels = lock_levels(outlet.pk, [line.product.pk for line in lines])
    ret = SupplierReturn.objects.create(
        supplier=supplier, outlet=outlet, return_date=return_date, reason=reason, credit_total=ZERO, created_by=actor
    )
    total = ZERO
    for line in lines:
        if line.quantity <= 0:
            raise BusinessError(f"Quantity for {line.product.name} must be more than zero.")
        level = levels[line.product.pk]
        qty = q3(line.quantity)
        cost = level.avg_cost
        credit = money(line.credit_amount if line.credit_amount is not None else qty * cost)
        if credit < 0:
            raise BusinessError("Credit amount cannot be negative.")
        SupplierReturnItem.objects.create(
            supplier_return=ret, product=line.product, quantity=qty, unit_cost=cost, credit_amount=credit
        )
        apply_movement(
            level,
            kind=MovementKind.SUPPLIER_RETURN,
            quantity=-qty,
            user=actor,
            ref=Ref("supplier_return", str(ret.pk)),
            reason=reason,
        )
        total += credit
    ret.credit_total = total
    ret.save(update_fields=["credit_total"])
    audit.record(
        "supplier_return",
        user=actor,
        entity=ret,
        outlet=outlet,
        new={"supplier": supplier.name, "credit": total, "reason": reason},
        request=request,
    )
    return ret


def _sum_sub(model: Any, field: str, outlets: list[int] | None) -> Subquery:
    qs = model.objects.filter(supplier=OuterRef("pk"))
    if outlets is not None:
        qs = qs.filter(outlet__in=outlets)
    qs = qs.values("supplier")
    return Subquery(qs.annotate(t=Sum(field)).values("t"), output_field=DecimalField(max_digits=14, decimal_places=2))


def with_balances(qs: QuerySet[Supplier], outlets: list[int] | None = None) -> QuerySet[Supplier]:
    """Balance owed. For a manager (``outlets`` given) only their outlets' purchases, payments and returns."""
    dec: DecimalField[Any, Any] = DecimalField(max_digits=14, decimal_places=2)
    return qs.annotate(
        purchases_total=Coalesce(_sum_sub(Purchase, "total", outlets), Value(ZERO), output_field=dec),
        payments_total=Coalesce(_sum_sub(SupplierPayment, "amount", outlets), Value(ZERO), output_field=dec),
        returns_total=Coalesce(_sum_sub(SupplierReturn, "credit_total", outlets), Value(ZERO), output_field=dec),
    )


def supplier_ledger(supplier: Supplier, outlets: list[int] | None = None) -> list[dict[str, Any]]:
    """Purchases, payments and returns in date order with a running balance owed to the supplier."""
    entries: list[dict[str, Any]] = []
    purchases = supplier.purchases.select_related("outlet").all()
    payments = supplier.payments.all()
    returns = supplier.returns.select_related("outlet").all()
    if outlets is not None:
        purchases = purchases.filter(outlet__in=outlets)
        payments = payments.filter(outlet__in=outlets)
        returns = returns.filter(outlet__in=outlets)
    for p in purchases:
        entries.append(
            {
                "date": p.purchase_date,
                "created_at": p.created_at,
                "type": "purchase",
                "reference": p.invoice_number or f"#{p.pk}",
                "outlet": p.outlet.name,
                "debit": ZERO,
                "credit": p.total,
                "id": p.pk,
            }
        )
    for pay in payments:
        entries.append(
            {
                "date": pay.payment_date,
                "created_at": pay.created_at,
                "type": "payment",
                "reference": pay.reference or pay.get_method_display(),
                "outlet": "",
                "debit": pay.amount,
                "credit": ZERO,
                "id": pay.pk,
            }
        )
    for r in returns:
        entries.append(
            {
                "date": r.return_date,
                "created_at": r.created_at,
                "type": "return",
                "reference": r.reason,
                "outlet": r.outlet.name,
                "debit": r.credit_total,
                "credit": ZERO,
                "id": r.pk,
            }
        )
    entries.sort(key=lambda e: (e["date"], e["created_at"]))
    balance = supplier.opening_balance if outlets is None else ZERO
    for e in entries:
        balance = balance + e["credit"] - e["debit"]
        e["balance"] = balance
        del e["created_at"]
    return entries
