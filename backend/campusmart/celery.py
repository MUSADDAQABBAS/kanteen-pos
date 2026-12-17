import os

from celery import Celery
from celery.schedules import crontab

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "campusmart.settings")

app = Celery("campusmart")
app.config_from_object("django.conf:settings", namespace="CELERY")
app.autodiscover_tasks()

app.conf.beat_schedule = {
    "stock-alerts": {"task": "inventory.tasks.stock_alerts", "schedule": crontab(minute="*/30")},
    "expiry-alerts": {"task": "inventory.tasks.expiry_alerts", "schedule": crontab(hour=7, minute=0)},
    "nightly-backup": {"task": "core.tasks.backup_database", "schedule": crontab(hour=2, minute=30)},
}
