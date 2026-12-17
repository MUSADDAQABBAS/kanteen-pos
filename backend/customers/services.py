from __future__ import annotations

from decimal import Decimal
from typing import Any

from django.db import transaction

from core import audit
from core.exceptions import BusinessError
from core.models import Outlet, User

from .models import CreditEntry, Customer


def lock_customer(customer_id: int) -> Customer:
    return Customer.objects.select_for_update().get(pk=customer_id)


def post_entry(
    customer: Customer,
    *,
    kind: str,
    amount: Decimal,
    user: User,
    outlet: Outlet | None = None,
    sale: Any = None,
    refund: Any = None,
    method: str = "",
    reference: str = "",
    note: str = "",
) -> CreditEntry:
    """Add a ledger line to a customer locked with ``lock_customer`` and update the balance."""
    customer.balance = customer.balance + amount
    customer.save(update_fields=["balance"])
    return CreditEntry.objects.create(
        customer=customer,
        kind=kind,
        amount=amount,
        balance_after=customer.balance,
        outlet=outlet,
        sale=sale,
        refund=refund,
        method=method,
        reference=reference,
        note=note,
        created_by=user,
    )


def check_credit(customer: Customer, amount: Decimal) -> None:
    if not customer.is_active:
        raise BusinessError(f"{customer.name}'s account is closed.")
    if customer.balance + amount > customer.credit_limit:
        available = max(customer.credit_limit - customer.balance, Decimal("0"))
        raise BusinessError(
            f"{customer.name} can take Rs {available:,.2f} more on credit (limit Rs {customer.credit_limit:,.2f}).",
            code="credit_limit",
        )


@transaction.atomic
def receive_payment(
    *,
    actor: User,
    customer_id: int,
    amount: Decimal,
    method: str,
    reference: str = "",
    note: str = "",
    outlet: Outlet | None = None,
    request: Any = None,
) -> CreditEntry:
    """A customer pays off credit. Not a sale: it only reduces the balance."""
    if amount <= 0:
        raise BusinessError("Payment must be more than zero.")
    customer = lock_customer(customer_id)
    entry = post_entry(
        customer,
        kind=CreditEntry.Kind.PAYMENT,
        amount=-amount,
        user=actor,
        outlet=outlet,
        method=method,
        reference=reference,
        note=note,
    )
    audit.record(
        "credit_payment",
        user=actor,
        entity=customer,
        outlet=outlet,
        new={"amount": amount, "method": method, "balance": customer.balance},
        request=request,
    )
    return entry
