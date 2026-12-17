from __future__ import annotations

from celery import shared_task


@shared_task
def backup_database() -> str:
    from .backup import run_backup

    return str(run_backup())
