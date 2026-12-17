from __future__ import annotations

from typing import Any

from django.contrib.auth.password_validation import validate_password
from rest_framework import serializers

from .access import can_see_cost, is_manager_or_owner
from .models import AccountRequest, AuditLog, BusinessSettings, Notification, Outlet, Role, Terminal, User


class OutletSerializer(serializers.ModelSerializer[Outlet]):
    class Meta:
        model = Outlet
        fields = ["id", "code", "name", "address", "phone", "is_active", "created_at"]
        read_only_fields = ["created_at"]


class TerminalSerializer(serializers.ModelSerializer[Terminal]):
    outlet_name = serializers.CharField(source="outlet.name", read_only=True)

    class Meta:
        model = Terminal
        fields = ["id", "code", "name", "outlet", "outlet_name", "is_active", "created_at"]
        read_only_fields = ["created_at"]

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        inst = self.instance
        if inst is not None:
            if "code" in attrs and attrs["code"] != inst.code:
                raise serializers.ValidationError({"code": "The code cannot change; receipts already use it."})
            if "outlet" in attrs and attrs["outlet"] != inst.outlet:
                raise serializers.ValidationError({"outlet": "A terminal cannot move to another outlet."})
        return attrs


class UserSerializer(serializers.ModelSerializer[User]):
    password = serializers.CharField(write_only=True, required=False, allow_blank=True, max_length=128)
    pin = serializers.RegexField(
        r"^\d{4,6}$",
        write_only=True,
        required=False,
        allow_blank=True,
        error_messages={"invalid": "PIN must be 4 to 6 digits."},
    )
    outlets = serializers.PrimaryKeyRelatedField(many=True, queryset=Outlet.objects.all(), required=False)
    has_pin = serializers.BooleanField(read_only=True)
    name = serializers.CharField(read_only=True)

    class Meta:
        model = User
        fields = [
            "id",
            "username",
            "display_name",
            "name",
            "role",
            "outlets",
            "is_active",
            "password",
            "pin",
            "has_pin",
            "last_login",
            "date_joined",
        ]
        read_only_fields = ["last_login", "date_joined"]

    def validate_username(self, value: str) -> str:
        qs = User.objects.filter(username__iexact=value)
        if self.instance is not None:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("That username is already taken.")
        return value

    def validate(self, attrs: dict[str, Any]) -> dict[str, Any]:
        password = attrs.get("password")
        if password:
            validate_password(password)
        role = attrs.get("role", getattr(self.instance, "role", Role.CASHIER))
        outlets = attrs.get("outlets")
        if role != Role.OWNER and outlets is not None and not outlets:
            raise serializers.ValidationError({"outlets": "Assign at least one outlet."})
        if self.instance is None and role != Role.OWNER and not outlets:
            raise serializers.ValidationError({"outlets": "Assign at least one outlet."})
        return attrs


class MeSerializer(serializers.ModelSerializer[User]):
    name = serializers.CharField(read_only=True)
    outlets = serializers.SerializerMethodField()
    permissions = serializers.SerializerMethodField()
    has_pin = serializers.BooleanField(read_only=True)

    class Meta:
        model = User
        fields = ["id", "username", "name", "role", "outlets", "permissions", "has_pin"]

    def get_outlets(self, user: User) -> list[dict[str, Any]]:
        from .access import accessible_outlets

        return [dict(o) for o in accessible_outlets(user).filter(is_active=True).values("id", "code", "name")]

    def get_permissions(self, user: User) -> dict[str, bool]:
        mgr = is_manager_or_owner(user)
        return {
            "see_cost": can_see_cost(user),
            "manage_catalogue": mgr,
            "manage_stock": mgr,
            "void_refund_without_approval": mgr,
            "manage_users": user.role == Role.OWNER,
            "manage_settings": user.role == Role.OWNER,
            "view_audit": user.role == Role.OWNER,
            "back_office": mgr,
        }


