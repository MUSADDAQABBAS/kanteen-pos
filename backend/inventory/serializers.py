from __future__ import annotations

from decimal import Decimal
from typing import Any

from rest_framework import serializers

from catalogue.models import Product
from core.access import CostFieldsMixin
from core.models import Outlet

from .models import ADJUST_KINDS_SET, Production, StockMovement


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
