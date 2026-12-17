"""Who may see and do what. Every rule in the role matrix is enforced from here."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, cast

from django.db.models import QuerySet
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.permissions import SAFE_METHODS, BasePermission

from .models import BusinessSettings, Outlet, Role

if TYPE_CHECKING:
    from rest_framework.request import Request
    from rest_framework.views import APIView

    from .models import User


def user_of(request: Request) -> User:
    """The signed-in user of a DRF request (views run behind IsAuthenticated)."""
    return cast("User", request.user)


def outlet_ids(user: User) -> list[int] | None:
    """Outlet ids the user may see; ``None`` means every outlet (owner)."""
    if user.role == Role.OWNER:
        return None
    cached: list[int] | None = getattr(user, "_outlet_ids_cache", None)
    if cached is None:
        cached = list(user.outlets.filter(is_active=True).values_list("id", flat=True))
        user._outlet_ids_cache = cached  # type: ignore[attr-defined]
    return cached


def accessible_outlets(user: User) -> QuerySet[Outlet]:
    ids = outlet_ids(user)
    qs = Outlet.objects.all()
    return qs if ids is None else qs.filter(id__in=ids)


def filter_by_outlet(qs: QuerySet[Any], user: User, field: str = "outlet") -> QuerySet[Any]:
    ids = outlet_ids(user)
    return qs if ids is None else qs.filter(**{f"{field}__in": ids})


def require_outlet(user: User, outlet: Outlet | int | None) -> Outlet:
    """Return the outlet if the user may use it. Unknown and forbidden look the same (404)."""
    if outlet is None:
        raise NotFound("Outlet not found.")
    outlet_id = outlet if isinstance(outlet, int) else outlet.pk
    ids = outlet_ids(user)
    if ids is not None and outlet_id not in ids:
        raise NotFound("Outlet not found.")
    if isinstance(outlet, Outlet):
        return outlet
    try:
        return Outlet.objects.get(pk=outlet_id)
    except Outlet.DoesNotExist as exc:
        raise NotFound("Outlet not found.") from exc


def is_manager_or_owner(user: User) -> bool:
    return user.is_authenticated and user.role in (Role.OWNER, Role.MANAGER)


def can_see_cost(user: User | None) -> bool:
    if user is None or not user.is_authenticated:
        return False
    if user.role == Role.OWNER:
        return True
    if user.role == Role.MANAGER:
        return BusinessSettings.load().manager_can_see_cost
    return False


def require_cost_access(user: User) -> None:
    if not can_see_cost(user):
        raise PermissionDenied("You do not have access to cost and profit figures.")


class IsOwner(BasePermission):
    message = "Only the owner can do this."

    def has_permission(self, request: Request, view: APIView) -> bool:
        return bool(request.user and request.user.is_authenticated and request.user.role == Role.OWNER)


class IsManagerOrOwner(BasePermission):
    message = "Only a manager or the owner can do this."

    def has_permission(self, request: Request, view: APIView) -> bool:
        return is_manager_or_owner(request.user)  # type: ignore[arg-type]


class ReadAnyWriteManager(BasePermission):
    """Everyone signed in may read; only managers and the owner may change."""

    message = "Only a manager or the owner can change this."

    def has_permission(self, request: Request, view: APIView) -> bool:
        if not (request.user and request.user.is_authenticated):
            return False
        return request.method in SAFE_METHODS or is_manager_or_owner(request.user)  # type: ignore[arg-type]


class CanSeeCost(BasePermission):
    message = "You do not have access to cost and profit figures."

    def has_permission(self, request: Request, view: APIView) -> bool:
        return can_see_cost(request.user)  # type: ignore[arg-type]


class CostFieldsMixin:
    """Serializer mixin: drops ``Meta.cost_fields`` for users who may not see cost.

    The fields are removed from the serializer itself, so they never reach the response.
    """

    def get_fields(self) -> dict[str, Any]:
        fields: dict[str, Any] = super().get_fields()  # type: ignore[misc]
        request = self.context.get("request")  # type: ignore[attr-defined]
        user = getattr(request, "user", None)
        if not can_see_cost(user):
            for name in getattr(self.Meta, "cost_fields", ()):  # type: ignore[attr-defined]
                fields.pop(name, None)
        return fields
