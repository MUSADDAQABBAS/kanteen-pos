from __future__ import annotations

from rest_framework import serializers

from .models import CreditEntry, Customer


class CustomerSerializer(serializers.ModelSerializer[Customer]):
    available_credit = serializers.SerializerMethodField()

    class Meta:
        model = Customer
        fields = [
            "id",
            "name",
            "kind",
            "code",
            "phone",
            "credit_limit",
            "balance",
            "available_credit",
            "notes",
            "is_active",
            "created_at",
        ]
        read_only_fields = ["balance", "created_at"]

    def get_available_credit(self, c: Customer) -> str:
        return f"{max(c.credit_limit - c.balance, 0):.2f}"

    def validate_code(self, value: str | None) -> str | None:
        return value.strip() or None if value else None


class CreditEntrySerializer(serializers.ModelSerializer[CreditEntry]):
    kind_label = serializers.CharField(source="get_kind_display", read_only=True)
    receipt_no = serializers.CharField(source="sale.receipt_no", read_only=True, default=None)
    outlet_name = serializers.CharField(source="outlet.name", read_only=True, default=None)
    created_by_name = serializers.CharField(source="created_by.name", read_only=True)

    class Meta:
        model = CreditEntry
        fields = [
            "id",
            "kind",
            "kind_label",
            "amount",
            "balance_after",
            "receipt_no",
            "outlet_name",
            "method",
            "reference",
            "note",
            "created_by_name",
            "created_at",
        ]
