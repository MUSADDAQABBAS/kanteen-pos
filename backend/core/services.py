from __future__ import annotations

from typing import Any

from django.conf import settings
from django.contrib.auth import authenticate, login, logout
from django.contrib.auth.hashers import make_password
from django.contrib.auth.password_validation import validate_password
from django.db import transaction
from django.http import HttpRequest
from django.utils import timezone

from . import audit, ratelimit
from .access import outlet_ids
from .exceptions import BusinessError
from .models import AccountRequest, Notification, NotificationKind, NotificationLevel, Outlet, Role, User


def sign_in(request: HttpRequest, username: str, password: str) -> User:
    ip = audit.client_ip(request) or "unknown"
    # Only failures count, so a busy shared counter PC is never locked out by normal sign-ins.
    ratelimit.check("login-ip", ip, settings.LOGIN_IP_RATE_LIMIT)
    ratelimit.check("login-user", username.lower(), settings.LOGIN_RATE_LIMIT)
    user = authenticate(request, username=username, password=password)
    if (
        user is None
        and AccountRequest.objects.filter(username__iexact=username, status=AccountRequest.Status.PENDING).exists()
    ):
        raise BusinessError("Your account request is waiting for the owner's approval.", code="pending_approval")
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


def username_taken(username: str) -> bool:
    return (
        User.objects.filter(username__iexact=username).exists()
        or AccountRequest.objects.filter(username__iexact=username, status=AccountRequest.Status.PENDING).exists()
    )


@transaction.atomic
def request_account(*, data: dict[str, Any], request: HttpRequest) -> AccountRequest:
    """Public sign-up: stores a request with a hashed password. It grants no access by itself."""
    ip = audit.client_ip(request) or "unknown"
    ratelimit.check("register", ip, settings.REGISTER_RATE_LIMIT)
    ratelimit.fail("register", ip, settings.REGISTER_RATE_LIMIT)  # every request counts
    username = data["username"].strip()
    if username_taken(username):
        raise BusinessError("That username is already taken. Choose another.", code="username_taken")
    validate_password(data["password"], User(username=username, display_name=data["display_name"]))
    req = AccountRequest.objects.create(
        username=username,
        display_name=data["display_name"].strip(),
        phone=data.get("phone", "").strip(),
        message=data.get("message", "").strip(),
        password_hash=make_password(data["password"]),
        ip_address=audit.client_ip(request),
    )
    Notification.objects.create(
        kind=NotificationKind.ACCOUNT_REQUEST,
        level=NotificationLevel.INFO,
        title=f"{req.display_name} asked for an account",
        message=f"Username {req.username}. {req.message}".strip(),
        link="/settings?tab=users",
    )
    audit.record(
        "account_requested",
        user=None,
        entity=req,
        new={"username": username, "name": req.display_name},
        request=request,
    )
    return req


@transaction.atomic
def approve_request(
    *, actor: User, request_id: int, role: str, outlets: list[Outlet], pin: str = "", request: HttpRequest | None = None
) -> User:
    req = AccountRequest.objects.select_for_update().get(pk=request_id)
    if req.status != AccountRequest.Status.PENDING:
        raise BusinessError("This request was already dealt with.")
    if role not in Role.values:
        raise BusinessError("Choose a role.")
    if role != Role.OWNER and not outlets:
        raise BusinessError("Choose at least one outlet.")
    if User.objects.filter(username__iexact=req.username).exists():
        raise BusinessError("A user with this username was created meanwhile. Reject this request.")
    user = User(username=req.username, display_name=req.display_name, role=role, password=req.password_hash)
    if pin:
        user.set_pin(pin)
    user.save()
    if role != Role.OWNER:
        user.outlets.set(outlets)
    req.status = AccountRequest.Status.APPROVED
    req.decided_by, req.decided_at, req.user = actor, timezone.now(), user
    req.save()
    _resolve_request_alert(req)
    audit.record(
        "user_created",
        user=actor,
        entity=user,
        request=request,
        new={"username": user.username, "role": role, "outlets": [o.pk for o in outlets], "from_request": req.pk},
    )
    return user


@transaction.atomic
def reject_request(*, actor: User, request_id: int, note: str, request: HttpRequest | None = None) -> AccountRequest:
    req = AccountRequest.objects.select_for_update().get(pk=request_id)
    if req.status != AccountRequest.Status.PENDING:
        raise BusinessError("This request was already dealt with.")
    req.status = AccountRequest.Status.REJECTED
    req.decided_by, req.decided_at, req.decision_note = actor, timezone.now(), note[:255]
    req.save()
    _resolve_request_alert(req)
    audit.record("account_request_rejected", user=actor, entity=req, new={"note": note}, request=request)
    return req


def _resolve_request_alert(req: AccountRequest) -> None:
    Notification.objects.filter(
        kind=NotificationKind.ACCOUNT_REQUEST, title__startswith=req.display_name, resolved_at__isnull=True
    ).update(resolved_at=timezone.now())
