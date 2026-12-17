from __future__ import annotations

from decimal import Decimal
from typing import Any

from rest_framework import serializers

from catalogue.models import Product
from core.access import CostFieldsMixin
from core.models import Outlet

from .models import ADJUST_KINDS_SET, Production, StockCount, StockCountLine, StockMovement, Transfer


class MovementSerializer(CostFieldsMixin, serializers.ModelSerializer[StockMovement]):
    product_name = serializers.CharField(source="product.name", read_only=True)
    outlet_name = serializers.CharField(source="outlet.name", read_only=True)
    user_name = serializers.CharField(source="user.name", read_only=True, default=None)
    kind_label = serializers.CharField(source="get_kind_display", read_only=True)

    class Meta:
        model = StockMovement
        fields = [
            "id",
            "created_at",
            "product",
            "product_name",
            "outlet",
            "outlet_name",
            "kind",
            "kind_label",
            "quantity",
            "unit_cost",
            "value",
            "balance_after",
            "avg_cost_after",
            "reason",
            "reference_type",
            "reference_id",
            "user_name",
        ]
        cost_fields = ("unit_cost", "value", "avg_cost_after")


class AdjustSerializer(serializers.Serializer[dict[str, Any]]):
    outlet = serializers.PrimaryKeyRelatedField(queryset=Outlet.objects.filter(is_active=True))
    product = serializers.PrimaryKeyRelatedField(queryset=Product.objects.all())
    kind = serializers.ChoiceField(choices=sorted(ADJUST_KINDS_SET))
    quantity = serializers.DecimalField(max_digits=14, decimal_places=3)
    unit_cost = serializers.DecimalField(
        max_digits=14, decimal_places=4, required=False, allow_null=True, min_value=Decimal("0")
    )
    reason = serializers.CharField(max_length=255)


class ProductionItemSerializer(serializers.Serializer[dict[str, Any]]):
    product = serializers.PrimaryKeyRelatedField(queryset=Product.objects.all())
    quantity = serializers.DecimalField(max_digits=14, decimal_places=3, min_value=Decimal("0.001"))


class ProductionSerializer(serializers.Serializer[dict[str, Any]]):
    outlet = serializers.PrimaryKeyRelatedField(queryset=Outlet.objects.filter(is_active=True))
    business_date = serializers.DateField()
    items = ProductionItemSerializer(many=True, min_length=1, max_length=200)  # type: ignore[call-arg]


class ProductionListSerializer(serializers.ModelSerializer[Production]):
    product_name = serializers.CharField(source="product.name", read_only=True)
    created_by_name = serializers.CharField(source="created_by.name", read_only=True)

    class Meta:
        model = Production
        fields = [
            "id",
            "outlet",
            "product",
            "product_name",
            "quantity",
            "business_date",
            "created_by_name",
            "created_at",
        ]


class CountLineSerializer(CostFieldsMixin, serializers.ModelSerializer[Any]):
    product_name = serializers.CharField(source="product.name", read_only=True)
    unit_symbol = serializers.CharField(source="product.unit.symbol", read_only=True)
    difference = serializers.SerializerMethodField()

    class Meta:
        model = StockCountLine
        fields = [
            "id",
            "product",
            "product_name",
            "unit_symbol",
            "counted_quantity",
            "expected_quantity",
            "difference",
            "unit_cost",
        ]
        cost_fields = ("unit_cost",)

    def get_difference(self, line: Any) -> str | None:
        if line.expected_quantity is None:
            return None
        return str(line.counted_quantity - line.expected_quantity)


class CountSerializer(serializers.ModelSerializer[Any]):
    outlet_name = serializers.CharField(source="outlet.name", read_only=True)
    created_by_name = serializers.CharField(source="created_by.name", read_only=True)
    posted_by_name = serializers.CharField(source="posted_by.name", read_only=True, default=None)
    line_count = serializers.IntegerField(read_only=True, default=None)

    class Meta:
        model = StockCount
        fields = [
            "id",
            "outlet",
            "outlet_name",
            "status",
            "note",
            "created_by_name",
            "created_at",
            "posted_by_name",
            "posted_at",
            "line_count",
        ]
        read_only_fields = ["status", "created_at", "posted_at"]


class CountLinesInput(serializers.Serializer[dict[str, Any]]):
    lines = ProductionItemSerializer(many=True, min_length=1, max_length=2000)  # type: ignore[call-arg]

    def validate_lines(self, value: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return value


class TransferLineInput(serializers.Serializer[dict[str, Any]]):
    product = serializers.PrimaryKeyRelatedField(queryset=Product.objects.all())
    quantity = serializers.DecimalField(max_digits=14, decimal_places=3, min_value=Decimal("0.001"))


class TransferInput(serializers.Serializer[dict[str, Any]]):
    from_outlet = serializers.PrimaryKeyRelatedField(queryset=Outlet.objects.filter(is_active=True))
    to_outlet = serializers.PrimaryKeyRelatedField(queryset=Outlet.objects.filter(is_active=True))
    note = serializers.CharField(max_length=255, required=False, allow_blank=True, default="")
    lines = TransferLineInput(many=True, min_length=1, max_length=500)  # type: ignore[call-arg]


class TransferSerializer(serializers.ModelSerializer[Any]):
    from_outlet_name = serializers.CharField(source="from_outlet.name", read_only=True)
    to_outlet_name = serializers.CharField(source="to_outlet.name", read_only=True)
    created_by_name = serializers.CharField(source="created_by.name", read_only=True)
    lines = serializers.SerializerMethodField()

    class Meta:
        model = Transfer
        fields = [
            "id",
            "from_outlet",
            "from_outlet_name",
            "to_outlet",
            "to_outlet_name",
            "note",
            "created_by_name",
            "created_at",
            "lines",
        ]

    def get_lines(self, t: Any) -> list[dict[str, Any]]:
        return [
            {"product": ln.product_id, "product_name": ln.product.name, "quantity": str(ln.quantity)}
            for ln in t.lines.all()
        ]
