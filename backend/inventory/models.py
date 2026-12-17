from __future__ import annotations

from decimal import Decimal

from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models
from django.db.models import Q

from catalogue.models import COST, QTY, Product
from core.models import Outlet


class StockLevel(models.Model):
    """Current quantity and weighted-average cost of a product at an outlet.

    Always equal to the sum of its movements (see ``manage.py verify_stock``).
    """

    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="stock_levels")
    outlet = models.ForeignKey(Outlet, on_delete=models.PROTECT, related_name="stock_levels")
    quantity = models.DecimalField(**QTY, default=Decimal("0"))
    avg_cost = models.DecimalField(**COST, default=Decimal("0"))
    needs_count = models.BooleanField(default=False, help_text="Went negative: count this item.")
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["product", "outlet"], name="stock_level_unique"),
            models.CheckConstraint(condition=Q(avg_cost__gte=0), name="stock_level_avg_cost_gte_0"),
        ]
        indexes = [models.Index(fields=["outlet", "needs_count"])]

    def __str__(self) -> str:
        return f"{self.product} @ {self.outlet}: {self.quantity}"


class MovementKind(models.TextChoices):
    OPENING = "opening", "Opening stock"
    PURCHASE = "purchase", "Purchase"
    SALE = "sale", "Sale"
    SALE_VOID = "sale_void", "Sale voided"
    REFUND = "refund", "Refund to stock"
    ADJUSTMENT = "adjustment", "Adjustment"
    WASTE = "waste", "Waste"
    COUNT = "count", "Stock count"
    TRANSFER_OUT = "transfer_out", "Transfer out"
    TRANSFER_IN = "transfer_in", "Transfer in"
    SUPPLIER_RETURN = "supplier_return", "Return to supplier"
    PRODUCTION = "production", "Prepared"
    USAGE = "usage", "Ingredient usage"


# Kinds a manager may post by hand from the stock screen.
ADJUST_KINDS_SET = {
    MovementKind.OPENING.value,
    MovementKind.ADJUSTMENT.value,
    MovementKind.WASTE.value,
    MovementKind.USAGE.value,
}

# Movement kinds whose value is a loss in profit and loss ("waste and stock shortages").
LOSS_KINDS = (MovementKind.WASTE, MovementKind.ADJUSTMENT, MovementKind.COUNT)


class StockMovement(models.Model):
    """Append-only stock ledger. A database trigger rejects UPDATE and DELETE."""

    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="movements")
    outlet = models.ForeignKey(Outlet, on_delete=models.PROTECT, related_name="movements")
    kind = models.CharField(max_length=20, choices=MovementKind.choices)
    quantity = models.DecimalField(**QTY, help_text="Signed: positive in, negative out")
    unit_cost = models.DecimalField(**COST)
    value = models.DecimalField(max_digits=14, decimal_places=2, help_text="quantity × unit cost, signed")
    balance_after = models.DecimalField(**QTY)
    avg_cost_after = models.DecimalField(**COST)
    reason = models.CharField(max_length=255, blank=True)
    reference_type = models.CharField(max_length=30, blank=True)
    reference_id = models.CharField(max_length=64, blank=True)
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        indexes = [
            models.Index(fields=["outlet", "product", "created_at"]),
            models.Index(fields=["kind", "created_at"]),
            models.Index(fields=["reference_type", "reference_id"]),
        ]
        constraints = [
            models.CheckConstraint(condition=~Q(quantity=0), name="movement_quantity_not_zero"),
            models.CheckConstraint(condition=Q(unit_cost__gte=0), name="movement_unit_cost_gte_0"),
            models.CheckConstraint(condition=Q(kind__in=MovementKind.values), name="movement_kind_valid"),
        ]

    def __str__(self) -> str:
        return f"{self.kind} {self.quantity} {self.product_id}@{self.outlet_id}"


class StockCount(models.Model):
    class Status(models.TextChoices):
        OPEN = "open", "In progress"
        POSTED = "posted", "Posted"
        CANCELLED = "cancelled", "Cancelled"

    outlet = models.ForeignKey(Outlet, on_delete=models.PROTECT, related_name="+")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.OPEN)
    note = models.CharField(max_length=255, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)
    posted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    posted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"Count #{self.pk} {self.outlet}"


class StockCountLine(models.Model):
    count = models.ForeignKey(StockCount, on_delete=models.CASCADE, related_name="lines")
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="+")
    expected_quantity = models.DecimalField(**QTY, null=True, blank=True, help_text="Filled in when posted")
    counted_quantity = models.DecimalField(**QTY, validators=[MinValueValidator(Decimal("0"))])
    unit_cost = models.DecimalField(**COST, null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["count", "product"], name="count_line_unique"),
            models.CheckConstraint(condition=Q(counted_quantity__gte=0), name="count_line_qty_gte_0"),
        ]

    def __str__(self) -> str:
        return f"{self.product_id}: {self.counted_quantity}"


class Transfer(models.Model):
    from_outlet = models.ForeignKey(Outlet, on_delete=models.PROTECT, related_name="+")
    to_outlet = models.ForeignKey(Outlet, on_delete=models.PROTECT, related_name="+")
    note = models.CharField(max_length=255, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [models.CheckConstraint(condition=~Q(from_outlet=models.F("to_outlet")), name="transfer_diff")]

    def __str__(self) -> str:
        return f"Transfer #{self.pk}"


class TransferLine(models.Model):
    transfer = models.ForeignKey(Transfer, on_delete=models.CASCADE, related_name="lines")
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="+")
    quantity = models.DecimalField(**QTY)
    unit_cost = models.DecimalField(**COST)

    class Meta:
        constraints = [models.CheckConstraint(condition=Q(quantity__gt=0), name="transfer_line_qty_gt_0")]

    def __str__(self) -> str:
        return f"{self.product_id} × {self.quantity}"


class Production(models.Model):
    """Daily 'quantity prepared' entry for a prepared item that tracks stock."""

    outlet = models.ForeignKey(Outlet, on_delete=models.PROTECT, related_name="+")
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="+")
    quantity = models.DecimalField(**QTY)
    unit_cost = models.DecimalField(**COST)
    business_date = models.DateField()
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [models.CheckConstraint(condition=Q(quantity__gt=0), name="production_qty_gt_0")]

    def __str__(self) -> str:
        return f"{self.product_id} × {self.quantity} on {self.business_date}"
