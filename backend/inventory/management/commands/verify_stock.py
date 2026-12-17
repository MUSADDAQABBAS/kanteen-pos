"""Check that every stock level equals the sum of its movements."""

from __future__ import annotations

from typing import Any

from django.core.management.base import BaseCommand, CommandError

from inventory.services import verify_stock


class Command(BaseCommand):
    help = "Verify that stock levels equal the sum of stock movements."

    def handle(self, *args: Any, **opts: Any) -> None:
        problems = verify_stock()
        if problems:
            for p in problems:
                self.stderr.write(
                    f"outlet {p['outlet']} product {p['product']}: level {p['level']} "
                    f"but movements sum to {p['movements']}"
                )
            raise CommandError(f"{len(problems)} stock level(s) do not match their movements.")
        self.stdout.write(self.style.SUCCESS("All stock levels match their movements."))
