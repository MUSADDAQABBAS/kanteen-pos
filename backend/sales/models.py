from __future__ import annotations

import uuid
from decimal import Decimal

from django.conf import settings
from django.db import models
from django.db.models import Q

from catalogue.models import COST, MONEY, QTY, Product
from core.models import Outlet, Terminal
from customers.models import Customer


class PaymentMethod(models.TextChoices):
    CASH = "cash", "Cash"
    CARD = "card", "Card"
    BANK = "bank", "Bank transfer"
    WALLET = "wallet", "Mobile wallet"
    CREDIT = "credit", "Customer credit"


# Methods that need a reference number (transaction id) to be recorded.
REFERENCE_METHODS = {PaymentMethod.WALLET, PaymentMethod.BANK}


class Shift(models.Model):
    class Status(models.TextChoices):
        OPEN = "open", "Open"
        CLOSED = "closed", "Closed"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    terminal = models.ForeignKey(Terminal, on_delete=models.PROTECT, related_name="shifts")
    outlet = models.ForeignKey(Outlet, on_delete=models.PROTECT, related_name="shifts")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="shifts")
    status = models.CharField(max_length=6, choices=Status.choices, default=Status.OPEN)
    opened_at = models.DateTimeField(auto_now_add=True)
    opening_cash = models.DecimalField(**MONEY)
    start_sequence = models.PositiveIntegerField(help_text="First receipt sequence number of this shift")
    closed_at = models.DateTimeField(null=True, blank=True)
    last_sequence = models.PositiveIntegerField(null=True, blank=True)
    counted_cash = models.DecimalField(**MONEY, null=True, blank=True)
    denominations = models.JSONField(default=dict, blank=True)
    expected_cash = models.DecimalField(**MONEY, null=True, blank=True)
    difference = models.DecimalField(**MONEY, null=True, blank=True)
    closing_note = models.CharField(max_length=255, blank=True)
    closed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = ["-opened_at"]
        indexes = [models.Index(fields=["outlet", "opened_at"])]
        constraints = [
            models.UniqueConstraint(
                fields=["terminal"], condition=Q(status="open"), name="one_open_shift_per_terminal"
            ),
            models.UniqueConstraint(fields=["user"], condition=Q(status="open"), name="one_open_shift_per_user"),
            models.CheckConstraint(condition=Q(opening_cash__gte=0), name="shift_opening_cash_gte_0"),
        ]

    def __str__(self) -> str:
        return f"Shift {self.terminal.code} {self.opened_at:%Y-%m-%d %H:%M}"


class CashMovement(models.Model):
    class Kind(models.TextChoices):
        IN = "in", "Cash in"
        OUT = "out", "Cash out"

    shift = models.ForeignKey(Shift, on_delete=models.PROTECT, related_name="cash_movements")
    kind = models.CharField(max_length=3, choices=Kind.choices)
    amount = models.DecimalField(**MONEY)
    reason = models.CharField(max_length=255)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at"]
        constraints = [models.CheckConstraint(condition=Q(amount__gt=0), name="cash_movement_gt_0")]

    def __str__(self) -> str:
        return f"{self.kind} {self.amount}"


