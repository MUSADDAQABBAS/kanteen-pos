from __future__ import annotations

from decimal import Decimal
from typing import Any

from django.contrib.auth.hashers import check_password, make_password
from django.contrib.auth.models import AbstractUser, UserManager
from django.core.validators import MaxValueValidator, MinValueValidator, RegexValidator
from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower


class Role(models.TextChoices):
    OWNER = "owner", "Owner"
    MANAGER = "manager", "Manager"
    CASHIER = "cashier", "Cashier"


class Outlet(models.Model):
    code = models.CharField(
        max_length=8,
        unique=True,
        validators=[RegexValidator(r"^[A-Z0-9]{1,8}$", "Use 1-8 capital letters or digits.")],
    )
    name = models.CharField(max_length=120, unique=True)
    address = models.CharField(max_length=255, blank=True)
    phone = models.CharField(max_length=40, blank=True)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]

    def __str__(self) -> str:
        return self.name


class Terminal(models.Model):
    outlet = models.ForeignKey(Outlet, on_delete=models.PROTECT, related_name="terminals")
    code = models.CharField(
        max_length=6,
        unique=True,
        validators=[RegexValidator(r"^[A-Z0-9]{1,6}$", "Use 1-6 capital letters or digits.")],
    )
    name = models.CharField(max_length=80)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["code"]

    def __str__(self) -> str:
        return f"{self.code} ({self.outlet.name})"


class CampusUserManager(UserManager["User"]):
    pass


class User(AbstractUser):
    role = models.CharField(max_length=10, choices=Role.choices, default=Role.CASHIER)
    display_name = models.CharField(max_length=120, blank=True)
    outlets = models.ManyToManyField(Outlet, blank=True, related_name="users")
    pin_hash = models.CharField(max_length=128, blank=True)

    objects = CampusUserManager()  # type: ignore[misc]

    class Meta:
        ordering = ["username"]
        constraints = [models.CheckConstraint(condition=Q(role__in=Role.values), name="user_role_valid")]

    def __str__(self) -> str:
        return self.display_name or self.username

    @property
    def name(self) -> str:
        return self.display_name or self.get_full_name() or self.username

    @property
    def is_owner(self) -> bool:
        return self.role == Role.OWNER

    @property
    def is_manager(self) -> bool:
        return self.role == Role.MANAGER

    @property
    def is_cashier(self) -> bool:
        return self.role == Role.CASHIER

    def set_pin(self, raw_pin: str) -> None:
        self.pin_hash = make_password(raw_pin)

    def check_pin(self, raw_pin: str) -> bool:
        return bool(self.pin_hash) and check_password(raw_pin, self.pin_hash)

    @property
    def has_pin(self) -> bool:
        return bool(self.pin_hash)


def _logo_path(instance: Any, filename: str) -> str:
    ext = filename.rsplit(".", 1)[-1].lower()
    return f"branding/logo.{ext}"


class BusinessSettings(models.Model):
    """Single-row table with business-wide configuration."""

    business_name = models.CharField(max_length=120, default="CampusMart")
    address = models.CharField(max_length=255, blank=True)
    phone = models.CharField(max_length=40, blank=True)
    tax_number = models.CharField(max_length=40, blank=True)
    currency_symbol = models.CharField(max_length=8, default="Rs")
    tax_rate = models.DecimalField(
        max_digits=5,
        decimal_places=2,
        default=Decimal("0"),
        validators=[MinValueValidator(Decimal("0")), MaxValueValidator(Decimal("50"))],
    )
    receipt_header = models.TextField(blank=True)
    receipt_footer = models.TextField(blank=True, default="Thank you! Please come again.")
    logo = models.ImageField(upload_to=_logo_path, blank=True)
    manager_discount_limit_pct = models.DecimalField(
        max_digits=5,
        decimal_places=2,
        default=Decimal("20"),
        validators=[MinValueValidator(Decimal("0")), MaxValueValidator(Decimal("100"))],
    )
    cashier_discount_limit_pct = models.DecimalField(
        max_digits=5,
        decimal_places=2,
        default=Decimal("5"),
        validators=[MinValueValidator(Decimal("0")), MaxValueValidator(Decimal("100"))],
    )
    manager_can_see_cost = models.BooleanField(default=True)
    scanner_max_interval_ms = models.PositiveSmallIntegerField(
        default=35, validators=[MinValueValidator(5), MaxValueValidator(200)]
    )
    scanner_min_length = models.PositiveSmallIntegerField(
        default=4, validators=[MinValueValidator(1), MaxValueValidator(30)]
    )
    expiry_alert_days = models.PositiveSmallIntegerField(default=7)
    quick_cash_amounts = models.JSONField(default=list)  # e.g. [500, 1000, 5000]
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name_plural = "business settings"
        constraints = [models.CheckConstraint(condition=Q(id=1), name="business_settings_singleton")]

    def __str__(self) -> str:
        return self.business_name

    def save(self, *args: Any, **kwargs: Any) -> None:
        self.pk = 1
        super().save(*args, **kwargs)

    @classmethod
    def load(cls) -> BusinessSettings:
        obj, _ = cls.objects.get_or_create(pk=1, defaults={"quick_cash_amounts": [500, 1000, 5000]})
        return obj


