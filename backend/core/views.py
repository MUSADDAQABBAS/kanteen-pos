from __future__ import annotations

import uuid
from collections.abc import Sequence
from typing import Any

from django.core.cache import cache
from django.db import connection
from django.db.models import Exists, OuterRef, Q, QuerySet
from django.http import HttpResponse, HttpResponseBase
from django.utils import timezone
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_protect, ensure_csrf_cookie
from drf_spectacular.utils import extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import AllowAny
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from . import audit, services
from .access import IsManagerOrOwner, IsOwner, accessible_outlets, filter_by_outlet, outlet_ids, user_of
from .exceptions import BusinessError
from .models import (
    AccountRequest,
    AuditLog,
    BusinessSettings,
    Notification,
    NotificationKind,
    Outlet,
    Role,
    Terminal,
    User,
)
from .serializers import (
    AccountRequestSerializer,
    ApproveRequestSerializer,
    AuditLogSerializer,
    ChangePasswordSerializer,
    LoginSerializer,
    MeSerializer,
    NotificationSerializer,
    OutletSerializer,
    PublicSettingsSerializer,
    RegisterSerializer,
    SetPinSerializer,
    SettingsSerializer,
    TerminalSerializer,
    UserSerializer,
)
from .uploads import validate_image


@extend_schema(responses={200: None})
@api_view(["GET"])
@permission_classes([AllowAny])
def health(request: Request) -> Response:
    checks: dict[str, str] = {}
    try:
        with connection.cursor() as cur:
            cur.execute("SELECT 1")
        checks["database"] = "ok"
    except Exception:  # noqa: BLE001
        checks["database"] = "error"
    try:
        key = f"health:{uuid.uuid4().hex}"
        cache.set(key, "1", 5)
        checks["cache"] = "ok" if cache.get(key) == "1" else "error"
    except Exception:  # noqa: BLE001
        checks["cache"] = "error"
    ok = all(v == "ok" for v in checks.values())
    return Response(
        {"status": "ok" if ok else "degraded", "checks": checks, "time": timezone.now()}, status=200 if ok else 503
    )


class CsrfView(APIView):
    permission_classes = [AllowAny]

    @method_decorator(ensure_csrf_cookie)
    def get(self, request: Request) -> Response:
        return Response({"ok": True})


class LoginView(APIView):
    permission_classes = [AllowAny]

    @extend_schema(request=LoginSerializer, responses=MeSerializer)
    @method_decorator(csrf_protect)
    def post(self, request: Request) -> Response:
        ser = LoginSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        user = services.sign_in(request._request, ser.validated_data["username"], ser.validated_data["password"])
        return Response(MeSerializer(user).data)


class LogoutView(APIView):
    permission_classes = [AllowAny]

    def post(self, request: Request) -> Response:
        services.sign_out(request._request)
        return Response(status=status.HTTP_204_NO_CONTENT)


class MeView(APIView):
    """The signed-in user, or ``null`` when nobody is signed in."""

    permission_classes = [AllowAny]

    @extend_schema(responses=MeSerializer)
    def get(self, request: Request) -> HttpResponseBase:
        if not request.user.is_authenticated:
            return HttpResponse(b"null", content_type="application/json")  # DRF would send an empty body
        return Response(MeSerializer(request.user).data)  # type: ignore[arg-type]


class SetPinView(APIView):
    @extend_schema(request=SetPinSerializer, responses={204: None})
    def post(self, request: Request) -> Response:
        ser = SetPinSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        user: User = request.user  # type: ignore[assignment]
        if not user.check_password(ser.validated_data["password"]):
            raise BusinessError("Your password is not correct.")
        user.set_pin(ser.validated_data["pin"])
        user.save(update_fields=["pin_hash"])
        audit.record("pin_changed", user=user, entity=user, request=request._request)
        return Response(status=status.HTTP_204_NO_CONTENT)


class ChangePasswordView(APIView):
    @extend_schema(request=ChangePasswordSerializer, responses={204: None})
    def post(self, request: Request) -> Response:
        from django.contrib.auth import update_session_auth_hash
        from django.contrib.auth.password_validation import validate_password

        ser = ChangePasswordSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        user: User = request.user  # type: ignore[assignment]
        if not user.check_password(ser.validated_data["current_password"]):
            raise BusinessError("Your current password is not correct.")
        validate_password(ser.validated_data["new_password"], user)
        user.set_password(ser.validated_data["new_password"])
        user.save(update_fields=["password"])
        update_session_auth_hash(request._request, user)
        audit.record("password_changed", user=user, entity=user, request=request._request)
        return Response(status=status.HTTP_204_NO_CONTENT)


