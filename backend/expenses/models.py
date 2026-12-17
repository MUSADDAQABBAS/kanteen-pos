from __future__ import annotations

import uuid

from django.conf import settings
from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower

from catalogue.models import MONEY
from core.models import Outlet


class ExpenseCategory(models.Model):
    name = models.CharField(max_length=80)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]
        verbose_name_plural = "expense categories"
        constraints = [models.UniqueConstraint(Lower("name"), name="expense_category_unique_ci")]

    def __str__(self) -> str:
        return self.name


def receipt_path(instance: Expense, filename: str) -> str:
    ext = filename.rsplit(".", 1)[-1].lower()
    return f"receipts/{instance.expense_date:%Y/%m}/{uuid.uuid4().hex}.{ext}"


class Expense(models.Model):
    """Money spent running an outlet (rent, gas, wages). Ingredient and stock purchases are NOT expenses."""

    outlet = models.ForeignKey(Outlet, on_delete=models.PROTECT, related_name="expenses")
    category = models.ForeignKey(ExpenseCategory, on_delete=models.PROTECT, related_name="expenses")
    expense_date = models.DateField(db_index=True)
    amount = models.DecimalField(**MONEY)
    description = models.CharField(max_length=255)
    payee = models.CharField(max_length=120, blank=True)
    payment_method = models.CharField(max_length=10, default="cash")
    receipt = models.FileField(upload_to=receipt_path, blank=True)
    is_void = models.BooleanField(default=False)
    void_reason = models.CharField(max_length=255, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-expense_date", "-id"]
        indexes = [models.Index(fields=["outlet", "expense_date"])]
        constraints = [models.CheckConstraint(condition=Q(amount__gt=0), name="expense_amount_gt_0")]

    def __str__(self) -> str:
        return f"{self.description} {self.amount}"
