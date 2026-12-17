from __future__ import annotations

from decimal import Decimal

from django.conf import settings
from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower

from catalogue.models import COST, MONEY, QTY, Product
from core.models import Outlet


class Supplier(models.Model):
    name = models.CharField(max_length=120)
    contact_person = models.CharField(max_length=120, blank=True)
    phone = models.CharField(max_length=40, blank=True)
    email = models.EmailField(blank=True)
    address = models.CharField(max_length=255, blank=True)
    notes = models.TextField(blank=True)
    opening_balance = models.DecimalField(**MONEY, default=Decimal("0"), help_text="Owed to supplier at start")
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]
        constraints = [models.UniqueConstraint(Lower("name"), name="supplier_name_unique_ci")]

    def __str__(self) -> str:
        return self.name


class PaymentMethod(models.TextChoices):
    CASH = "cash", "Cash"
    BANK = "bank", "Bank transfer"
    CHEQUE = "cheque", "Cheque"
    WALLET = "wallet", "Mobile wallet"


class Purchase(models.Model):
    """Stock received from a supplier. Received purchases are final; corrections use supplier returns."""

    outlet = models.ForeignKey(Outlet, on_delete=models.PROTECT, related_name="purchases")
    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="purchases")
    invoice_number = models.CharField(max_length=60, blank=True)
    purchase_date = models.DateField()
    notes = models.TextField(blank=True)
    total = models.DecimalField(**MONEY)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-purchase_date", "-id"]
        indexes = [models.Index(fields=["outlet", "purchase_date"])]
        constraints = [
            models.UniqueConstraint(
                fields=["supplier", "invoice_number"], condition=~Q(invoice_number=""), name="purchase_invoice_unique"
            ),
            models.CheckConstraint(condition=Q(total__gte=0), name="purchase_total_gte_0"),
        ]

    def __str__(self) -> str:
        return f"Purchase #{self.pk} {self.supplier}"


class PurchaseItem(models.Model):
    purchase = models.ForeignKey(Purchase, on_delete=models.PROTECT, related_name="items")
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="+")
    quantity = models.DecimalField(**QTY)
    unit_cost = models.DecimalField(**COST)
    line_total = models.DecimalField(**MONEY)
    expiry_date = models.DateField(null=True, blank=True)

    class Meta:
        indexes = [models.Index(fields=["expiry_date"])]
        constraints = [
            models.CheckConstraint(condition=Q(quantity__gt=0), name="purchase_item_qty_gt_0"),
            models.CheckConstraint(condition=Q(unit_cost__gte=0), name="purchase_item_cost_gte_0"),
        ]

    def __str__(self) -> str:
        return f"{self.product_id} × {self.quantity}"


class SupplierPayment(models.Model):
    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="payments")
    outlet = models.ForeignKey(Outlet, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    purchase = models.ForeignKey(Purchase, null=True, blank=True, on_delete=models.PROTECT, related_name="payments")
    payment_date = models.DateField()
    amount = models.DecimalField(**MONEY)
    method = models.CharField(max_length=10, choices=PaymentMethod.choices, default=PaymentMethod.CASH)
    reference = models.CharField(max_length=80, blank=True)
    notes = models.CharField(max_length=255, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-payment_date", "-id"]
        constraints = [models.CheckConstraint(condition=Q(amount__gt=0), name="supplier_payment_gt_0")]

    def __str__(self) -> str:
        return f"Payment {self.amount} to {self.supplier}"


class SupplierReturn(models.Model):
    supplier = models.ForeignKey(Supplier, on_delete=models.PROTECT, related_name="returns")
    outlet = models.ForeignKey(Outlet, on_delete=models.PROTECT, related_name="+")
    return_date = models.DateField()
    reason = models.CharField(max_length=255)
    credit_total = models.DecimalField(**MONEY)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-return_date", "-id"]
        constraints = [models.CheckConstraint(condition=Q(credit_total__gte=0), name="supplier_return_gte_0")]

    def __str__(self) -> str:
        return f"Return #{self.pk} to {self.supplier}"


class SupplierReturnItem(models.Model):
    supplier_return = models.ForeignKey(SupplierReturn, on_delete=models.PROTECT, related_name="items")
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="+")
    quantity = models.DecimalField(**QTY)
    unit_cost = models.DecimalField(**COST, help_text="Average cost when it left stock")
    credit_amount = models.DecimalField(**MONEY)

    class Meta:
        constraints = [models.CheckConstraint(condition=Q(quantity__gt=0), name="supplier_return_item_qty_gt_0")]

    def __str__(self) -> str:
        return f"{self.product_id} × {self.quantity}"
