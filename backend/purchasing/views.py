from __future__ import annotations

from typing import Any

from django.db.models import Count, DecimalField, OuterRef, QuerySet, Subquery, Sum, Value
from django.db.models.functions import Coalesce
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.request import Request
from rest_framework.response import Response

from core.access import IsManagerOrOwner, filter_by_outlet, outlet_ids, require_outlet, user_of
from core.exceptions import BusinessError
from core.views import AuditedModelViewSet

from . import services
from .models import Purchase, Supplier, SupplierPayment, SupplierReturn
from .serializers import (
    PurchaseCreateSerializer,
    PurchaseListSerializer,
    PurchaseSerializer,
    SupplierPaymentSerializer,
    SupplierReturnCreateSerializer,
    SupplierReturnSerializer,
    SupplierSerializer,
)


class SupplierViewSet(AuditedModelViewSet):
    serializer_class = SupplierSerializer
    permission_classes = [IsManagerOrOwner]
    audit_fields = ["name", "contact_person", "phone", "email", "address", "opening_balance", "is_active"]
    filterset_fields = ["is_active"]
    search_fields = ["name", "contact_person", "phone"]
    ordering_fields = ["name"]

    def get_queryset(self) -> QuerySet[Supplier]:
        return services.with_balances(Supplier.objects.all(), outlet_ids(user_of(self.request)))

    def get_serializer_context(self) -> dict[str, Any]:
        return {**super().get_serializer_context(), "all_outlets": outlet_ids(user_of(self.request)) is None}

    @action(detail=True)
    def ledger(self, request: Request, pk: str | None = None) -> Response:
        supplier = self.get_object()
        ids = outlet_ids(user_of(request))
        rows = services.supplier_ledger(supplier, ids)
        return Response(
            {
                "opening_balance": f"{supplier.opening_balance if ids is None else 0:.2f}",
                "rows": [
                    {
                        **r,
                        "debit": f"{r['debit']:.2f}",
                        "credit": f"{r['credit']:.2f}",
                        "balance": f"{r['balance']:.2f}",
                    }
                    for r in rows
                ],
            }
        )


class PurchaseViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):  # type: ignore[type-arg]
    permission_classes = [IsManagerOrOwner]
    filterset_fields = {"outlet": ["exact"], "supplier": ["exact"], "purchase_date": ["gte", "lte"]}
    search_fields = ["invoice_number", "supplier__name", "notes"]
    ordering_fields = ["purchase_date", "total"]

    def get_serializer_class(self) -> Any:
        return PurchaseListSerializer if self.action == "list" else PurchaseSerializer

    def get_queryset(self) -> QuerySet[Purchase]:
        dec: DecimalField[Any, Any] = DecimalField(max_digits=14, decimal_places=2)
        paid = (
            SupplierPayment.objects.filter(purchase=OuterRef("pk"))
            .values("purchase")
            .annotate(t=Sum("amount"))
            .values("t")
        )
        qs = (
            Purchase.objects.select_related("supplier", "outlet", "created_by")
            .annotate(
                item_count=Count("items"), paid=Coalesce(Subquery(paid, output_field=dec), Value(0), output_field=dec)
            )
            .order_by("-purchase_date", "-id")
        )
        if self.action == "retrieve":
            qs = qs.prefetch_related("items__product__unit")
        return filter_by_outlet(qs, user_of(self.request))

    def create(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        ser = PurchaseCreateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        outlet = require_outlet(user_of(request), d["outlet"])
        purchase = services.create_purchase(
            actor=user_of(request),
            outlet=outlet,
            supplier=d["supplier"],
            purchase_date=d["purchase_date"],
            invoice_number=d.get("invoice_number", ""),
            notes=d.get("notes", ""),
            lines=[
                services.PurchaseLine(
                    product=i["product"],
                    quantity=i["quantity"],
                    unit_cost=i["unit_cost"],
                    expiry_date=i.get("expiry_date"),
                )
                for i in d["items"]
            ],
            paid_amount=d.get("paid_amount") or services.ZERO,
            payment_method=d.get("payment_method", "cash"),
            payment_reference=d.get("payment_reference", ""),
            request=request._request,
        )
        obj = self.get_queryset().prefetch_related("items__product__unit").get(pk=purchase.pk)
        return Response(PurchaseSerializer(obj).data, status=status.HTTP_201_CREATED)


class SupplierPaymentViewSet(mixins.ListModelMixin, mixins.CreateModelMixin, viewsets.GenericViewSet):  # type: ignore[type-arg]
    serializer_class = SupplierPaymentSerializer
    permission_classes = [IsManagerOrOwner]
    filterset_fields = {"supplier": ["exact"], "payment_date": ["gte", "lte"], "method": ["exact"]}

    def get_queryset(self) -> QuerySet[SupplierPayment]:
        qs = SupplierPayment.objects.select_related("supplier", "created_by")
        return filter_by_outlet(qs, user_of(self.request))

    def perform_create(self, serializer: Any) -> None:
        d = serializer.validated_data
        user = user_of(self.request)
        ids = outlet_ids(user)
        if d.get("outlet"):
            outlet = require_outlet(user, d["outlet"])
        elif ids is None:
            outlet = None  # owner: paid from head office
        elif len(ids) == 1:
            outlet = require_outlet(user, ids[0])
        else:
            raise BusinessError("Choose which outlet paid the supplier.")
        serializer.instance = services.record_payment(
            actor=user_of(self.request),
            supplier=d["supplier"],
            amount=d["amount"],
            payment_date=d["payment_date"],
            method=d["method"],
            reference=d.get("reference", ""),
            notes=d.get("notes", ""),
            outlet=outlet,
            request=self.request._request,
        )


class SupplierReturnViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):  # type: ignore[type-arg]
    serializer_class = SupplierReturnSerializer
    permission_classes = [IsManagerOrOwner]
    filterset_fields = {"supplier": ["exact"], "outlet": ["exact"], "return_date": ["gte", "lte"]}

    def get_queryset(self) -> QuerySet[SupplierReturn]:
        qs = SupplierReturn.objects.select_related("supplier", "outlet", "created_by").prefetch_related(
            "items__product"
        )
        return filter_by_outlet(qs, user_of(self.request))

    def create(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        ser = SupplierReturnCreateSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        outlet = require_outlet(user_of(request), d["outlet"])
        ret = services.create_supplier_return(
            actor=user_of(request),
            supplier=d["supplier"],
            outlet=outlet,
            return_date=d["return_date"],
            reason=d["reason"],
            request=request._request,
            lines=[
                services.ReturnLine(product=i["product"], quantity=i["quantity"], credit_amount=i.get("credit_amount"))
                for i in d["items"]
            ],
        )
        return Response(
            SupplierReturnSerializer(self.get_queryset().get(pk=ret.pk)).data, status=status.HTTP_201_CREATED
        )
