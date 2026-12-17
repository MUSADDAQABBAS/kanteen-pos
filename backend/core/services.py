from __future__ import annotations

from typing import Any

from django.conf import settings
from django.contrib.auth import authenticate, login, logout
from django.db import transaction
from django.http import HttpRequest

from . import audit, ratelimit
from .access import outlet_ids
from .exceptions import BusinessError
from .models import Outlet, Role, User


def sign_in(request: HttpRequest, username: str, password: str) -> User:
    ip = audit.client_ip(request) or "unknown"
    # Only failures count, so a busy shared counter PC is never locked out by normal sign-ins.
    ratelimit.check("login-ip", ip, settings.LOGIN_IP_RATE_LIMIT)
    ratelimit.check("login-user", username.lower(), settings.LOGIN_RATE_LIMIT)
    user = authenticate(request, username=username, password=password)
    if user is None:
        ratelimit.fail("login-ip", ip, settings.LOGIN_IP_RATE_LIMIT)
        ratelimit.fail("login-user", username.lower(), settings.LOGIN_RATE_LIMIT)
        audit.record("login_failed", user=None, entity_type="user", label=username[:150], request=request)
        raise BusinessError("Wrong username or password.", code="bad_credentials")
    login(request, user)
    ratelimit.reset("login-user", username.lower())
    audit.record("login", user=user, entity=user, request=request)  # type: ignore[arg-type]
    return user  # type: ignore[return-value]


def sign_out(request: HttpRequest) -> None:
    if request.user.is_authenticated:
        audit.record("logout", user=request.user, entity=request.user, request=request)  # type: ignore[arg-type]
    logout(request)


def verify_approval(
    *, approver_username: str, pin: str, outlet: Outlet | int, request: HttpRequest | None = None, action: str
) -> User:
    """Check a manager/owner PIN for an action at an outlet. Rate-limited per approver."""
    key = approver_username.lower()
    ratelimit.check("pin", key, settings.PIN_RATE_LIMIT)
    approver = User.objects.filter(username__iexact=approver_username, is_active=True).first()
    outlet_id = outlet if isinstance(outlet, int) else outlet.pk
    valid = (
        approver is not None
        and approver.role in (Role.OWNER, Role.MANAGER)
        and approver.check_pin(pin)
        and (outlet_ids(approver) is None or outlet_id in (outlet_ids(approver) or []))
    )
    if not valid:
        ratelimit.fail("pin", key, settings.PIN_RATE_LIMIT)
        audit.record(
            "approval_failed",
            user=request.user if request else None,  # type: ignore[arg-type]
            entity_type="user",
            label=approver_username[:150],
            outlet=outlet_id,
            new={"action": action},
            request=request,
        )
        raise BusinessError("Approval PIN is not correct for that manager.", code="bad_pin")
    ratelimit.reset("pin", key)
    assert approver is not None
    return approver


USER_AUDIT_FIELDS = ["username", "display_name", "role", "is_active"]


@transaction.atomic
def save_user(
    *, actor: User, data: dict[str, Any], instance: User | None = None, request: HttpRequest | None = None
) -> User:
    password = data.pop("password", None)
    pin = data.pop("pin", None)
    outlets = data.pop("outlets", None)
    old = audit.snapshot(instance, USER_AUDIT_FIELDS) if instance else {}
    old_outlets = sorted(instance.outlets.values_list("id", flat=True)) if instance else []
    changing_self = instance is not None and instance.pk == actor.pk
    if changing_self and (data.get("role", actor.role) != actor.role or data.get("is_active", True) is False):
        raise BusinessError("You cannot change your own role or deactivate yourself.")
    user = instance or User()
    for key, value in data.items():
        setattr(user, key, value)
    if password:
        user.set_password(password)
    elif instance is None:
        raise BusinessError("A password is required for a new user.")
    if pin:
        user.set_pin(pin)
    user.save()
    if outlets is not None:
        user.outlets.set(outlets)
    new = audit.snapshot(user, USER_AUDIT_FIELDS)
    new_outlets = sorted(user.outlets.values_list("id", flat=True))
    o, n = audit.changed(old, new)
    if old_outlets != new_outlets:
        o["outlets"], n["outlets"] = old_outlets, new_outlets
    if password and instance is not None:
        n["password"] = "changed"  # noqa: S105
    if pin:
        n["pin"] = "changed"
    if n or instance is None:
        audit.record(
            "user_created" if instance is None else "user_changed",
            user=actor,
            entity=user,
            old=o or None,
            new=n,
            request=request,
        )
    return user
