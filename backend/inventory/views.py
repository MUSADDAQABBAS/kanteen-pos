from __future__ import annotations

from typing import Any

from django.db.models import QuerySet
from rest_framework import mixins, status, viewsets
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from core.access import IsManagerOrOwner, filter_by_outlet, require_outlet, user_of

from . import services
from .models import Production, StockMovement
from .serializers import AdjustSerializer, MovementSerializer, ProductionListSerializer, ProductionSerializer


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
