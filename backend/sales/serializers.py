from __future__ import annotations

from decimal import Decimal
from typing import Any

from rest_framework import serializers

from core.access import CostFieldsMixin

from .models import CashMovement, HeldCart, Payment, PaymentMethod, Refund, RefundItem, Sale, SaleItem, Shift, SyncIssue
from .services import DENOMINATIONS, ItemIn, PaymentIn, SaleIn

MONEY: dict[str, Any] = {"max_digits": 12, "decimal_places": 2}


# --- Input -----------------------------------------------------------------------------------


class ItemInput(serializers.Serializer[dict[str, Any]]):
    product = serializers.IntegerField()
    quantity = serializers.DecimalField(max_digits=14, decimal_places=3, min_value=Decimal("0.001"))
    unit_price = serializers.DecimalField(**MONEY, min_value=Decimal("0"))
    discount = serializers.DecimalField(**MONEY, min_value=Decimal("0"), required=False, default=Decimal("0"))


class PaymentInput(serializers.Serializer[dict[str, Any]]):
    method = serializers.ChoiceField(choices=PaymentMethod.choices)
    amount = serializers.DecimalField(**MONEY, min_value=Decimal("0.01"))
    reference = serializers.CharField(max_length=80, required=False, allow_blank=True, default="")


class ApprovalInput(serializers.Serializer[dict[str, Any]]):
    username = serializers.CharField(max_length=150)
    pin = serializers.CharField(max_length=6)


class SaleInput(serializers.Serializer[dict[str, Any]]):
    id = serializers.UUIDField()
    terminal = serializers.IntegerField()
    shift = serializers.UUIDField()
    sequence = serializers.IntegerField(min_value=1)
    receipt_no = serializers.CharField(max_length=20)
    sold_at = serializers.DateTimeField()
    items = ItemInput(many=True, min_length=1, max_length=300)  # type: ignore[call-arg]
    payments = PaymentInput(many=True, min_length=1, max_length=10)  # type: ignore[call-arg]
    cart_discount = serializers.DecimalField(**MONEY, min_value=Decimal("0"), required=False, default=Decimal("0"))
    cash_tendered = serializers.DecimalField(**MONEY, min_value=Decimal("0"), required=False, default=Decimal("0"))
    customer = serializers.IntegerField(required=False, allow_null=True)
    note = serializers.CharField(max_length=255, required=False, allow_blank=True, default="")
    offline = serializers.BooleanField(required=False, default=False)
    catalogue_version = serializers.DateTimeField(required=False, allow_null=True)
    total = serializers.DecimalField(**MONEY, required=False, allow_null=True)
    approval = ApprovalInput(required=False, allow_null=True)

    def to_sale_in(self, raw: dict[str, Any]) -> SaleIn:
        d = self.validated_data
        approval = d.get("approval") or {}
        return SaleIn(
            id=d["id"],
            terminal=d["terminal"],
            shift=d["shift"],
            sequence=d["sequence"],
            receipt_no=d["receipt_no"],
            sold_at=d["sold_at"],
            items=[ItemIn(**i) for i in d["items"]],
            payments=[PaymentIn(**p) for p in d["payments"]],
            cart_discount=d["cart_discount"],
            cash_tendered=d["cash_tendered"],
            customer=d.get("customer"),
            note=d["note"],
            offline=d["offline"],
            catalogue_version=d.get("catalogue_version"),
            client_total=d.get("total"),
            approver_username=approval.get("username", ""),
            approver_pin=approval.get("pin", ""),
            raw=raw,
        )


class VoidInput(serializers.Serializer[dict[str, Any]]):
    reason = serializers.CharField(max_length=255)
    approval = ApprovalInput(required=False, allow_null=True)


class RefundLineInput(serializers.Serializer[dict[str, Any]]):
    sale_item = serializers.IntegerField()
    quantity = serializers.DecimalField(max_digits=14, decimal_places=3, min_value=Decimal("0.001"))
    restock = serializers.BooleanField()


class RefundInput(serializers.Serializer[dict[str, Any]]):
    shift = serializers.UUIDField()
    method = serializers.ChoiceField(choices=PaymentMethod.choices)
    reason = serializers.CharField(max_length=255)
    items = RefundLineInput(many=True, min_length=1, max_length=300)  # type: ignore[call-arg]
    approval = ApprovalInput(required=False, allow_null=True)


class OpenShiftInput(serializers.Serializer[dict[str, Any]]):
    terminal = serializers.IntegerField()
    opening_cash = serializers.DecimalField(**MONEY, min_value=Decimal("0"))


