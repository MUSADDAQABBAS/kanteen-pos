"""Scheduled alerts (Celery beat): low stock and items close to expiry."""

from __future__ import annotations

import datetime as dt

from celery import shared_task
from django.db.models import F, Sum
from django.utils import timezone

from core.models import BusinessSettings, Notification, NotificationKind, NotificationLevel

from .models import StockLevel


@shared_task
def stock_alerts() -> int:
    """Open one notification per low item and outlet; resolve it once stock is back above the level."""
    low = StockLevel.objects.select_related("product", "outlet").filter(
        product__is_active=True,
        product__track_stock=True,
        product__reorder_level__gt=0,
        quantity__lte=F("product__reorder_level"),
    )
    keys = set()
    for lv in low:
        key = f"low:{lv.outlet_id}:{lv.product_id}"
        keys.add(key)
        Notification.objects.update_or_create(
            dedupe_key=key,
            defaults={
                "kind": NotificationKind.LOW_STOCK,
                "level": NotificationLevel.CRITICAL if lv.quantity <= 0 else NotificationLevel.WARNING,
                "outlet_id": lv.outlet_id,
                "title": f"{lv.product.name}: {lv.quantity.normalize()} left at {lv.outlet.name}",
                "message": f"At or below the reorder level of {lv.product.reorder_level.normalize()}. Reorder soon.",
                "link": "/stock?tab=levels",
                "resolved_at": None,
            },
        )
    Notification.objects.filter(kind=NotificationKind.LOW_STOCK, resolved_at__isnull=True).exclude(
        dedupe_key__in=keys
    ).update(resolved_at=timezone.now())
    return len(keys)


@shared_task
def expiry_alerts() -> int:
    """Purchase lines that expire within the configured days at outlets that still hold the item."""
    from purchasing.models import PurchaseItem

    days = BusinessSettings.load().expiry_alert_days
    today = timezone.localdate()
    soon = (
        PurchaseItem.objects.filter(
            expiry_date__gte=today - dt.timedelta(days=30), expiry_date__lte=today + dt.timedelta(days=days)
        )
        .values("product", "product__name", "purchase__outlet", "purchase__outlet__name", "expiry_date")
        .annotate(q=Sum("quantity"))
    )
    created = 0
    for row in soon:
        held = StockLevel.objects.filter(
            product_id=row["product"], outlet_id=row["purchase__outlet"], quantity__gt=0
        ).first()
        if held is None:
            continue
        expired = row["expiry_date"] < today
        _, made = Notification.objects.get_or_create(
            dedupe_key=f"expiry:{row['purchase__outlet']}:{row['product']}:{row['expiry_date']}",
            defaults={
                "kind": NotificationKind.EXPIRY,
                "level": NotificationLevel.CRITICAL if expired else NotificationLevel.WARNING,
                "outlet_id": row["purchase__outlet"],
                "title": f"{row['product__name']} {'expired' if expired else 'expires'} on "
                f"{row['expiry_date']:%d %b} at {row['purchase__outlet__name']}",
                "message": f"A delivery of {row['q'].normalize()} has this expiry date; "
                f"{held.quantity.normalize()} in stock. Check the shelf and record waste if needed.",
                "link": "/stock?tab=levels",
            },
        )
        created += made
    return created
