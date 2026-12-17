"""Nightly PostgreSQL backup: pg_dump (custom format), verify, copy off-server with rclone, prune."""

from __future__ import annotations

import datetime as dt
import os
import shutil
import subprocess
from pathlib import Path

import structlog
from django.conf import settings
from django.db import connection
from django.utils import timezone

from .models import Notification, NotificationKind, NotificationLevel

log = structlog.get_logger("backup")


def _pg_env() -> tuple[list[str], dict[str, str]]:
    db = settings.DATABASES["default"]
    env = {**os.environ, "PGPASSWORD": str(db.get("PASSWORD") or "")}
    args = ["-h", str(db.get("HOST") or "localhost"), "-p", str(db.get("PORT") or 5432), "-U", str(db["USER"])]
    return args, env


def _fail(message: str) -> None:
    log.error("backup_failed", error=message)
    Notification.objects.create(
        kind=NotificationKind.BACKUP, level=NotificationLevel.CRITICAL, title="Backup failed", message=message[:1000]
    )


def run_backup() -> Path:
    backup_dir = Path(settings.BACKUP_DIR)
    backup_dir.mkdir(parents=True, exist_ok=True)
    stamp = timezone.localtime().strftime("%Y%m%d-%H%M%S")
    target = backup_dir / f"campusmart-{stamp}.dump"
    conn_args, env = _pg_env()
    dbname = str(settings.DATABASES["default"]["NAME"])
    try:
        subprocess.run(
            ["pg_dump", "-Fc", "--no-owner", *conn_args, "-f", str(target), dbname],
            check=True,
            env=env,
            capture_output=True,
            text=True,
            timeout=3600,
        )
        # A dump that pg_restore cannot list is useless: check it now, not on the day it is needed.
        listing = subprocess.run(
            ["pg_restore", "--list", str(target)], check=True, capture_output=True, text=True, timeout=600
        )
        if "TABLE DATA public sales_sale" not in listing.stdout:
            raise RuntimeError("The dump does not contain the sales table.")
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired, FileNotFoundError, RuntimeError) as exc:
        detail = getattr(exc, "stderr", "") or str(exc)
        target.unlink(missing_ok=True)
        _fail(f"Database dump failed: {detail}")
        raise
    if settings.BACKUP_REMOTE:
        try:
            subprocess.run(
                ["rclone", "copy", str(target), settings.BACKUP_REMOTE],
                check=True,
                capture_output=True,
                text=True,
                timeout=3600,
            )
            subprocess.run(
                ["rclone", "delete", "--min-age", f"{settings.BACKUP_KEEP_DAYS}d", settings.BACKUP_REMOTE],
                check=False,
                capture_output=True,
                text=True,
                timeout=600,
            )
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired, FileNotFoundError) as exc:
            _fail(f"Backup {target.name} was made but not copied off the server: {getattr(exc, 'stderr', exc)}")
    cutoff = timezone.now() - dt.timedelta(days=settings.BACKUP_KEEP_DAYS)
    for old in backup_dir.glob("campusmart-*.dump"):
        if dt.datetime.fromtimestamp(old.stat().st_mtime, tz=dt.UTC) < cutoff:
            old.unlink()
    Notification.objects.filter(kind=NotificationKind.BACKUP, resolved_at__isnull=True).update(
        resolved_at=timezone.now()
    )
    log.info("backup_done", file=target.name, bytes=target.stat().st_size, remote=bool(settings.BACKUP_REMOTE))
    connection.close()
    return target


def tools_available() -> bool:
    return shutil.which("pg_dump") is not None and shutil.which("pg_restore") is not None
