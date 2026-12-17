from __future__ import annotations

from decimal import Decimal

from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models
from django.db.models import Q

from catalogue.models import MONEY
from core.models import Outlet


class Customer(models.Model):
    class Kind(models.TextChoices):
        STUDENT = "student", "Student"
        STAFF = "staff", "Staff"
        OTHER = "other", "Other"

    name = models.CharField(max_length=120)
    kind = models.CharField(max_length=10, choices=Kind.choices, default=Kind.STUDENT)
    code = models.CharField(max_length=40, null=True, blank=True, unique=True, help_text="Roll or employee number")
    phone = models.CharField(max_length=40, blank=True)
    credit_limit = models.DecimalField(**MONEY, default=Decimal("0"), validators=[MinValueValidator(Decimal("0"))])
    # Amount the customer owes. Kept equal to the sum of the ledger (updated under a row lock).
    balance = models.DecimalField(**MONEY, default=Decimal("0"))
    notes = models.TextField(blank=True)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]
        constraints = [models.CheckConstraint(condition=Q(credit_limit__gte=0), name="customer_limit_gte_0")]

    def __str__(self) -> str:
        return f"{self.name} ({self.code})" if self.code else self.name


class CreditEntry(models.Model):
    """Customer credit ledger. Positive amounts increase what the customer owes."""

    class Kind(models.TextChoices):
        SALE = "sale", "Credit sale"
        PAYMENT = "payment", "Payment received"
        REFUND = "refund", "Refund"
        VOID = "void", "Sale voided"
        ADJUSTMENT = "adjustment", "Adjustment"

    customer = models.ForeignKey(Customer, on_delete=models.PROTECT, related_name="ledger")
    kind = models.CharField(max_length=12, choices=Kind.choices)
    amount = models.DecimalField(**MONEY)
    balance_after = models.DecimalField(**MONEY)
    outlet = models.ForeignKey(Outlet, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    sale = models.ForeignKey("sales.Sale", null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    refund = models.ForeignKey("sales.Refund", null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    method = models.CharField(max_length=10, blank=True)
    reference = models.CharField(max_length=80, blank=True)
    note = models.CharField(max_length=255, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        verbose_name_plural = "credit entries"
        constraints = [models.CheckConstraint(condition=~Q(amount=0), name="credit_entry_not_zero")]

    def __str__(self) -> str:
        return f"{self.kind} {self.amount} for {self.customer_id}"
