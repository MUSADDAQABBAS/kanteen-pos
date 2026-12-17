from __future__ import annotations

from typing import Any

from django.core.files.uploadedfile import UploadedFile
from django.db import transaction

from core import audit
from core.exceptions import BusinessError
from core.models import User
from core.uploads import validate_receipt

from .models import Expense

FIELDS = ["outlet_id", "category_id", "expense_date", "amount", "description", "payee", "payment_method"]


@transaction.atomic
def save_expense(
    *,
    actor: User,
    data: dict[str, Any],
    instance: Expense | None = None,
    receipt: UploadedFile | None = None,
    request: Any = None,
) -> Expense:
    if instance is not None and instance.is_void:
        raise BusinessError("A voided expense cannot be changed.")
    old = audit.snapshot(instance, FIELDS) if instance else {}
    expense = instance or Expense(created_by=actor)
    for k, v in data.items():
        setattr(expense, k, v)
    if receipt is not None:
        ext = validate_receipt(receipt)
        expense.receipt.save(f"r.{ext}", receipt, save=False)
    expense.save()
    new = audit.snapshot(expense, FIELDS)
    o, n = audit.changed(old, new)
    if instance is None or n or receipt is not None:
        audit.record(
            "expense_created" if instance is None else "expense_changed",
            user=actor,
            entity=expense,
            outlet=expense.outlet,
            old=o or None,
            new=n or new,
            request=request,
        )
    return expense


@transaction.atomic
def void_expense(*, actor: User, expense: Expense, reason: str, request: Any = None) -> Expense:
    if expense.is_void:
        raise BusinessError("This expense is already void.")
    if not reason.strip():
        raise BusinessError("Give a reason.")
    expense.is_void = True
    expense.void_reason = reason
    expense.save(update_fields=["is_void", "void_reason"])
    audit.record(
        "expense_voided",
        user=actor,
        entity=expense,
        outlet=expense.outlet,
        old={"amount": expense.amount},
        new={"void": True, "reason": reason},
        request=request,
    )
    return expense