class ApproversView(APIView):
    """Managers/owner who can approve at an outlet (names only, for the PIN prompt)."""

    def get(self, request: Request) -> Response:
        outlet_id = int(request.query_params.get("outlet", "0") or 0)
        outlet = accessible_outlets(request.user).filter(pk=outlet_id).first()  # type: ignore[arg-type]
        if outlet is None:
            return Response([])
        qs = User.objects.filter(is_active=True).exclude(pin_hash="").filter(role__in=[Role.OWNER, Role.MANAGER])
        people = [
            u
            for u in qs.prefetch_related("outlets")
            if u.role == Role.OWNER or any(o.pk == outlet.pk for o in u.outlets.all())
        ]
        return Response([{"username": u.username, "name": u.name, "role": u.role} for u in people])


class AuditedModelViewSet(viewsets.ModelViewSet):  # type: ignore[type-arg]
    """ModelViewSet that writes create/update to the audit log. No hard deletes."""

    audit_fields: list[str] = []
    http_method_names = ["get", "post", "patch", "head", "options"]

    def perform_create(self, serializer: Any) -> None:
        obj = serializer.save()
        audit.record(
            f"{obj._meta.model_name}_created",
            user=self.request.user,
            entity=obj,  # type: ignore[arg-type]
            new=audit.snapshot(obj, self.audit_fields),
            request=self.request._request,
            outlet=getattr(obj, "outlet", None) if hasattr(obj, "outlet_id") else None,
        )

    def perform_update(self, serializer: Any) -> None:
        old = audit.snapshot(serializer.instance, self.audit_fields)
        obj = serializer.save()
        o, n = audit.changed(old, audit.snapshot(obj, self.audit_fields))
        if n:
            audit.record(
                f"{obj._meta.model_name}_changed",
                user=self.request.user,
                entity=obj,  # type: ignore[arg-type]
                old=o,
                new=n,
                request=self.request._request,
                outlet=getattr(obj, "outlet", None) if hasattr(obj, "outlet_id") else None,
            )


class OutletViewSet(AuditedModelViewSet):
    serializer_class = OutletSerializer
    audit_fields = ["code", "name", "address", "phone", "is_active"]
    search_fields = ["name", "code"]
    pagination_class = None

    def get_permissions(self) -> Sequence[Any]:
        if self.action in ("list", "retrieve"):
            return super().get_permissions()
        return [IsOwner()]

    def get_queryset(self) -> QuerySet[Outlet]:
        return accessible_outlets(self.request.user).order_by("name")  # type: ignore[arg-type]


class TerminalViewSet(AuditedModelViewSet):
    serializer_class = TerminalSerializer
    audit_fields = ["code", "name", "outlet", "is_active"]
    filterset_fields = ["outlet", "is_active"]
    pagination_class = None

    def get_permissions(self) -> Sequence[Any]:
        if self.action in ("list", "retrieve"):
            return super().get_permissions()
        return [IsOwner()]

    def get_queryset(self) -> QuerySet[Terminal]:
        return filter_by_outlet(Terminal.objects.select_related("outlet"), self.request.user)  # type: ignore[arg-type]


class UserViewSet(
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.CreateModelMixin,
    mixins.UpdateModelMixin,
    viewsets.GenericViewSet,
):  # type: ignore[type-arg]
    serializer_class = UserSerializer
    permission_classes = [IsOwner]
    queryset = User.objects.prefetch_related("outlets").order_by("username")
    filterset_fields = ["role", "is_active"]
    search_fields = ["username", "display_name"]
    http_method_names = ["get", "post", "patch", "head", "options"]

    def perform_create(self, serializer: Any) -> None:
        serializer.instance = services.save_user(
            actor=user_of(self.request),
            data=dict(serializer.validated_data),  # type: ignore[arg-type]
            request=self.request._request,
        )

    def perform_update(self, serializer: Any) -> None:
        serializer.instance = services.save_user(
            actor=user_of(self.request),
            data=dict(serializer.validated_data),  # type: ignore[arg-type]
            instance=serializer.instance,
            request=self.request._request,
        )


class SettingsView(APIView):
    def get_permissions(self) -> Sequence[Any]:
        return [IsOwner()] if self.request.method not in ("GET", "HEAD", "OPTIONS") else super().get_permissions()

    @extend_schema(responses=SettingsSerializer)
    def get(self, request: Request) -> Response:
        obj = BusinessSettings.load()
        cls = SettingsSerializer if request.user.role == Role.OWNER else PublicSettingsSerializer  # type: ignore[union-attr]
        return Response(cls(obj, context={"request": request}).data)

    @extend_schema(request=SettingsSerializer, responses=SettingsSerializer)
    def patch(self, request: Request) -> Response:
        obj = BusinessSettings.load()
        fields = [f.name for f in BusinessSettings._meta.fields if f.name not in ("id", "updated_at", "logo")]
        old = audit.snapshot(obj, fields)
        ser = SettingsSerializer(obj, data=request.data, partial=True, context={"request": request})
        ser.is_valid(raise_exception=True)
        ser.save()
        o, n = audit.changed(old, audit.snapshot(obj, fields))
        if n:
            audit.record(
                "settings_changed",
                user=user_of(request),
                entity=obj,
                old=o,
                new=n,  # type: ignore[arg-type]
                request=request._request,
            )
        return Response(ser.data)


