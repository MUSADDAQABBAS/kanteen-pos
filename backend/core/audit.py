"""Audit trail helper: who did what, when, with old and new values."""

from __future__ import annotations

import datetime as dt
import uuid
from decimal import Decimal
from typing import Any

from django.db import models
from django.http import HttpRequest

from .models import AuditLog, Outlet, User


def _json_safe(value: Any) -> Any:
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, (dt.datetime, dt.date)):
        return value.isoformat()
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, models.Model):
        return value.pk
    if isinstance(value, dict):
        return {str(k): _json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_json_safe(v) for v in value]
    if hasattr(value, "name") and hasattr(value, "url"):  # file fields
        return value.name or None
    return value


def snapshot(obj: models.Model, fields: list[str]) -> dict[str, Any]:
    return {f: _json_safe(getattr(obj, f)) for f in fields}


def changed(old: dict[str, Any], new: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    keys = [k for k in new if old.get(k) != new.get(k)]
    return {k: old.get(k) for k in keys}, {k: new[k] for k in keys}


def client_ip(request: HttpRequest | None) -> str | None:
    if request is None:
        return None
    forwarded = request.META.get("HTTP_X_FORWARDED_FOR", "")
    ip = forwarded.split(",")[0].strip() if forwarded else request.META.get("REMOTE_ADDR")
    return ip or None


def record(
    action: str,
    *,
    user: User | Any | None,
    entity: models.Model | None = None,
    entity_type: str = "",
    entity_id: str = "",
    label: str = "",
    outlet: Outlet | int | None = None,
    old: dict[str, Any] | None = None,
    new: dict[str, Any] | None = None,
    request: HttpRequest | None = None,
) -> AuditLog:
    if entity is not None:
        entity_type = entity_type or entity._meta.model_name or ""
        entity_id = entity_id or str(entity.pk)
        label = label or str(entity)[:255]
    real_user = user if user is not None and user.is_authenticated else None
    return AuditLog.objects.create(
        user=real_user,
        username=(real_user.username if real_user else (user.username if user else "")) or "",
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        entity_label=label[:255],
        outlet_id=outlet if isinstance(outlet, int) or outlet is None else outlet.pk,
        old_values=_json_safe(old) if old else None,
        new_values=_json_safe(new) if new else None,
        ip_address=client_ip(request),
    )
