from __future__ import annotations

from typing import Any

from django.db.models import BooleanField, DecimalField, OuterRef, QuerySet, Subquery, Value
from django.db.models.functions import Coalesce
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.parsers import MultiPartParser
from rest_framework.request import Request
from rest_framework.response import Response

from core import audit
from core.access import ReadAnyWriteManager, accessible_outlets, can_see_cost, is_manager_or_owner, user_of
from core.exceptions import BusinessError
from core.uploads import validate_image
from core.views import AuditedModelViewSet
from inventory.models import StockLevel

from . import services
from .models import Category, Product, Unit
from .serializers import (
    BulkPriceSerializer,
    CategorySerializer,
    PriceHistorySerializer,
    ProductSerializer,
    UnitSerializer,
)

MAX_CSV_BYTES = 2 * 1024 * 1024


class CategoryViewSet(AuditedModelViewSet):
    serializer_class = CategorySerializer
    permission_classes = [ReadAnyWriteManager]
    queryset = Category.objects.all()
    audit_fields = ["name", "sort_order", "is_active"]
    pagination_class = None


class UnitViewSet(AuditedModelViewSet):
    serializer_class = UnitSerializer
    permission_classes = [ReadAnyWriteManager]
    queryset = Unit.objects.all()
    audit_fields = ["name", "symbol", "allow_decimal"]
    pagination_class = None


def _outlet_param(request: Request) -> int | None:
    raw = request.query_params.get("outlet")
    if not raw:
        return None
    try:
        outlet_id = int(raw)
    except ValueError as exc:
        raise BusinessError("Outlet must be a number.") from exc
    if not accessible_outlets(user_of(request)).filter(pk=outlet_id).exists():
        raise BusinessError("Outlet not found.", code="not_found")
    return outlet_id


