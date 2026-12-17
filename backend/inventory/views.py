from __future__ import annotations

from typing import Any

from django.db.models import Count, Q, QuerySet
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from core import audit
from core.access import IsManagerOrOwner, filter_by_outlet, outlet_ids, require_outlet, user_of

from . import services
from .models import Production, StockCount, StockMovement, Transfer
from .serializers import (
    AdjustSerializer,
    CountLineSerializer,
    CountLinesInput,
    CountSerializer,
    MovementSerializer,
    ProductionListSerializer,
    ProductionSerializer,
    TransferInput,
    TransferSerializer,
)


class MovementViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):  # type: ignore[type-arg]
    serializer_class = MovementSerializer
    permission_classes = [IsManagerOrOwner]
    filterset_fields = {
        "outlet": ["exact"],
        "product": ["exact"],
        "kind": ["exact", "in"],
        "created_at": ["gte", "lt"],
        "reference_type": ["exact"],
        "reference_id": ["exact"],
    }
    ordering_fields = ["created_at"]
    search_fields = ["product__name", "reason"]

    def get_queryset(self) -> QuerySet[StockMovement]:
        qs = StockMovement.objects.select_related("product", "outlet", "user")
        return filter_by_outlet(qs, user_of(self.request))


class AdjustView(APIView):
    permission_classes = [IsManagerOrOwner]

    def post(self, request: Request) -> Response:
        ser = AdjustSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        outlet = require_outlet(user_of(request), d["outlet"])
        movement = services.adjust_stock(
            actor=user_of(request),
            outlet=outlet,
            product=d["product"],
            kind=d["kind"],
            quantity=d["quantity"],
            unit_cost=d.get("unit_cost"),
            reason=d["reason"],
            request=request._request,
        )
        return Response(MovementSerializer(movement, context={"request": request}).data, status=status.HTTP_201_CREATED)


class ProductionViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):  # type: ignore[type-arg]
    serializer_class = ProductionListSerializer
    permission_classes = [IsManagerOrOwner]
    filterset_fields = ["outlet", "product", "business_date"]

    def get_queryset(self) -> QuerySet[Production]:
        qs = Production.objects.select_related("product", "created_by")
        return filter_by_outlet(qs, user_of(self.request))

    def create(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        ser = ProductionSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        outlet = require_outlet(user_of(request), d["outlet"])
        rows = services.record_production(
            actor=user_of(request),
            outlet=outlet,
            business_date=d["business_date"],
            items=[(i["product"], i["quantity"]) for i in d["items"]],
            request=request._request,
        )
        return Response(ProductionListSerializer(rows, many=True).data, status=status.HTTP_201_CREATED)


class CountViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):  # type: ignore[type-arg]
    """Stock counts: start one, enter counted quantities (blind), then post the differences."""

    serializer_class = CountSerializer
    permission_classes = [IsManagerOrOwner]
    filterset_fields = ["outlet", "status"]

    def get_queryset(self) -> QuerySet[Any]:
        qs = StockCount.objects.select_related("outlet", "created_by", "posted_by").annotate(line_count=Count("lines"))
        return filter_by_outlet(qs, user_of(self.request))

    def create(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        outlet = require_outlet(user_of(request), int(request.data.get("outlet") or 0))
        count = StockCount.objects.create(
            outlet=outlet, note=str(request.data.get("note", ""))[:255], created_by=user_of(request)
        )
        audit.record(
            "stock_count_started", user=user_of(request), entity=count, outlet=outlet, request=request._request
        )
        return Response(self.get_serializer(self.get_queryset().get(pk=count.pk)).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["get", "put"])
    def lines(self, request: Request, pk: str | None = None) -> Response:
        count = self.get_object()
        if request.method == "PUT":
            ser = CountLinesInput(data=request.data)
            ser.is_valid(raise_exception=True)
            services.save_count_lines(
                actor=user_of(request),
                count_id=count.pk,
                lines=[(ln["product"], ln["quantity"]) for ln in ser.validated_data["lines"]],
            )
        rows = count.lines.select_related("product__unit").order_by("product__name")
        return Response(CountLineSerializer(rows, many=True, context={"request": request}).data)

    @action(detail=True, methods=["post"])
    def post(self, request: Request, pk: str | None = None) -> Response:
        count = services.post_count(actor=user_of(request), count_id=self.get_object().pk, request=request._request)
        return Response(self.get_serializer(self.get_queryset().get(pk=count.pk)).data)

    @action(detail=True, methods=["post"])
    def cancel(self, request: Request, pk: str | None = None) -> Response:
        count = self.get_object()
        if count.status != StockCount.Status.OPEN:
            return Response({"detail": "Only a count in progress can be cancelled."}, status=400)
        count.status = StockCount.Status.CANCELLED
        count.save(update_fields=["status"])
        return Response(self.get_serializer(self.get_queryset().get(pk=count.pk)).data)


class TransferViewSet(mixins.ListModelMixin, viewsets.GenericViewSet):  # type: ignore[type-arg]
    permission_classes = [IsManagerOrOwner]

    def get_serializer_class(self) -> Any:
        return TransferSerializer

    def get_queryset(self) -> QuerySet[Any]:
        qs = Transfer.objects.select_related("from_outlet", "to_outlet", "created_by").prefetch_related(
            "lines__product"
        )
        ids = outlet_ids(user_of(self.request))
        return qs if ids is None else qs.filter(Q(from_outlet__in=ids) | Q(to_outlet__in=ids))

    def create(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        ser = TransferInput(data=request.data)
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        user = user_of(request)
        # Moving stock between outlets needs access to both.
        src, dst = require_outlet(user, d["from_outlet"]), require_outlet(user, d["to_outlet"])
        transfer = services.transfer_stock(
            actor=user,
            from_outlet=src,
            to_outlet=dst,
            note=d["note"],
            lines=[(ln["product"], ln["quantity"]) for ln in d["lines"]],
            request=request._request,
        )
        return Response(
            TransferSerializer(self.get_queryset().get(pk=transfer.pk)).data, status=status.HTTP_201_CREATED
        )
