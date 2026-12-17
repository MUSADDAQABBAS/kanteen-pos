from __future__ import annotations

from decimal import Decimal

from rest_framework import serializers

from .models import Expense, ExpenseCategory


class ExpenseCategorySerializer(serializers.ModelSerializer[ExpenseCategory]):
    class Meta:
        model = ExpenseCategory
        fields = ["id", "name", "is_active"]


class ExpenseSerializer(serializers.ModelSerializer[Expense]):
    category_name = serializers.CharField(source="category.name", read_only=True)
    outlet_name = serializers.CharField(source="outlet.name", read_only=True)
    created_by_name = serializers.CharField(source="created_by.name", read_only=True)
    amount = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal("0.01"))
    receipt = serializers.FileField(read_only=True)
    payment_method = serializers.ChoiceField(choices=["cash", "bank", "card", "wallet", "cheque"], default="cash")

    class Meta:
        model = Expense
        fields = [
            "id",
            "outlet",
            "outlet_name",
            "category",
            "category_name",
            "expense_date",
            "amount",
            "description",
            "payee",
            "payment_method",
            "receipt",
            "is_void",
            "void_reason",
            "created_by_name",
            "created_at",
        ]
        read_only_fields = ["is_void", "void_reason", "created_at"]
