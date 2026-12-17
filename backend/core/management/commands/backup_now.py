from typing import Any

from django.core.management.base import BaseCommand

from core.backup import run_backup


class Command(BaseCommand):
    help = "Make a database backup now (same as the nightly job)."

    def handle(self, *args: Any, **opts: Any) -> None:
        self.stdout.write(self.style.SUCCESS(f"Backup written: {run_backup()}"))