class SettingsSerializer(serializers.ModelSerializer[BusinessSettings]):
    quick_cash_amounts = serializers.ListField(
        child=serializers.IntegerField(min_value=1, max_value=1_000_000), max_length=6
    )

    class Meta:
        model = BusinessSettings
        exclude = ["id"]
        read_only_fields = ["updated_at", "logo"]


class PublicSettingsSerializer(serializers.ModelSerializer[BusinessSettings]):
    """What every signed-in user (including terminals) needs."""

    class Meta:
        model = BusinessSettings
        fields = [
            "business_name",
            "address",
            "phone",
            "tax_number",
            "currency_symbol",
            "tax_rate",
            "receipt_header",
            "receipt_footer",
            "logo",
            "manager_discount_limit_pct",
            "cashier_discount_limit_pct",
            "scanner_max_interval_ms",
            "scanner_min_length",
            "quick_cash_amounts",
            "updated_at",
        ]


class AuditLogSerializer(serializers.ModelSerializer[AuditLog]):
    outlet_name = serializers.CharField(source="outlet.name", read_only=True, default=None)

    class Meta:
        model = AuditLog
        fields = [
            "id",
            "created_at",
            "username",
            "action",
            "entity_type",
            "entity_id",
            "entity_label",
            "outlet",
            "outlet_name",
            "old_values",
            "new_values",
            "ip_address",
        ]


class NotificationSerializer(serializers.ModelSerializer[Notification]):
    outlet_name = serializers.CharField(source="outlet.name", read_only=True, default=None)
    is_read = serializers.BooleanField(read_only=True)

    class Meta:
        model = Notification
        fields = [
            "id",
            "kind",
            "level",
            "outlet",
            "outlet_name",
            "title",
            "message",
            "link",
            "created_at",
            "resolved_at",
            "is_read",
        ]


class LoginSerializer(serializers.Serializer[dict[str, str]]):
    username = serializers.CharField(max_length=150)
    password = serializers.CharField(max_length=128, trim_whitespace=False)


class SetPinSerializer(serializers.Serializer[dict[str, str]]):
    password = serializers.CharField(max_length=128, trim_whitespace=False)
    pin = serializers.RegexField(r"^\d{4,6}$", error_messages={"invalid": "PIN must be 4 to 6 digits."})


class ChangePasswordSerializer(serializers.Serializer[dict[str, str]]):
    current_password = serializers.CharField(max_length=128, trim_whitespace=False)
    new_password = serializers.CharField(max_length=128, trim_whitespace=False)


class RegisterSerializer(serializers.Serializer[dict[str, str]]):
    display_name = serializers.CharField(max_length=120)
    username = serializers.RegexField(
        r"^[\w.@+-]{3,150}$", error_messages={"invalid": "Use 3 or more letters, digits or . @ + - _ (no spaces)."}
    )
    phone = serializers.CharField(max_length=40, required=False, allow_blank=True)
    message = serializers.CharField(max_length=255, required=False, allow_blank=True)
    password = serializers.CharField(max_length=128, trim_whitespace=False)


class AccountRequestSerializer(serializers.ModelSerializer[AccountRequest]):
    decided_by_name = serializers.CharField(source="decided_by.name", read_only=True, default=None)

    class Meta:
        model = AccountRequest
        fields = [
            "id",
            "username",
            "display_name",
            "phone",
            "message",
            "status",
            "created_at",
            "ip_address",
            "decided_by_name",
            "decided_at",
            "decision_note",
        ]


class ApproveRequestSerializer(serializers.Serializer[dict[str, Any]]):
    role = serializers.ChoiceField(choices=Role.choices)
    outlets = serializers.PrimaryKeyRelatedField(many=True, queryset=Outlet.objects.all(), required=False)
    pin = serializers.RegexField(
        r"^\d{4,6}$", required=False, allow_blank=True, error_messages={"invalid": "PIN must be 4 to 6 digits."}
    )
