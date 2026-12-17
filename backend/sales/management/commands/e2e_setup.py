"""Known data for the browser tests (frontend/e2e). Refuses to run in production."""

from __future__ import annotations

import datetime as dt
import json
from decimal import Decimal
from typing import Any

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from catalogue.models import Category, Product, ProductBarcode, ProductType, Unit
from core.models import Outlet, Role, Terminal, User
from inventory.models import StockLevel
from purchasing.models import Supplier
from purchasing.services import PurchaseLine, create_purchase
from sales import services
from sales.models import Shift

PASSWORDS = {"e2e_cashier": "Cashier-e2e-2026", "e2e_manager": "Manager-e2e-2026"}


class Command(BaseCommand):
    help = "Create or reset the fixed data used by the Playwright tests (never in production)."

    def handle(self, *args: Any, **opts: Any) -> None:
        if settings.IS_PRODUCTION:
            raise CommandError("e2e_setup refuses to run in production.")
        outlet, _ = Outlet.objects.get_or_create(code="E2E", defaults={"name": "Test Outlet"})
        terminal, _ = Terminal.objects.get_or_create(code="E1", defaults={"name": "Test counter", "outlet": outlet})
        users = {}
        for username, role in (("e2e_cashier", Role.CASHIER), ("e2e_manager", Role.MANAGER)):
            user, _ = User.objects.get_or_create(username=username, defaults={"role": role})
            user.role = role
            user.display_name = "Test Cashier" if role == Role.CASHIER else "Test Manager"
            user.set_password(PASSWORDS[username])
            if role == Role.MANAGER:
                user.set_pin("2468")
            user.is_active = True
            user.save()
            user.outlets.set([outlet])
            users[role] = user
        # Close anything left open by an earlier run so every run starts at "open your shift".
        for shift in Shift.objects.filter(status=Shift.Status.OPEN).filter(terminal=terminal) | Shift.objects.filter(
            status=Shift.Status.OPEN, user__in=users.values()
        ):
            services.close_shift(
                user=users[Role.MANAGER], shift=shift, denominations={}, last_sequence_seen=0, note="Reset by e2e_setup"
            )
        unit, _ = Unit.objects.get_or_create(symbol="pcs", defaults={"name": "Pieces"})
        cat, _ = Category.objects.get_or_create(name="Test items", defaults={"sort_order": 1})
        supplier, _ = Supplier.objects.get_or_create(name="Test Supplier")
        specs = [
            ("E2E Water", "900000000001", "50", ProductType.PACKAGED),
            ("E2E Chips", "900000000002", "30", ProductType.PACKAGED),
            ("E2E Samosa", None, "40", ProductType.PREPARED),
        ]
        for name, code, price, ptype in specs:
            product, _ = Product.objects.update_or_create(
                name=name,
                defaults={
                    "sale_price": Decimal(price),
                    "product_type": ptype,
                    "unit": unit,
                    "category": cat,
                    "cost_price": Decimal("15"),
                    "track_stock": ptype != ProductType.PREPARED,
                    "is_active": True,
                },
            )
            if code:
                ProductBarcode.objects.get_or_create(code=code, defaults={"product": product})
                level = StockLevel.objects.filter(product=product, outlet=outlet).first()
                if level is None or level.quantity < 100:
                    create_purchase(
                        actor=users[Role.MANAGER],
                        outlet=outlet,
                        supplier=supplier,
                        purchase_date=dt.date.today(),
                        lines=[PurchaseLine(product, Decimal("200"), Decimal("20"))],
                    )
        self.stdout.write(json.dumps({"outlet": outlet.pk, "terminal": terminal.pk, "terminal_code": terminal.code}))
