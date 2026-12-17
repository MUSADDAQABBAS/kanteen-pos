import os

from celery import Celery

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "campusmart.settings")

app = Celery("campusmart")
app.config_from_object("django.conf:settings", namespace="CELERY")
app.autodiscover_tasks()

app.conf.beat_schedule = {}
