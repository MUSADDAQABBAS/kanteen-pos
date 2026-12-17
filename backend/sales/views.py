from __future__ import annotations

from decimal import Decimal
from typing import Any

from django.db.models import Count, Max, QuerySet
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.utils import extend_schema
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from catalogue.models import Category, PriceHistory, Product, ProductType
from catalogue.serializers import CategorySerializer, POSProductSerializer
from core.access import (
    IsManagerOrOwner,
    ReadAnyWriteManager,
    filter_by_outlet,
    is_manager_or_owner,
    require_outlet,
    user_of,
)
from core.exceptions import BusinessError
from core.models import BusinessSettings, Role, Terminal
from core.serializers import PublicSettingsSerializer, TerminalSerializer
from core.views import AuditedModelViewSet
from customers.models import Customer
from customers.serializers import CreditEntrySerializer, CustomerSerializer
from customers.services import receive_payment

from . import services
from .models import HeldCart, Sale, Shift, SyncIssue
from .serializers import (
    CashInput,
    CashMovementSerializer,
    CloseShiftInput,
    HeldCartSerializer,
    OpenShiftInput,
    RefundInput,
    RefundSerializer,
    SaleInput,
    SaleListSerializer,
    SaleSerializer,
    ShiftSerializer,
    SyncIssueSerializer,
    VoidInput,
)


def _terminal(request: Request, terminal_id: Any) -> Terminal:
    try:
        tid = int(terminal_id)
    except (TypeError, ValueError) as exc:
        raise BusinessError("Choose a terminal.") from exc
    terminal = filter_by_outlet(Terminal.objects.select_related("outlet"), user_of(request)).filter(pk=tid).first()
    if terminal is None:
        raise BusinessError("Terminal not found.", code="not_found")
    return terminal


def _money_dict(d: dict[str, Any]) -> dict[str, Any]:
    return {
        k: (f"{v:.2f}" if hasattr(v, "quantize") else _money_dict(v) if isinstance(v, dict) else v)
        for k, v in d.items()
    }


class POSTerminalsView(APIView):
    """Terminals this user may sell on (to set up a counter)."""

    def get(self, request: Request) -> Response:
        qs = filter_by_outlet(Terminal.objects.select_related("outlet").filter(is_active=True), user_of(request))
        return Response(TerminalSerializer(qs, many=True).data)


class POSBootstrapView(APIView):
    def get(self, request: Request) -> Response:
        terminal = _terminal(request, request.query_params.get("terminal"))
        shift = services.current_shift(terminal)
        return Response(
            {
                "terminal": TerminalSerializer(terminal).data,
                "outlet": {
                    "id": terminal.outlet_id,
                    "code": terminal.outlet.code,
                    "name": terminal.outlet.name,
                    "address": terminal.outlet.address,
                    "phone": terminal.outlet.phone,
                },
                "last_sequence": services.last_sequence(terminal),
                "shift": ShiftSerializer(shift).data if shift else None,
                "settings": PublicSettingsSerializer(BusinessSettings.load(), context={"request": request}).data,
                "server_time": timezone.now(),
            }
        )


class POSCatalogueView(APIView):
    """Everything a terminal needs to sell offline. Never contains cost."""

    def get(self, request: Request) -> Response:
        terminal = _terminal(request, request.query_params.get("terminal"))
        products = (
            Product.objects.filter(is_active=True)
            .exclude(product_type=ProductType.INGREDIENT)
            .select_related("category", "unit")
            .prefetch_related("barcodes", "outlet_prices")
        )
        version = max(
            filter(
                None,
                [
                    Product.objects.aggregate(m=Max("updated_at"))["m"],
                    PriceHistory.objects.aggregate(m=Max("changed_at"))["m"],
                    BusinessSettings.load().updated_at,
                ],
            ),
            default=timezone.now(),
        )
        return Response(
            {
                "version": version,
                "outlet": terminal.outlet_id,
                "products": POSProductSerializer(
                    products, many=True, context={"outlet_id": terminal.outlet_id, "request": request}
                ).data,
                "categories": CategorySerializer(Category.objects.filter(is_active=True), many=True).data,
            }
        )


class ShiftViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):  # type: ignore[type-arg]
    serializer_class = ShiftSerializer
    filterset_fields = {
        "outlet": ["exact"],
        "terminal": ["exact"],
        "status": ["exact"],
        "user": ["exact"],
        "opened_at": ["gte", "lt"],
    }
    ordering_fields = ["opened_at", "difference"]

    def get_queryset(self) -> QuerySet[Shift]:
        user = user_of(self.request)
        qs = filter_by_outlet(Shift.objects.select_related("terminal", "outlet", "user", "closed_by"), user)
        return qs.filter(user=user) if user.role == Role.CASHIER else qs

    @action(detail=False, methods=["post"])
    def open(self, request: Request) -> Response:
        ser = OpenShiftInput(data=request.data)
        ser.is_valid(raise_exception=True)
        terminal = _terminal(request, ser.validated_data["terminal"])
        shift = services.open_shift(
            user=user_of(request),
            terminal=terminal,
            opening_cash=ser.validated_data["opening_cash"],
            request=request._request,
        )
        return Response(ShiftSerializer(shift).data, status=status.HTTP_201_CREATED)

    @action(detail=True)
    def summary(self, request: Request, pk: str | None = None) -> Response:
        shift = self.get_object()
        data = services.shift_summary(shift)
        if shift.status == Shift.Status.OPEN:
            data.pop("expected_cash")
        data["cash_movements"] = CashMovementSerializer(shift.cash_movements.select_related("user"), many=True).data
        data["shift"] = ShiftSerializer(shift).data
        return Response(_money_dict(data))

    @action(detail=True, methods=["post"])
    def cash(self, request: Request, pk: str | None = None) -> Response:
        ser = CashInput(data=request.data)
        ser.is_valid(raise_exception=True)
        mv = services.cash_movement(
            user=user_of(request), shift=self.get_object(), request=request._request, **ser.validated_data
        )
        return Response(CashMovementSerializer(mv).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    def close(self, request: Request, pk: str | None = None) -> Response:
        ser = CloseShiftInput(data=request.data)
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        shift = Shift.objects.get(pk=self.get_object().pk)
        shift = services.close_shift(
            user=user_of(request),
            shift=shift,
            denominations=d["denominations"],
            last_sequence_seen=d["last_sequence"],
            note=d["note"],
            request=request._request,
        )
        data = services.shift_summary(shift)
        data["shift"] = ShiftSerializer(shift).data
        return Response(_money_dict(data))


class SaleViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):  # type: ignore[type-arg]
    filterset_fields = {
        "outlet": ["exact"],
        "terminal": ["exact"],
        "shift": ["exact"],
        "status": ["exact"],
        "cashier": ["exact"],
        "customer": ["exact"],
        "sold_at": ["gte", "lt"],
        "price_flag": ["exact"],
        "is_offline": ["exact"],
    }
    search_fields = ["receipt_no", "customer__name", "note"]
    ordering = ["-sold_at"]
    ordering_fields = ["sold_at", "total"]

    def get_serializer_class(self) -> Any:
        return SaleListSerializer if self.action == "list" else SaleSerializer

    def get_queryset(self) -> QuerySet[Sale]:
        qs = Sale.objects.select_related("cashier", "terminal", "outlet", "customer", "shift", "voided_by")
        if self.action == "list":
            qs = qs.annotate(item_count=Count("items"))
        else:
            qs = qs.prefetch_related(
                "items",
                "payments",
                "refunds__items__sale_item",
                "refunds__created_by",
                "refunds__approved_by",
                "refunds__outlet",
            )
        return filter_by_outlet(qs, user_of(self.request))

    @extend_schema(request=SaleInput, responses=SaleSerializer)
    def create(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        ser = SaleInput(data=request.data)
        ser.is_valid(raise_exception=True)
        sale, created = services.complete_sale(
            user=user_of(request), data=ser.to_sale_in(request.data), request=request._request
        )
        sale = self.get_queryset().get(pk=sale.pk)
        body = SaleSerializer(sale, context={"request": request}).data
        return Response({**body, "duplicate": not created}, status=status.HTTP_201_CREATED if created else 200)

    @extend_schema(request=SaleInput)
    @action(detail=False, methods=["post"])
    def sync(self, request: Request) -> Response:
        """Endpoint used by terminals to upload stored sales. Never loses a sale it can identify."""
        ser = SaleInput(data=request.data)
        if not ser.is_valid():
            raise BusinessError("The stored sale is damaged and cannot be read.", code="invalid", errors=ser.errors)
        sale, issue = services.sync_sale(
            user=user_of(request), data=ser.to_sale_in(request.data), request=request._request
        )
        if issue is not None:
            return Response({"status": "review", "detail": issue.error, "issue": issue.pk})
        assert sale is not None
        return Response({"status": "synced", "id": str(sale.pk), "receipt_no": sale.receipt_no})

    @action(detail=False, url_path=r"receipt/(?P<receipt_no>[A-Za-z0-9\-]+)")
    def by_receipt(self, request: Request, receipt_no: str) -> Response:
        sale = get_object_or_404(self.get_queryset(), receipt_no__iexact=receipt_no.strip())
        return Response(SaleSerializer(sale, context={"request": request}).data)

    @action(detail=True, methods=["post"])
    def void(self, request: Request, pk: str | None = None) -> Response:
        sale = self.get_object()
        ser = VoidInput(data=request.data)
        ser.is_valid(raise_exception=True)
        approval = ser.validated_data.get("approval") or {}
        services.void_sale(
            user=user_of(request),
            sale_id=sale.pk,
            reason=ser.validated_data["reason"],
            approver_username=approval.get("username", ""),
            approver_pin=approval.get("pin", ""),
            request=request._request,
        )
        return Response(SaleSerializer(self.get_queryset().get(pk=sale.pk), context={"request": request}).data)

    @action(detail=True, methods=["post"])
    def refund(self, request: Request, pk: str | None = None) -> Response:
        sale = self.get_object()
        ser = RefundInput(data=request.data)
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        approval = d.get("approval") or {}
        refund = services.refund_sale(
            user=user_of(request),
            sale_id=sale.pk,
            shift_id=d["shift"],
            method=d["method"],
            reason=d["reason"],
            lines=[services.RefundLine(**i) for i in d["items"]],
            approver_username=approval.get("username", ""),
            approver_pin=approval.get("pin", ""),
            request=request._request,
        )
        return Response(RefundSerializer(refund, context={"request": request}).data, status=status.HTTP_201_CREATED)


class HeldCartViewSet(viewsets.ModelViewSet):  # type: ignore[type-arg]
    serializer_class = HeldCartSerializer
    pagination_class = None
    http_method_names = ["get", "put", "delete", "head", "options"]
    filterset_fields = ["terminal"]

    def get_queryset(self) -> QuerySet[HeldCart]:
        return filter_by_outlet(HeldCart.objects.select_related("user"), user_of(self.request), "terminal__outlet")

    def update(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        """PUT /held-carts/<uuid>/ creates or replaces a hold (idempotent, works for offline catch-up)."""
        ser = HeldCartSerializer(data={**request.data, "id": kwargs["pk"]})
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        terminal = _terminal(request, d["terminal"].pk)
        hold, _ = HeldCart.objects.update_or_create(
            id=d["id"],
            defaults={
                "terminal": terminal,
                "user": user_of(request),
                "label": d.get("label", ""),
                "payload": d["payload"],
                "created_at": d["created_at"],
            },
        )
        return Response(HeldCartSerializer(hold).data)

    def destroy(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        self.get_queryset().filter(pk=kwargs["pk"]).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class CustomerViewSet(AuditedModelViewSet):
    serializer_class = CustomerSerializer
    permission_classes = [ReadAnyWriteManager]
    audit_fields = ["name", "kind", "code", "phone", "credit_limit", "is_active"]
    filterset_fields = ["kind", "is_active"]
    search_fields = ["name", "code", "phone"]
    ordering_fields = ["name", "balance"]

    def get_queryset(self) -> QuerySet[Customer]:
        qs = Customer.objects.all()
        if self.request.query_params.get("owing") == "1":
            qs = qs.filter(balance__gt=0)
        return qs

    @action(detail=True)
    def ledger(self, request: Request, pk: str | None = None) -> Response:
        customer = self.get_object()
        if not is_manager_or_owner(user_of(request)):
            raise BusinessError("Only a manager can view a customer's statement.", code="forbidden")
        qs = customer.ledger.select_related("sale", "outlet", "created_by").order_by("created_at", "id")
        start, end = request.query_params.get("date_from"), request.query_params.get("date_to")
        opening = Decimal("0")
        if start:
            before = qs.filter(created_at__date__lt=start).order_by("-created_at", "-id").first()
            opening = before.balance_after if before else Decimal("0")
            qs = qs.filter(created_at__date__gte=start)
        if end:
            qs = qs.filter(created_at__date__lte=end)
        rows = list(qs[:2000])
        return Response(
            {
                "customer": CustomerSerializer(customer).data,
                "opening_balance": f"{opening:.2f}",
                "closing_balance": f"{rows[-1].balance_after if rows else opening:.2f}",
                "entries": CreditEntrySerializer(rows, many=True).data,
            }
        )

    @action(detail=True, methods=["post"])
    def payment(self, request: Request, pk: str | None = None) -> Response:
        customer = self.get_object()
        try:
            amount = Decimal(str(request.data.get("amount", "")))
        except Exception as exc:
            raise BusinessError("Enter the amount received.") from exc
        outlet_id = request.data.get("outlet")
        outlet = require_outlet(user_of(request), int(outlet_id)) if outlet_id else None
        entry = receive_payment(
            actor=user_of(request),
            customer_id=customer.pk,
            amount=amount.quantize(Decimal("0.01")),
            method=str(request.data.get("method", "cash")),
            reference=str(request.data.get("reference", ""))[:80],
            note=str(request.data.get("note", ""))[:255],
            outlet=outlet,
            request=request._request,
        )
        return Response(CreditEntrySerializer(entry).data, status=status.HTTP_201_CREATED)


class SyncIssueViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):  # type: ignore[type-arg]
    """Offline sales the server could not accept, for a manager to retry or dismiss."""

    serializer_class = SyncIssueSerializer
    permission_classes = [IsManagerOrOwner]
    filterset_fields = ["status", "outlet", "terminal"]

    def get_queryset(self) -> QuerySet[SyncIssue]:
        qs = SyncIssue.objects.select_related("terminal", "outlet", "submitted_by", "resolved_by")
        return filter_by_outlet(qs, user_of(self.request))

    @action(detail=True, methods=["post"])
    def retry(self, request: Request, pk: str | None = None) -> Response:
        issue = self.get_object()
        sale = services.retry_issue(user=user_of(request), issue_id=issue.pk, request=request._request)
        return Response({"status": "accepted", "receipt_no": sale.receipt_no})

    @action(detail=True, methods=["post"])
    def dismiss(self, request: Request, pk: str | None = None) -> Response:
        issue = self.get_object()
        services.dismiss_issue(
            user=user_of(request), issue_id=issue.pk, note=str(request.data.get("note", "")), request=request._request
        )
        return Response(SyncIssueSerializer(SyncIssue.objects.get(pk=issue.pk)).data)