class AuditLog(models.Model):
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    user = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    username = models.CharField(max_length=150, blank=True)  # kept even if the user is renamed
    action = models.CharField(max_length=60, db_index=True)
    entity_type = models.CharField(max_length=60, blank=True)
    entity_id = models.CharField(max_length=64, blank=True)
    entity_label = models.CharField(max_length=255, blank=True)
    outlet = models.ForeignKey(Outlet, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    old_values = models.JSONField(null=True, blank=True)
    new_values = models.JSONField(null=True, blank=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        indexes = [models.Index(fields=["entity_type", "entity_id"])]

    def __str__(self) -> str:
        return f"{self.action} {self.entity_type} {self.entity_id}"


class NotificationKind(models.TextChoices):
    LOW_STOCK = "low_stock", "Low stock"
    NEGATIVE_STOCK = "negative_stock", "Negative stock"
    EXPIRY = "expiry", "Expiry"
    PRICE_MISMATCH = "price_mismatch", "Price difference"
    SYNC_ISSUE = "sync_issue", "Sale needs review"
    CASH_DIFFERENCE = "cash_difference", "Cash difference"
    BACKUP = "backup", "Backup"
    ACCOUNT_REQUEST = "account_request", "Account request"


class NotificationLevel(models.TextChoices):
    INFO = "info", "Info"
    WARNING = "warning", "Warning"
    CRITICAL = "critical", "Critical"


class Notification(models.Model):
    kind = models.CharField(max_length=30, choices=NotificationKind.choices)
    level = models.CharField(max_length=10, choices=NotificationLevel.choices, default=NotificationLevel.INFO)
    outlet = models.ForeignKey(Outlet, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    title = models.CharField(max_length=200)
    message = models.TextField(blank=True)
    link = models.CharField(max_length=200, blank=True)
    dedupe_key = models.CharField(max_length=120, null=True, blank=True, unique=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    resolved_at = models.DateTimeField(null=True, blank=True)
    read_by = models.ManyToManyField(User, blank=True, related_name="read_notifications")

    class Meta:
        ordering = ["-created_at", "-id"]

    def __str__(self) -> str:
        return self.title


class AccountRequest(models.Model):
    """Someone asked for a staff account from the login page. Nobody can sign in until the owner approves."""

    class Status(models.TextChoices):
        PENDING = "pending", "Waiting for approval"
        APPROVED = "approved", "Approved"
        REJECTED = "rejected", "Rejected"

    username = models.CharField(max_length=150)
    display_name = models.CharField(max_length=120)
    phone = models.CharField(max_length=40, blank=True)
    message = models.CharField(max_length=255, blank=True, help_text="Which outlet / job, in their words")
    password_hash = models.CharField(max_length=128)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.PENDING)
    created_at = models.DateTimeField(auto_now_add=True)
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    decided_by = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    decided_at = models.DateTimeField(null=True, blank=True)
    decision_note = models.CharField(max_length=255, blank=True)
    user = models.ForeignKey(User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["-created_at"]
        constraints = [
            models.UniqueConstraint(
                Lower("username"), condition=Q(status="pending"), name="account_request_pending_username_unique"
            )
        ]

    def __str__(self) -> str:
        return f"{self.display_name} ({self.username})"