class Sale(models.Model):
    class Status(models.TextChoices):
        COMPLETED = "completed", "Completed"
        VOIDED = "voided", "Voided"

    id = models.UUIDField(primary_key=True, editable=False, help_text="Created on the terminal")
    outlet = models.ForeignKey(Outlet, on_delete=models.PROTECT, related_name="sales")
    terminal = models.ForeignKey(Terminal, on_delete=models.PROTECT, related_name="sales")
    shift = models.ForeignKey(Shift, on_delete=models.PROTECT, related_name="sales")
    cashier = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="sales")
    customer = models.ForeignKey(Customer, null=True, blank=True, on_delete=models.PROTECT, related_name="sales")
    sequence = models.PositiveIntegerField()
    receipt_no = models.CharField(max_length=20, unique=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.COMPLETED)
    sold_at = models.DateTimeField(help_text="Time on the terminal when the sale was completed")
    created_at = models.DateTimeField(auto_now_add=True, help_text="Time the server received it")
    subtotal = models.DecimalField(**MONEY, help_text="Before discounts")
    discount_total = models.DecimalField(**MONEY, default=Decimal("0"))
    cart_discount = models.DecimalField(**MONEY, default=Decimal("0"))
    tax_total = models.DecimalField(**MONEY, default=Decimal("0"))
    total = models.DecimalField(**MONEY)
    cost_total = models.DecimalField(**MONEY, default=Decimal("0"))
    cash_tendered = models.DecimalField(**MONEY, default=Decimal("0"))
    change_given = models.DecimalField(**MONEY, default=Decimal("0"))
    note = models.CharField(max_length=255, blank=True)
    is_offline = models.BooleanField(default=False)
    price_flag = models.BooleanField(default=False, help_text="Sold at a price different from the server's")
    discount_flag = models.BooleanField(default=False, help_text="Discount above the seller's limit (offline)")
    catalogue_version = models.DateTimeField(null=True, blank=True)
    discount_approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    void_reason = models.CharField(max_length=255, blank=True)
    voided_at = models.DateTimeField(null=True, blank=True)
    voided_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    void_approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )

    class Meta:
        ordering = ["-sold_at"]
        indexes = [
            models.Index(fields=["outlet", "sold_at"]),
            models.Index(fields=["status", "sold_at"]),
            models.Index(fields=["shift", "status"]),
        ]
        constraints = [
            models.UniqueConstraint(fields=["terminal", "sequence"], name="sale_terminal_sequence_unique"),
            models.CheckConstraint(condition=Q(total__gte=0), name="sale_total_gte_0"),
            models.CheckConstraint(condition=Q(discount_total__gte=0), name="sale_discount_gte_0"),
            models.CheckConstraint(condition=Q(change_given__gte=0), name="sale_change_gte_0"),
        ]

    def __str__(self) -> str:
        return self.receipt_no


class SaleItem(models.Model):
    sale = models.ForeignKey(Sale, on_delete=models.PROTECT, related_name="items")
    line_no = models.PositiveSmallIntegerField()
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="+")
    product_name = models.CharField(max_length=120)
    quantity = models.DecimalField(**QTY)
    unit_price = models.DecimalField(**MONEY)
    expected_price = models.DecimalField(**MONEY, help_text="Server price when the sale arrived")
    line_subtotal = models.DecimalField(**MONEY)
    line_discount = models.DecimalField(**MONEY, default=Decimal("0"))
    cart_discount_share = models.DecimalField(**MONEY, default=Decimal("0"))
    tax = models.DecimalField(**MONEY, default=Decimal("0"))
    line_total = models.DecimalField(**MONEY, help_text="After discounts, tax included")
    unit_cost = models.DecimalField(**COST, help_text="Cost per unit at the moment of sale")
    cost_total = models.DecimalField(**MONEY)
    refunded_quantity = models.DecimalField(**QTY, default=Decimal("0"))

    class Meta:
        ordering = ["line_no"]
        indexes = [models.Index(fields=["product"])]
        constraints = [
            models.CheckConstraint(condition=Q(quantity__gt=0), name="sale_item_qty_gt_0"),
            models.CheckConstraint(condition=Q(unit_price__gte=0), name="sale_item_price_gte_0"),
            models.CheckConstraint(condition=Q(line_total__gte=0), name="sale_item_total_gte_0"),
            models.CheckConstraint(
                condition=Q(refunded_quantity__gte=0) & Q(refunded_quantity__lte=models.F("quantity")),
                name="sale_item_refunded_within_qty",
            ),
            models.UniqueConstraint(fields=["sale", "line_no"], name="sale_item_line_unique"),
        ]

    def __str__(self) -> str:
        return f"{self.product_name} × {self.quantity}"

    @property
    def price_mismatch(self) -> bool:
        return self.unit_price != self.expected_price


