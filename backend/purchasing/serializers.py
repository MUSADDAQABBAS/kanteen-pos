from __future__ import annotations

from decimal import Decimal
from typing import Any

from rest_framework import serializers

from catalogue.models import Product
from core.models import Outlet

from .models import PaymentMethod, Purchase, PurchaseItem, Supplier, SupplierPayment, SupplierReturn, SupplierReturnItem


class SupplierSerializer(serializers.ModelSerializer[Supplier]):
    balance = serializers.SerializerMethodField()

    class Meta:
        model = Supplier
        fields = [
            "id",
            "name",
            "contact_person",
            "phone",
            "email",
            "address",
            "notes",
            "opening_balance",
            "is_active",
            "balance",
            "created_at",
        ]
        read_only_fields = ["created_at"]

    def get_balance(self, s: Supplier) -> str | None:
        if not hasattr(s, "purchases_total"):
            return None
        a: Any = s
        opening = s.opening_balance if self.context.get("all_outlets", True) else 0
        bal = opening + a.purchases_total - a.payments_total - a.returns_total
        return f"{bal:.2f}"

    def validate_name(self, value: str) -> str:
        qs = Supplier.objects.filter(name__iexact=value.strip())
        if self.instance is not None:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("A supplier with this name already exists.")
        return value.strip()


class PurchaseItemSerializer(serializers.ModelSerializer[PurchaseItem]):
    product_name = serializers.CharField(source="product.name", read_only=True)
    unit_symbol = serializers.CharField(source="product.unit.symbol", read_only=True)

    class Meta:
        model = PurchaseItem
        fields = ["id", "product", "product_name", "unit_symbol", "quantity", "unit_cost", "line_total", "expiry_date"]


class PurchaseSerializer(serializers.ModelSerializer[Purchase]):
    supplier_name = serializers.CharField(source="supplier.name", read_only=True)
    outlet_name = serializers.CharField(source="outlet.name", read_only=True)
    created_by_name = serializers.CharField(source="created_by.name", read_only=True)
    items = PurchaseItemSerializer(many=True, read_only=True)
    item_count = serializers.IntegerField(read_only=True, default=None)
    paid = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True, default=None)

    class Meta:
        model = Purchase
        fields = [
            "id",
            "outlet",
            "outlet_name",
            "supplier",
            "supplier_name",
            "invoice_number",
            "purchase_date",
            "notes",
            "total",
            "paid",
            "item_count",
            "created_by_name",
            "created_at",
            "items",
        ]


class PurchaseListSerializer(PurchaseSerializer):
    class Meta(PurchaseSerializer.Meta):
        fields = [f for f in PurchaseSerializer.Meta.fields if f != "items"]


class PurchaseLineInput(serializers.Serializer[dict[str, Any]]):
    product = serializers.PrimaryKeyRelatedField(queryset=Product.objects.filter(is_active=True))
    quantity = serializers.DecimalField(max_digits=14, decimal_places=3, min_value=Decimal("0.001"))
    unit_cost = serializers.DecimalField(max_digits=14, decimal_places=4, min_value=Decimal("0"))
    expiry_date = serializers.DateField(required=False, allow_null=True)


class PurchaseCreateSerializer(serializers.Serializer[dict[str, Any]]):
    outlet = serializers.PrimaryKeyRelatedField(queryset=Outlet.objects.filter(is_active=True))
    supplier = serializers.PrimaryKeyRelatedField(queryset=Supplier.objects.all())
    invoice_number = serializers.CharField(max_length=60, required=False, allow_blank=True)
    purchase_date = serializers.DateField()
    notes = serializers.CharField(required=False, allow_blank=True, max_length=2000)
    items = PurchaseLineInput(many=True, min_length=1, max_length=500)  # type: ignore[call-arg]
    paid_amount = serializers.DecimalField(max_digits=14, decimal_places=2, required=False, min_value=Decimal("0"))
    payment_method = serializers.ChoiceField(choices=PaymentMethod.choices, required=False)
    payment_reference = serializers.CharField(max_length=80, required=False, allow_blank=True)


class SupplierPaymentSerializer(serializers.ModelSerializer[SupplierPayment]):
    supplier_name = serializers.CharField(source="supplier.name", read_only=True)
    created_by_name = serializers.CharField(source="created_by.name", read_only=True)
    amount = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal("0.01"))

    class Meta:
        model = SupplierPayment
        fields = [
            "id",
            "supplier",
            "supplier_name",
            "outlet",
            "purchase",
            "payment_date",
            "amount",
            "method",
            "reference",
            "notes",
            "created_by_name",
            "created_at",
        ]
        read_only_fields = ["purchase", "created_at"]


class SupplierReturnItemSerializer(serializers.ModelSerializer[SupplierReturnItem]):
    product_name = serializers.CharField(source="product.name", read_only=True)

    class Meta:
        model = SupplierReturnItem
        fields = ["id", "product", "product_name", "quantity", "unit_cost", "credit_amount"]


class SupplierReturnSerializer(serializers.ModelSerializer[SupplierReturn]):
    supplier_name = serializers.CharField(source="supplier.name", read_only=True)
    outlet_name = serializers.CharField(source="outlet.name", read_only=True)
    created_by_name = serializers.CharField(source="created_by.name", read_only=True)
    items = SupplierReturnItemSerializer(many=True, read_only=True)

    class Meta:
        model = SupplierReturn
        fields = [
            "id",
            "supplier",
            "supplier_name",
            "outlet",
            "outlet_name",
            "return_date",
            "reason",
            "credit_total",
            "created_by_name",
            "created_at",
            "items",
        ]


class ReturnLineInput(serializers.Serializer[dict[str, Any]]):
    product = serializers.PrimaryKeyRelatedField(queryset=Product.objects.all())
    quantity = serializers.DecimalField(max_digits=14, decimal_places=3, min_value=Decimal("0.001"))
    credit_amount = serializers.DecimalField(
        max_digits=12, decimal_places=2, required=False, allow_null=True, min_value=Decimal("0")
    )


class SupplierReturnCreateSerializer(serializers.Serializer[dict[str, Any]]):
    supplier = serializers.PrimaryKeyRelatedField(queryset=Supplier.objects.all())
    outlet = serializers.PrimaryKeyRelatedField(queryset=Outlet.objects.filter(is_active=True))
    return_date = serializers.DateField()
    reason = serializers.CharField(max_length=255)
    items = ReturnLineInput(many=True, min_length=1, max_length=200)  # type: ignore[call-arg]