class CashInput(serializers.Serializer[dict[str, Any]]):
    kind = serializers.ChoiceField(choices=CashMovement.Kind.choices)
    amount = serializers.DecimalField(**MONEY, min_value=Decimal("0.01"))
    reason = serializers.CharField(max_length=255)


class CloseShiftInput(serializers.Serializer[dict[str, Any]]):
    denominations = serializers.DictField(child=serializers.IntegerField(min_value=0, max_value=100000))
    last_sequence = serializers.IntegerField(min_value=0)
    note = serializers.CharField(max_length=255, required=False, allow_blank=True, default="")

    def validate_denominations(self, value: dict[str, int]) -> dict[str, int]:
        allowed = {str(d) for d in DENOMINATIONS}
        if set(value) - allowed:
            raise serializers.ValidationError("Unknown note or coin.")
        return value


# --- Output ----------------------------------------------------------------------------------


class SaleItemSerializer(CostFieldsMixin, serializers.ModelSerializer[SaleItem]):
    class Meta:
        model = SaleItem
        fields = [
            "id",
            "line_no",
            "product",
            "product_name",
            "quantity",
            "unit_price",
            "expected_price",
            "line_subtotal",
            "line_discount",
            "cart_discount_share",
            "tax",
            "line_total",
            "refunded_quantity",
            "unit_cost",
            "cost_total",
        ]
        cost_fields = ("unit_cost", "cost_total")


class PaymentSerializer(serializers.ModelSerializer[Payment]):
    class Meta:
        model = Payment
        fields = ["method", "amount", "reference"]


class RefundItemSerializer(CostFieldsMixin, serializers.ModelSerializer[RefundItem]):
    product_name = serializers.CharField(source="sale_item.product_name", read_only=True)

    class Meta:
        model = RefundItem
        fields = ["id", "sale_item", "product_name", "quantity", "amount", "tax", "restock", "unit_cost", "cost_total"]
        cost_fields = ("unit_cost", "cost_total")


class RefundSerializer(CostFieldsMixin, serializers.ModelSerializer[Refund]):
    items = serializers.SerializerMethodField()
    receipt_no = serializers.CharField(source="sale.receipt_no", read_only=True)
    created_by_name = serializers.CharField(source="created_by.name", read_only=True)
    approved_by_name = serializers.CharField(source="approved_by.name", read_only=True, default=None)
    outlet_name = serializers.CharField(source="outlet.name", read_only=True)

    class Meta:
        model = Refund
        fields = [
            "id",
            "sale",
            "receipt_no",
            "outlet",
            "outlet_name",
            "method",
            "reason",
            "total",
            "tax_total",
            "cost_total",
            "created_by_name",
            "approved_by_name",
            "created_at",
            "items",
        ]
        cost_fields = ("cost_total",)

    def get_items(self, r: Refund) -> list[dict[str, Any]]:
        return RefundItemSerializer(r.items.all(), many=True, context=self.context).data  # type: ignore[return-value]


class SaleSerializer(CostFieldsMixin, serializers.ModelSerializer[Sale]):
    items = serializers.SerializerMethodField()
    payments = PaymentSerializer(many=True, read_only=True)
    refunds = serializers.SerializerMethodField()
    cashier_name = serializers.CharField(source="cashier.name", read_only=True)
    terminal_code = serializers.CharField(source="terminal.code", read_only=True)
    outlet_name = serializers.CharField(source="outlet.name", read_only=True)
    customer_name = serializers.CharField(source="customer.name", read_only=True, default=None)
    voided_by_name = serializers.CharField(source="voided_by.name", read_only=True, default=None)
    shift_open = serializers.SerializerMethodField()

    class Meta:
        model = Sale
        fields = [
            "id",
            "receipt_no",
            "sequence",
            "status",
            "outlet",
            "outlet_name",
            "terminal",
            "terminal_code",
            "shift",
            "shift_open",
            "cashier",
            "cashier_name",
            "customer",
            "customer_name",
            "sold_at",
            "created_at",
            "subtotal",
            "discount_total",
            "cart_discount",
            "tax_total",
            "total",
            "cash_tendered",
            "change_given",
            "note",
            "is_offline",
            "price_flag",
            "discount_flag",
            "void_reason",
            "voided_at",
            "voided_by_name",
            "items",
            "payments",
            "refunds",
            "cost_total",
        ]
        cost_fields = ("cost_total",)

    def get_items(self, s: Sale) -> list[dict[str, Any]]:
        return SaleItemSerializer(s.items.all(), many=True, context=self.context).data  # type: ignore[return-value]

    def get_refunds(self, s: Sale) -> list[dict[str, Any]]:
        return RefundSerializer(s.refunds.all(), many=True, context=self.context).data  # type: ignore[return-value]

    def get_shift_open(self, s: Sale) -> bool:
        return s.shift.status == Shift.Status.OPEN


