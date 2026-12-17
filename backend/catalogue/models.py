from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

from django.conf import settings
from django.core.validators import MinValueValidator, RegexValidator
from django.db import models
from django.db.models import Q
from django.db.models.functions import Lower

from core.models import Outlet

MONEY: dict[str, Any] = {"max_digits": 12, "decimal_places": 2}
COST: dict[str, Any] = {"max_digits": 14, "decimal_places": 4}
QTY: dict[str, Any] = {"max_digits": 14, "decimal_places": 3}


class Category(models.Model):
    name = models.CharField(max_length=80)
    sort_order = models.PositiveSmallIntegerField(default=100)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["sort_order", "name"]
        verbose_name_plural = "categories"
        constraints = [models.UniqueConstraint(Lower("name"), name="category_name_unique_ci")]

    def __str__(self) -> str:
        return self.name


class Unit(models.Model):
    name = models.CharField(max_length=40)
    symbol = models.CharField(max_length=12, unique=True)
    allow_decimal = models.BooleanField(default=False, help_text="e.g. kg or litre can be sold in fractions")

    class Meta:
        ordering = ["name"]

    def __str__(self) -> str:
        return self.symbol


class ProductType(models.TextChoices):
    PACKAGED = "packaged", "Packaged"
    PREPARED = "prepared", "Prepared"
    INGREDIENT = "ingredient", "Ingredient"


def product_image_path(instance: Product, filename: str) -> str:
    ext = filename.rsplit(".", 1)[-1].lower()
    return f"products/{uuid.uuid4().hex}.{ext}"


class Product(models.Model):
    name = models.CharField(max_length=120)
    sku = models.CharField(max_length=40, null=True, blank=True, unique=True)
    product_type = models.CharField(max_length=12, choices=ProductType.choices, default=ProductType.PACKAGED)
    category = models.ForeignKey(Category, null=True, blank=True, on_delete=models.PROTECT, related_name="products")
    unit = models.ForeignKey(Unit, on_delete=models.PROTECT, related_name="products")
    sale_price = models.DecimalField(**MONEY, default=Decimal("0"), validators=[MinValueValidator(Decimal("0"))])
    # Packaged/ingredient: last known purchase cost (reference only; stock uses the outlet's average cost).
    # Prepared: the estimated cost per item, used as cost of goods sold.
    cost_price = models.DecimalField(**COST, default=Decimal("0"), validators=[MinValueValidator(Decimal("0"))])
    track_stock = models.BooleanField(default=True)
    reorder_level = models.DecimalField(**QTY, default=Decimal("0"), validators=[MinValueValidator(Decimal("0"))])
    image = models.ImageField(upload_to=product_image_path, blank=True)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["name"]
        indexes = [models.Index(Lower("name"), name="product_name_lower_idx"), models.Index(fields=["product_type"])]
        constraints = [
            models.CheckConstraint(condition=Q(sale_price__gte=0), name="product_sale_price_gte_0"),
            models.CheckConstraint(condition=Q(cost_price__gte=0), name="product_cost_price_gte_0"),
            models.CheckConstraint(condition=Q(product_type__in=ProductType.values), name="product_type_valid"),
            # Packaged goods and ingredients always track stock.
            models.CheckConstraint(
                condition=Q(product_type=ProductType.PREPARED) | Q(track_stock=True), name="product_track_stock_rule"
            ),
        ]

    def __str__(self) -> str:
        return self.name

    @property
    def is_sellable(self) -> bool:
        return self.product_type != ProductType.INGREDIENT


barcode_validator = RegexValidator(r"^[\x21-\x7E]{1,64}$", "Barcodes use printable characters with no spaces.")


class ProductBarcode(models.Model):
    """A product can have several barcodes. Stored as text: leading zeros matter."""

    product = models.ForeignKey(Product, on_delete=models.CASCADE, related_name="barcodes")
    code = models.CharField(max_length=64, unique=True, validators=[barcode_validator])
    is_generated = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["id"]

    def __str__(self) -> str:
        return self.code


class OutletPrice(models.Model):
    """Optional selling price override for one outlet."""

    product = models.ForeignKey(Product, on_delete=models.CASCADE, related_name="outlet_prices")
    outlet = models.ForeignKey(Outlet, on_delete=models.PROTECT, related_name="+")
    sale_price = models.DecimalField(**MONEY, validators=[MinValueValidator(Decimal("0"))])

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["product", "outlet"], name="outlet_price_unique"),
            models.CheckConstraint(condition=Q(sale_price__gte=0), name="outlet_price_gte_0"),
        ]

    def __str__(self) -> str:
        return f"{self.product} @ {self.outlet}: {self.sale_price}"


class PriceHistory(models.Model):
    """Every change of a selling price or (estimated) cost. ``outlet`` is set for outlet overrides."""

    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="price_history")
    outlet = models.ForeignKey(Outlet, null=True, blank=True, on_delete=models.PROTECT, related_name="+")
    old_sale_price = models.DecimalField(**MONEY, null=True, blank=True)
    new_sale_price = models.DecimalField(**MONEY, null=True, blank=True)
    old_cost_price = models.DecimalField(**COST, null=True, blank=True)
    new_cost_price = models.DecimalField(**COST, null=True, blank=True)
    changed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    changed_at = models.DateTimeField(auto_now_add=True, db_index=True)
    note = models.CharField(max_length=120, blank=True)

    class Meta:
        ordering = ["-changed_at", "-id"]
        verbose_name_plural = "price history"

    def __str__(self) -> str:
        return f"{self.product} {self.changed_at:%Y-%m-%d}"