class LogoUploadView(APIView):
    permission_classes = [IsOwner]
    parser_classes = [MultiPartParser]

    def post(self, request: Request) -> Response:
        upload = request.FILES.get("logo")
        obj = BusinessSettings.load()
        if upload is None:
            if obj.logo:
                obj.logo.delete(save=True)
            audit.record("logo_removed", user=user_of(request), entity=obj, request=request._request)  # type: ignore[arg-type]
            return Response(SettingsSerializer(obj).data)
        ext = validate_image(upload, max_bytes=1024 * 1024)
        if obj.logo:
            obj.logo.delete(save=False)
        obj.logo.save(f"logo.{ext}", upload, save=True)
        audit.record("logo_changed", user=user_of(request), entity=obj, request=request._request)  # type: ignore[arg-type]
        return Response(SettingsSerializer(obj).data)


class AuditLogViewSet(viewsets.ReadOnlyModelViewSet):  # type: ignore[type-arg]
    serializer_class = AuditLogSerializer
    permission_classes = [IsOwner]
    queryset = AuditLog.objects.select_related("outlet").all()
    filterset_fields = {
        "action": ["exact"],
        "entity_type": ["exact"],
        "username": ["exact"],
        "outlet": ["exact"],
        "created_at": ["gte", "lt"],
    }
    search_fields = ["username", "entity_label", "action", "entity_id"]

    @action(detail=False)
    def actions(self, request: Request) -> Response:
        return Response(list(AuditLog.objects.order_by("action").values_list("action", flat=True).distinct()))


class NotificationViewSet(viewsets.ReadOnlyModelViewSet):  # type: ignore[type-arg]
    serializer_class = NotificationSerializer
    permission_classes = [IsManagerOrOwner]
    filterset_fields = ["kind", "level", "outlet"]

    def get_queryset(self) -> QuerySet[Notification]:
        user = self.request.user
        qs = Notification.objects.select_related("outlet").annotate(
            is_read=Exists(
                Notification.read_by.through.objects.filter(notification_id=OuterRef("pk"), user_id=user.pk or 0)
            )
        )
        if user.role != Role.OWNER:  # type: ignore[union-attr]
            qs = qs.exclude(kind=NotificationKind.ACCOUNT_REQUEST)
        ids = outlet_ids(user)  # type: ignore[arg-type]
        if ids is not None:
            qs = qs.filter(Q(outlet__in=ids) | Q(outlet__isnull=True))
        if self.request.query_params.get("open") == "1":
            qs = qs.filter(resolved_at__isnull=True)
        if self.request.query_params.get("unread") == "1":
            qs = qs.filter(is_read=False)  # type: ignore[misc]
        return qs

    @action(detail=False, methods=["post"])
    def read_all(self, request: Request) -> Response:
        unread = self.get_queryset().filter(is_read=False)  # type: ignore[misc]
        ids = list(unread.values_list("id", flat=True)[:500])
        Notification.read_by.through.objects.bulk_create(
            [Notification.read_by.through(notification_id=i, user_id=request.user.pk) for i in ids],
            ignore_conflicts=True,
        )
        return Response({"marked": len(ids)})

    @action(detail=True, methods=["post"])
    def read(self, request: Request, pk: str | None = None) -> Response:
        notification = self.get_object()
        notification.read_by.add(request.user)  # type: ignore[arg-type]
        return Response(status=status.HTTP_204_NO_CONTENT)


class RegisterView(APIView):
    """Public 'request an account' form. Creates a request, never a usable login."""

    permission_classes = [AllowAny]

    @extend_schema(request=RegisterSerializer, responses={201: None})
    @method_decorator(csrf_protect)
    def post(self, request: Request) -> Response:
        ser = RegisterSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        services.request_account(data=dict(ser.validated_data), request=request._request)
        return Response({"detail": "Request sent. The owner will set up your account."}, status=status.HTTP_201_CREATED)


class AccountRequestViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):  # type: ignore[type-arg]
    serializer_class = AccountRequestSerializer
    permission_classes = [IsOwner]
    queryset = AccountRequest.objects.select_related("decided_by")
    filterset_fields = ["status"]

    @action(detail=True, methods=["post"])
    def approve(self, request: Request, pk: str | None = None) -> Response:
        ser = ApproveRequestSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        user = services.approve_request(
            actor=user_of(request),
            request_id=int(pk or 0),
            role=d["role"],
            outlets=d.get("outlets", []),
            pin=d.get("pin", ""),
            request=request._request,
        )
        return Response(UserSerializer(user).data)

    @action(detail=True, methods=["post"])
    def reject(self, request: Request, pk: str | None = None) -> Response:
        req = services.reject_request(
            actor=user_of(request),
            request_id=int(pk or 0),
            note=str(request.data.get("note", "")),
            request=request._request,
        )
        return Response(AccountRequestSerializer(req).data)