class SaleListSerializer(CostFieldsMixin, serializers.ModelSerializer[Sale]):
    cashier_name = serializers.CharField(source="cashier.name", read_only=True)
    terminal_code = serializers.CharField(source="terminal.code", read_only=True)
    outlet_name = serializers.CharField(source="outlet.name", read_only=True)
    customer_name = serializers.CharField(source="customer.name", read_only=True, default=None)
    item_count = serializers.IntegerField(read_only=True, default=None)

    class Meta:
        model = Sale
        fields = [
            "id",
            "receipt_no",
            "status",
            "outlet_name",
            "terminal_code",
            "cashier_name",
            "customer_name",
            "sold_at",
            "total",
            "discount_total",
            "is_offline",
            "price_flag",
            "discount_flag",
            "item_count",
            "cost_total",
        ]
        cost_fields = ("cost_total",)


class ShiftSerializer(serializers.ModelSerializer[Shift]):
    terminal_code = serializers.CharField(source="terminal.code", read_only=True)
    outlet_name = serializers.CharField(source="outlet.name", read_only=True)
    user_name = serializers.CharField(source="user.name", read_only=True)
    closed_by_name = serializers.CharField(source="closed_by.name", read_only=True, default=None)

    class Meta:
        model = Shift
        fields = [
            "id",
            "terminal",
            "terminal_code",
            "outlet",
            "outlet_name",
            "user",
            "user_name",
            "status",
            "opened_at",
            "opening_cash",
            "start_sequence",
            "closed_at",
            "last_sequence",
            "counted_cash",
            "denominations",
            "expected_cash",
            "difference",
            "closing_note",
            "closed_by_name",
        ]

    def to_representation(self, instance: Shift) -> dict[str, Any]:
        data = super().to_representation(instance)
        if instance.status == Shift.Status.OPEN:
            # The cashier counts the drawer before seeing what is expected.
            data["expected_cash"] = None
        return data


class CashMovementSerializer(serializers.ModelSerializer[CashMovement]):
    user_name = serializers.CharField(source="user.name", read_only=True)

    class Meta:
        model = CashMovement
        fields = ["id", "kind", "amount", "reason", "user_name", "created_at"]


class HeldCartSerializer(serializers.ModelSerializer[HeldCart]):
    id = serializers.UUIDField()
    user_name = serializers.CharField(source="user.name", read_only=True)

    class Meta:
        model = HeldCart
        fields = ["id", "terminal", "label", "payload", "created_at", "updated_at", "user_name"]
        read_only_fields = ["updated_at"]


class SyncIssueSerializer(serializers.ModelSerializer[SyncIssue]):
    lines = serializers.SerializerMethodField()
    terminal_code = serializers.CharField(source="terminal.code", read_only=True)
    outlet_name = serializers.CharField(source="outlet.name", read_only=True)
    submitted_by_name = serializers.CharField(source="submitted_by.name", read_only=True)
    resolved_by_name = serializers.CharField(source="resolved_by.name", read_only=True, default=None)

    class Meta:
        model = SyncIssue
        fields = [
            "id",
            "sale_id",
            "terminal",
            "terminal_code",
            "outlet",
            "outlet_name",
            "sequence",
            "receipt_no",
            "submitted_by_name",
            "payload",
            "lines",
            "error",
            "total",
            "status",
            "resolution_note",
            "resolved_by_name",
            "resolved_at",
            "created_at",
        ]

    def get_lines(self, issue: SyncIssue) -> list[dict[str, Any]]:
        from catalogue.models import Product

        items = (issue.payload.get("items") or []) if isinstance(issue.payload, dict) else []
        ids = [i.get("product") for i in items if isinstance(i, dict) and isinstance(i.get("product"), int)]
        names: dict[Any, str] = dict(Product.objects.filter(pk__in=ids).values_list("pk", "name"))
        return [
            {
                "name": names.get(i.get("product"), f"Unknown product #{i.get('product')}"),
                "quantity": str(i.get("quantity", "")),
                "unit_price": str(i.get("unit_price", "")),
            }
            for i in items
            if isinstance(i, dict)
        ]
