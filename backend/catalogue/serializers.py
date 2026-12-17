from __future__ import annotations

from decimal import Decimal
from typing import Any

from rest_framework import serializers

from core.access import CostFieldsMixin
from core.models import Outlet

from .models import Category, PriceHistory, Product, ProductType, Unit


class CategorySerializer(serializers.ModelSerializer[Category]):
    class Meta:
        model = Category
        fields = ["id", "name", "sort_order", "is_active"]

    def validate_name(self, value: str) -> str:
        qs = Category.objects.filter(name__iexact=value.strip())
        if self.instance is not None:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("A category with this name already exists.")
        return value.strip()


class UnitSerializer(serializers.ModelSerializer[Unit]):
    class Meta:
        model = Unit
        fields = ["id", "name", "symbol", "allow_decimal"]


class OutletPriceSerializer(serializers.Serializer[dict[str, Any]]):
    outlet = serializers.PrimaryKeyRelatedField(queryset=Outlet.objects.all())
    sale_price = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal("0"))

    def to_representation(self, instance: Any) -> dict[str, Any]:
        return {"outlet": instance.outlet_id, "sale_price": f"{instance.sale_price:.2f}"}


class BarcodeListField(serializers.ListField):
    """Write: list of codes. Read: the product's barcode codes."""

    def get_attribute(self, instance: Product) -> list[str]:
        return [b.code for b in instance.barcodes.all()]


class ProductSerializer(CostFieldsMixin, serializers.ModelSerializer[Product]):
    category_name = serializers.CharField(source="category.name", read_only=True, default=None)
    unit_symbol = serializers.CharField(source="unit.symbol", read_only=True)
    allow_decimal = serializers.BooleanField(source="unit.allow_decimal", read_only=True)
    barcodes = BarcodeListField(child=serializers.CharField(max_length=64), required=False, max_length=20)
    outlet_prices = OutletPriceSerializer(many=True, required=False)
    stock_quantity = serializers.DecimalField(max_digits=14, decimal_places=3, read_only=True, default=None)
    avg_cost = serializers.DecimalField(max_digits=14, decimal_places=4, read_only=True, default=None)
    needs_count = serializers.BooleanField(read_only=True, default=None)
    image = serializers.ImageField(read_only=True)

    class Meta:
        model = Product
        fields = [
            "id",
            "name",
            "sku",
            "product_type",
            "category",
            "category_name",
            "unit",
            "unit_symbol",
            "allow_decimal",
            "sale_price",
            "cost_price",
            "track_stock",
            "reorder_level",
            "image",
            "is_active",
            "barcodes",
            "outlet_prices",
            "stock_quantity",
            "avg_cost",
            "needs_count",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["created_at", "updated_at"]
        cost_fields = ("cost_price", "avg_cost")

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        ptype = attrs.get("product_type", getattr(self.instance, "product_type", ProductType.PACKAGED))
        sale = attrs.get("sale_price", getattr(self.instance, "sale_price", None))
        if ptype != ProductType.INGREDIENT and (sale is None or sale <= 0):
            raise serializers.ValidationError({"sale_price": "Enter a selling price above zero."})
        unit = attrs.get("unit", getattr(self.instance, "unit", None))
        reorder = attrs.get("reorder_level")
        if unit is not None and reorder is not None and not unit.allow_decimal and reorder != reorder.to_integral():
            raise serializers.ValidationError({"reorder_level": f"{unit.symbol} is counted in whole numbers."})
        return attrs


class POSProductSerializer(serializers.ModelSerializer[Product]):
    """What a terminal caches for selling: never includes cost."""

    category_name = serializers.CharField(source="category.name", read_only=True, default=None)
    unit_symbol = serializers.CharField(source="unit.symbol", read_only=True)
    allow_decimal = serializers.BooleanField(source="unit.allow_decimal", read_only=True)
    price = serializers.SerializerMethodField()
    barcodes = serializers.SerializerMethodField()
    image = serializers.ImageField(read_only=True)

    class Meta:
        model = Product
        fields = [
            "id",
            "name",
            "product_type",
            "category",
            "category_name",
            "unit_symbol",
            "allow_decimal",
            "price",
            "barcodes",
            "image",
            "updated_at",
        ]

    def get_price(self, p: Product) -> str:
        outlet_id = self.context["outlet_id"]
        for op in p.outlet_prices.all():
            if op.outlet_id == outlet_id:
                return f"{op.sale_price:.2f}"
        return f"{p.sale_price:.2f}"

    def get_barcodes(self, p: Product) -> list[str]:
        return [b.code for b in p.barcodes.all()]


class PriceHistorySerializer(CostFieldsMixin, serializers.ModelSerializer[PriceHistory]):
    outlet_name = serializers.CharField(source="outlet.name", read_only=True, default=None)
    changed_by_name = serializers.CharField(source="changed_by.name", read_only=True, default=None)

    class Meta:
        model = PriceHistory
        fields = [
            "id",
            "outlet",
            "outlet_name",
            "old_sale_price",
            "new_sale_price",
            "old_cost_price",
            "new_cost_price",
            "changed_by_name",
            "changed_at",
            "note",
        ]
        cost_fields = ("old_cost_price", "new_cost_price")


class BulkPriceSerializer(serializers.Serializer[dict[str, Any]]):
    product_ids = serializers.ListField(child=serializers.IntegerField(), min_length=1, max_length=2000)
    mode = serializers.ChoiceField(choices=["set", "percent", "amount"])
    value = serializers.DecimalField(max_digits=12, decimal_places=2)
    round_to = serializers.DecimalField(max_digits=8, decimal_places=2, required=False, allow_null=True)