class Payment(models.Model):
    sale = models.ForeignKey(Sale, on_delete=models.PROTECT, related_name="payments")
    method = models.CharField(max_length=10, choices=PaymentMethod.choices)
    amount = models.DecimalField(**MONEY)
    reference = models.CharField(max_length=80, blank=True)

    class Meta:
        ordering = ["id"]
        indexes = [models.Index(fields=["method"])]
        constraints = [models.CheckConstraint(condition=Q(amount__gt=0), name="payment_amount_gt_0")]

    def __str__(self) -> str:
        return f"{self.method} {self.amount}"


class Refund(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    sale = models.ForeignKey(Sale, on_delete=models.PROTECT, related_name="refunds")
    outlet = models.ForeignKey(Outlet, on_delete=models.PROTECT, related_name="+")
    shift = models.ForeignKey(Shift, on_delete=models.PROTECT, related_name="refunds")
    method = models.CharField(max_length=10, choices=PaymentMethod.choices)
    reason = models.CharField(max_length=255)
    total = models.DecimalField(**MONEY)
    tax_total = models.DecimalField(**MONEY, default=Decimal("0"))
    cost_total = models.DecimalField(**MONEY, default=Decimal("0"))
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-created_at"]
        indexes = [models.Index(fields=["outlet", "created_at"])]
        constraints = [models.CheckConstraint(condition=Q(total__gte=0), name="refund_total_gte_0")]

    def __str__(self) -> str:
        return f"Refund {self.total} on {self.sale_id}"


class RefundItem(models.Model):
    refund = models.ForeignKey(Refund, on_delete=models.PROTECT, related_name="items")
    sale_item = models.ForeignKey(SaleItem, on_delete=models.PROTECT, related_name="refund_items")
    quantity = models.DecimalField(**QTY)
    amount = models.DecimalField(**MONEY, help_text="Money returned for this line, tax included")
    tax = models.DecimalField(**MONEY, default=Decimal("0"))
    unit_cost = models.DecimalField(**COST)
    cost_total = models.DecimalField(**MONEY)
    restock = models.BooleanField(help_text="True: back to stock. False: goes to waste.")

    class Meta:
        constraints = [models.CheckConstraint(condition=Q(quantity__gt=0), name="refund_item_qty_gt_0")]

    def __str__(self) -> str:
        return f"{self.sale_item_id} × {self.quantity}"


class HeldCart(models.Model):
    """A cart parked on a terminal. The terminal keeps its own copy so holds work offline."""

    id = models.UUIDField(primary_key=True, editable=False)
    terminal = models.ForeignKey(Terminal, on_delete=models.CASCADE, related_name="held_carts")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="+")
    label = models.CharField(max_length=80, blank=True)
    payload = models.JSONField()
    created_at = models.DateTimeField()
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["created_at"]

    def __str__(self) -> str:
        return self.label or str(self.id)


class SyncIssue(models.Model):
    """An offline sale the server could not accept. Kept for a manager to review; never discarded."""

    class Status(models.TextChoices):
        OPEN = "open", "Needs review"
        ACCEPTED = "accepted", "Accepted after retry"
        DISMISSED = "dismissed", "Dismissed"

    sale_id = models.UUIDField(unique=True)
    terminal = models.ForeignKey(Terminal, on_delete=models.PROTECT, related_name="+")
    outlet = models.ForeignKey(Outlet, on_delete=models.PROTECT, related_name="+")
    sequence = models.PositiveIntegerField(null=True, blank=True)
    receipt_no = models.CharField(max_length=20, blank=True)
    submitted_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    payload = models.JSONField()
    error = models.TextField()
    total = models.DecimalField(**MONEY, null=True, blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.OPEN)
    resolution_note = models.CharField(max_length=255, blank=True)
    resolved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    resolved_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(
                fields=["terminal", "sequence"], condition=Q(sequence__isnull=False), name="sync_issue_seq_unique"
            )
        ]

    def __str__(self) -> str:
        return f"Sync issue {self.receipt_no or self.sale_id}"
