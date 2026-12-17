from __future__ import annotations

from typing import Any

from django.db.models import QuerySet, Sum
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.request import Request
from rest_framework.response import Response

from core.access import IsManagerOrOwner, filter_by_outlet, require_outlet, user_of
from core.views import AuditedModelViewSet

from . import services
from .models import Expense, ExpenseCategory
from .serializers import ExpenseCategorySerializer, ExpenseSerializer


class ExpenseCategoryViewSet(AuditedModelViewSet):
    serializer_class = ExpenseCategorySerializer
    permission_classes = [IsManagerOrOwner]
    queryset = ExpenseCategory.objects.all()
    audit_fields = ["name", "is_active"]
    pagination_class = None


class ExpenseViewSet(viewsets.ModelViewSet):  # type: ignore[type-arg]
    serializer_class = ExpenseSerializer
    permission_classes = [IsManagerOrOwner]
    parser_classes = [JSONParser, MultiPartParser, FormParser]
    http_method_names = ["get", "post", "patch", "head", "options"]
    filterset_fields = {
        "outlet": ["exact"],
        "category": ["exact"],
        "expense_date": ["gte", "lte"],
        "is_void": ["exact"],
    }
    search_fields = ["description", "payee"]
    ordering_fields = ["expense_date", "amount"]

    def get_queryset(self) -> QuerySet[Expense]:
        qs = Expense.objects.select_related("category", "outlet", "created_by")
        return filter_by_outlet(qs, user_of(self.request))

    def list(self, request: Request, *args: Any, **kwargs: Any) -> Response:
        response = super().list(request, *args, **kwargs)
        total = self.filter_queryset(self.get_queryset()).filter(is_void=False).aggregate(t=Sum("amount"))["t"]
        response.data["total"] = f"{total or 0:.2f}"  # type: ignore[index]
        return response

    def perform_create(self, serializer: Any) -> None:
        data = dict(serializer.validated_data)
        require_outlet(user_of(self.request), data["outlet"])
        serializer.instance = services.save_expense(
            actor=user_of(self.request),
            data=data,
            receipt=self.request.FILES.get("receipt"),
            request=self.request._request,
        )

    def perform_update(self, serializer: Any) -> None:
        data = dict(serializer.validated_data)
        if "outlet" in data:
            require_outlet(user_of(self.request), data["outlet"])
        serializer.instance = services.save_expense(
            actor=user_of(self.request),
            data=data,
            instance=serializer.instance,
            receipt=self.request.FILES.get("receipt"),
            request=self.request._request,
        )

    @action(detail=True, methods=["post"])
    def void(self, request: Request, pk: str | None = None) -> Response:
        expense = services.void_expense(
            actor=user_of(request),
            expense=self.get_object(),
            reason=str(request.data.get("reason", "")),
            request=request._request,
        )
        return Response(ExpenseSerializer(expense, context={"request": request}).data, status=status.HTTP_200_OK)