class ProductViewSet(viewsets.ModelViewSet):  # type: ignore[type-arg]
    serializer_class = ProductSerializer
    permission_classes = [ReadAnyWriteManager]
    filterset_fields = ["product_type", "category", "is_active", "track_stock"]
    ordering_fields = ["name", "sale_price", "updated_at", "stock_quantity"]
    ordering = ["name"]
    search_fields: list[str] = []  # custom search below (name, SKU, exact barcode)
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self) -> QuerySet[Product]:
        qs = Product.objects.select_related("category", "unit").prefetch_related("barcodes", "outlet_prices")
        qs = services.search_products(qs, self.request.query_params.get("q", ""))
        outlet_id = _outlet_param(self.request)
        if outlet_id is not None:
            levels = StockLevel.objects.filter(product=OuterRef("pk"), outlet_id=outlet_id)
            dec3: DecimalField[Any, Any] = DecimalField(max_digits=14, decimal_places=3)
            qs = qs.annotate(
                stock_quantity=Coalesce(Subquery(levels.values("quantity")[:1]), Value(0), output_field=dec3),
                avg_cost=Subquery(levels.values("avg_cost")[:1]),
                needs_count=Coalesce(
                    Subquery(levels.values("needs_count")[:1]), Value(False), output_field=BooleanField()
                ),
            )
            if self.request.query_params.get("low") == "1":
                from django.db.models import F

                qs = qs.filter(track_stock=True, stock_quantity__lte=F("reorder_level"))
        return qs

    def perform_create(self, serializer: Any) -> None:
        data = dict(serializer.validated_data)
        barcodes = data.pop("barcodes", [])
        outlet_prices = data.pop("outlet_prices", None)
        serializer.instance = services.save_product(
            actor=user_of(self.request),
            data=data,
            barcodes=barcodes,
            outlet_prices=outlet_prices,
            request=self.request._request,
        )

    def perform_update(self, serializer: Any) -> None:
        data = dict(serializer.validated_data)
        barcodes = data.pop("barcodes", None)
        outlet_prices = data.pop("outlet_prices", None)
        instance = Product.objects.select_for_update().get(pk=serializer.instance.pk)
        serializer.instance = services.save_product(
            actor=user_of(self.request),
            data=data,
            instance=instance,
            barcodes=barcodes,
            outlet_prices=outlet_prices,
            request=self.request._request,
        )

    def get_serializer_context(self) -> dict[str, Any]:
        return {**super().get_serializer_context(), "request": self.request}

    @action(detail=False)
    def lookup(self, request: Request) -> Response:
        code = request.query_params.get("code", "").strip()
        product = (
            Product.objects.filter(barcodes__code=code).select_related("category", "unit").first() if code else None
        )
        if product is None:
            return Response({"detail": "No product has this barcode.", "code": "not_found"}, status=404)
        return Response(self.get_serializer(product).data)

    @action(detail=True)
    def price_history(self, request: Request, pk: str | None = None) -> Response:
        product = self.get_object()
        rows = product.price_history.select_related("outlet", "changed_by")[:200]
        return Response(PriceHistorySerializer(rows, many=True, context={"request": request}).data)

    @action(detail=True, methods=["post"], parser_classes=[MultiPartParser])
    def image(self, request: Request, pk: str | None = None) -> Response:
        product = self.get_object()
        upload = request.FILES.get("image")
        if product.image:
            product.image.delete(save=False)
        if upload is None:
            product.image = ""  # type: ignore[assignment]
            product.save(update_fields=["image", "updated_at"])
        else:
            ext = validate_image(upload)
            product.image.save(f"p.{ext}", upload, save=False)
            product.save(update_fields=["image", "updated_at"])
        audit.record("product_image_changed", user=user_of(request), entity=product, request=request._request)
        return Response(self.get_serializer(product).data)

    @action(detail=True, methods=["post"])
    def generate_barcode(self, request: Request, pk: str | None = None) -> Response:
        product = self.get_object()
        bc = services.generate_barcode(product)
        audit.record(
            "barcode_generated",
            user=user_of(request),
            entity=product,
            new={"barcode": bc.code},
            request=request._request,
        )
        return Response({"code": bc.code})

    @action(detail=False, methods=["post"])
    def bulk_price(self, request: Request) -> Response:
        ser = BulkPriceSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        d = ser.validated_data
        changed = services.bulk_price_update(
            actor=user_of(request),
            product_ids=d["product_ids"],
            mode=d["mode"],
            value=d["value"],
            round_to=d.get("round_to"),
            request=request._request,
        )
        return Response({"changed": changed})

    def _csv_upload(self, request: Request) -> bytes:
        upload = request.FILES.get("file")
        if upload is None:
            raise BusinessError("Choose a CSV file to import.")
        if upload.size is None or upload.size > MAX_CSV_BYTES:
            raise BusinessError("The file is too large. The limit is 2 MB.")
        if not (upload.name or "").lower().endswith(".csv"):
            raise BusinessError("Use a .csv file. In Excel choose File > Save As > CSV UTF-8.")
        return upload.read()

    @action(detail=False, methods=["post"], parser_classes=[MultiPartParser])
    def import_preview(self, request: Request) -> Response:
        rows = services.parse_import(self._csv_upload(request))
        return Response(
            {
                "rows": [
                    {
                        "line": r.line,
                        "name": r.name,
                        "action": r.action,
                        "errors": r.errors,
                        "sale_price": str(r.data.get("sale_price", "")),
                        "barcodes": r.barcodes,
                    }
                    for r in rows
                ],
                "summary": {
                    "create": sum(r.action == "create" for r in rows),
                    "update": sum(r.action == "update" for r in rows),
                    "error": sum(r.action == "error" for r in rows),
                },
            }
        )

    @action(detail=False, methods=["post"], parser_classes=[MultiPartParser])
    def import_commit(self, request: Request) -> Response:
        if not is_manager_or_owner(user_of(request)):
            raise BusinessError("Only a manager or the owner can import products.")
        result = services.commit_import(
            actor=user_of(request), content=self._csv_upload(request), request=request._request
        )
        return Response(result, status=status.HTTP_201_CREATED)

    @action(detail=False)
    def export(self, request: Request) -> HttpResponse:
        qs = self.filter_queryset(self.get_queryset())
        body = services.export_csv(qs, include_cost=can_see_cost(user_of(request)))
        stamp = timezone.localdate().isoformat()
        resp = HttpResponse("﻿" + body, content_type="text/csv; charset=utf-8")
        resp["Content-Disposition"] = f'attachment; filename="products-{stamp}.csv"'
        return resp

    @action(detail=False)
    def import_template(self, request: Request) -> HttpResponse:
        body = (
            ",".join(services.CSV_COLUMNS)
            + "\n"
            + "SKU-001,Mineral Water 500ml,packaged,Drinks,pcs,60,40,8961234567890,24,yes,yes\n"
            + ",Chicken Samosa,prepared,Snacks,pcs,50,18,,0,no,yes\n"
            + ",Cooking Oil,ingredient,Kitchen,ltr,0,520,,5,yes,yes\n"
        )
        resp = HttpResponse("﻿" + body, content_type="text/csv; charset=utf-8")
        resp["Content-Disposition"] = 'attachment; filename="product-import-template.csv"'
        return resp
