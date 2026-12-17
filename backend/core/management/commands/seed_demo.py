"""Demo data: 3 outlets, a realistic catalogue and N days of trading. Refuses to run in production.

Rows are written in bulk for speed, but every stock change is a real movement with the right balance and
weighted average, so ``verify_stock`` passes and every report adds up.
"""

from __future__ import annotations

import datetime as dt
import random
import uuid
from collections import defaultdict
from contextlib import contextmanager
from decimal import ROUND_HALF_UP, Decimal
from typing import Any
from zoneinfo import ZoneInfo

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError, CommandParser
from django.db import connection, transaction

from catalogue.models import Category, PriceHistory, Product, ProductBarcode, ProductType, Unit
from core.models import BusinessSettings, Outlet, Role, Terminal, User
from customers.models import CreditEntry, Customer
from expenses.models import Expense, ExpenseCategory
from inventory.models import MovementKind, StockLevel, StockMovement
from purchasing.models import Purchase, PurchaseItem, Supplier, SupplierPayment
from sales.models import CashMovement, Payment, Refund, RefundItem, Sale, SaleItem, Shift

TZ = ZoneInfo(settings.TIME_ZONE)
Q2, Q4 = Decimal("0.01"), Decimal("0.0001")
DEMO_PASSWORD = "Demo-pass-2026"  # noqa: S105 - demo data only; seed_demo never runs in production

# name, category, unit, price, cost, barcode, popularity
PACKAGED = [
    ("Nestle Pure Life 500ml", "Drinks", "pcs", 60, 41, "6291003001019", 30),
    ("Nestle Pure Life 1.5L", "Drinks", "pcs", 110, 78, "6291003001026", 8),
    ("Coca-Cola 345ml Can", "Drinks", "pcs", 120, 88, "5449000131805", 14),
    ("Pepsi 345ml Can", "Drinks", "pcs", 120, 87, "8961100001023", 12),
    ("Sting Energy 250ml", "Drinks", "pcs", 110, 79, "8961100002013", 10),
    ("Olper's Milk 250ml", "Drinks", "pcs", 90, 70, "8964000123450", 9),
    ("Nestle Fruita Vitals Mango 200ml", "Drinks", "pcs", 70, 52, "8961001234561", 11),
    ("Shezan Apple 250ml", "Drinks", "pcs", 60, 44, "8961012000011", 8),
    ("Lays Masala 30g", "Snacks", "pcs", 70, 55, "0089612345", 20),
    ("Lays Salted 30g", "Snacks", "pcs", 70, 55, "0089612346", 12),
    ("Kurkure Chutney Chaska", "Snacks", "pcs", 50, 39, "8964000001017", 14),
    ("Slanty Vegetable", "Snacks", "pcs", 30, 23, "8961010101012", 12),
    ("Super Crisp BBQ", "Snacks", "pcs", 50, 38, "8961000000222", 8),
    ("Peek Freans Sooper", "Bakery", "pcs", 60, 46, "8964000102011", 10),
    ("LU Prince Chocolate", "Bakery", "pcs", 50, 38, "8964000101014", 11),
    ("LU Gala Egg", "Bakery", "pcs", 40, 30, "8964000101021", 7),
    ("Candi Biscuit", "Bakery", "pcs", 30, 22, "8964000101038", 9),
    ("Cadbury Dairy Milk 24g", "Snacks", "pcs", 140, 108, "7622210100153", 7),
    ("KitKat 2 Finger", "Snacks", "pcs", 100, 77, "8964000111112", 6),
    ("Dawn Bread Small", "Bakery", "pcs", 120, 98, "8961200000015", 3),
    ("Ball Pen Blue", "Stationery", "pcs", 25, 15, "8961300000012", 4),
    ("A4 Register 100 pages", "Stationery", "pcs", 180, 130, "8961300000029", 2),
]
PREPARED = [
    ("Chicken Samosa", "Hot food", 50, 19, 18),
    ("Aloo Samosa", "Hot food", 40, 13, 14),
    ("Chicken Roll Paratha", "Hot food", 250, 128, 9),
    ("Shami Burger", "Hot food", 180, 92, 8),
    ("Club Sandwich", "Hot food", 280, 150, 5),
    ("Plain Fries", "Hot food", 150, 62, 8),
    ("Chicken Biryani Plate", "Hot food", 300, 165, 7),
    ("Doodh Patti Chai", "Tea & coffee", 70, 26, 26),
    ("Green Tea", "Tea & coffee", 50, 12, 6),
    ("Instant Coffee", "Tea & coffee", 120, 48, 8),
]
INGREDIENTS = [
    ("Flour (atta)", "kg", 145, 0.010),
    ("Cooking Oil", "ltr", 560, 0.006),
    ("Fresh Milk", "ltr", 220, 0.035),
    ("Sugar", "kg", 160, 0.012),
    ("Tea Leaves", "kg", 1800, 0.0015),
    ("Chicken", "kg", 780, 0.022),
    ("Potatoes", "kg", 90, 0.025),
    ("Basmati Rice", "kg", 380, 0.012),
]
FIRST = [
    "Ali",
    "Ayesha",
    "Bilal",
    "Fatima",
    "Hamza",
    "Hira",
    "Usman",
    "Zainab",
    "Saad",
    "Maryam",
    "Taha",
    "Iqra",
    "Hassan",
    "Sana",
    "Omar",
    "Noor",
    "Daniyal",
    "Amna",
    "Fahad",
    "Rida",
]
LAST = ["Khan", "Ahmed", "Malik", "Raza", "Hussain", "Iqbal", "Siddiqui", "Butt", "Shah", "Chaudhry"]


def money(x: Decimal) -> Decimal:
    return x.quantize(Q2, rounding=ROUND_HALF_UP)


@contextmanager
def manual_timestamps() -> Any:
    """Let bulk_create keep our historical created_at values."""
    fields = [
        m._meta.get_field("created_at")
        for m in (StockMovement, Sale, Refund, CashMovement, CreditEntry, Purchase, SupplierPayment, Expense)
    ]
    saved = [(f, f.auto_now_add) for f in fields]
    for f in fields:
        f.auto_now_add = False  # type: ignore[attr-defined]
    try:
        yield
    finally:
        for f, v in saved:
            f.auto_now_add = v  # type: ignore[attr-defined]


class Stock:
    """Running stock per (outlet, product) producing movements exactly like the stock engine."""

    def __init__(self) -> None:
        self.qty: dict[tuple[int, int], Decimal] = defaultdict(lambda: Decimal("0"))
        self.avg: dict[tuple[int, int], Decimal] = defaultdict(lambda: Decimal("0"))
        self.movements: list[StockMovement] = []

    def move(
        self,
        outlet: int,
        product: int,
        kind: str,
        qty: Decimal,
        cost: Decimal | None,
        when: dt.datetime,
        user: User,
        ref: tuple[str, str] = ("", ""),
        reason: str = "",
    ) -> Decimal:
        key = (outlet, product)
        unit_cost = (cost if cost is not None else self.avg[key]).quantize(Q4)
        if qty > 0:
            old_q, old_a = self.qty[key], self.avg[key]
            self.avg[key] = (
                unit_cost if old_q <= 0 else ((old_q * old_a + qty * unit_cost) / (old_q + qty)).quantize(Q4)
            )
        self.qty[key] += qty
        self.movements.append(
            StockMovement(
                product_id=product,
                outlet_id=outlet,
                kind=kind,
                quantity=qty,
                unit_cost=unit_cost,
                value=money(qty * unit_cost),
                balance_after=self.qty[key],
                avg_cost_after=self.avg[key],
                reason=reason,
                reference_type=ref[0],
                reference_id=ref[1],
                user=user,
                created_at=when,
            )
        )
        return unit_cost


class Command(BaseCommand):
    help = "Load demo outlets, products and DAYS of sales. Development only."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--days", type=int, default=60)
        parser.add_argument("--flush", action="store_true", help="Delete ALL business data first (dev only)")
        parser.add_argument("--seed", type=int, default=7)

    def handle(self, *args: Any, **opts: Any) -> None:
        if settings.IS_PRODUCTION:
            raise CommandError("seed_demo refuses to run in production.")
        if opts["flush"]:
            self.flush()
        elif Sale.objects.exists() or Product.objects.exists():
            raise CommandError("The database already has products or sales. Use --flush to replace everything.")
        random.seed(opts["seed"])
        with transaction.atomic(), manual_timestamps():
            self.build(opts["days"])
        from inventory.services import verify_stock

        problems = verify_stock()
        self.stdout.write(
            self.style.SUCCESS(
                f"Demo data loaded: {Sale.objects.count()} sales over {opts['days']} days. Stock check: "
                f"{'OK' if not problems else problems[:3]}.\nDemo users manager1-3 and cashier1-3 use the password "
                f"{DEMO_PASSWORD}; an existing owner account keeps its own password."
            )
        )

    def flush(self) -> None:
        tables = [
            m._meta.db_table
            for m in (
                CreditEntry,
                RefundItem,
                Refund,
                Payment,
                SaleItem,
                Sale,
                CashMovement,
                Shift,
                Customer,
                Expense,
                ExpenseCategory,
                SupplierPayment,
                PurchaseItem,
                Purchase,
                Supplier,
                StockMovement,
                StockLevel,
                PriceHistory,
                ProductBarcode,
                Product,
                Category,
                Unit,
            )
        ]
        from inventory.models import Production, StockCount, StockCountLine, Transfer, TransferLine
        from purchasing.models import SupplierReturn, SupplierReturnItem
        from sales.models import HeldCart, SyncIssue

        tables += [
            m._meta.db_table
            for m in (
                Production,
                StockCountLine,
                StockCount,
                TransferLine,
                Transfer,
                SupplierReturnItem,
                SupplierReturn,
                HeldCart,
                SyncIssue,
            )
        ]
        from catalogue.models import OutletPrice
        from core.models import AuditLog, Notification

        tables += [
            OutletPrice._meta.db_table,
            AuditLog._meta.db_table,
            Notification._meta.db_table,
            Notification.read_by.through._meta.db_table,
        ]
        with connection.cursor() as cur:
            cur.execute(f"TRUNCATE {', '.join(tables)} RESTART IDENTITY CASCADE")
        Terminal.objects.all().delete()
        User.outlets.through.objects.all().delete()
        Outlet.objects.all().delete()
        User.objects.exclude(role=Role.OWNER).delete()

    def user(self, username: str, role: str, name: str, outlets: list[Outlet], pin: str | None = None) -> User:
        u, _ = User.objects.get_or_create(username=username, defaults={"role": role})
        u.role, u.display_name = role, name
        u.set_password(DEMO_PASSWORD)
        if pin:
            u.set_pin(pin)
        u.save()
        u.outlets.set(outlets)
        return u

    def build(self, days: int) -> None:
        s = BusinessSettings.load()
        s.business_name = "CampusMart"
        s.address = "University Road"
        s.receipt_footer = "Thank you! Keep your receipt for returns."
        s.quick_cash_amounts = [500, 1000, 5000]
        s.save()
        outlets = [
            Outlet.objects.create(code=c, name=n, address=a)
            for c, n, a in (
                ("MAIN", "Main Block Outlet", "Main academic block, ground floor"),
                ("SCI", "Science Block Outlet", "Science block, near labs"),
                ("LIB", "Library Café", "Central library, first floor"),
            )
        ]
        terminals = [Terminal.objects.create(outlet=o, code=f"{o.code[0]}1", name="Main counter") for o in outlets]
        owner = User.objects.filter(role=Role.OWNER).first() or self.user("owner", Role.OWNER, "Sana Owner", [], "2468")
        managers = [
            self.user(f"manager{i + 1}", Role.MANAGER, f"{FIRST[i]} {LAST[i]}", [o], "1357")
            for i, o in enumerate(outlets)
        ]
        cashiers = [
            self.user(f"cashier{i + 1}", Role.CASHIER, f"{FIRST[i + 5]} {LAST[i + 3]}", [o])
            for i, o in enumerate(outlets)
        ]

        units = {
            sym: Unit.objects.create(name=name, symbol=sym, allow_decimal=dec)
            for sym, name, dec in (("pcs", "Pieces", False), ("kg", "Kilogram", True), ("ltr", "Litre", True))
        }
        cats = {
            n: Category.objects.create(name=n, sort_order=i * 10)
            for i, n in enumerate(["Hot food", "Tea & coffee", "Drinks", "Snacks", "Bakery", "Stationery", "Kitchen"])
        }
        weights: dict[int, int] = {}
        products: list[Product] = []
        for name, cat, unit, price, cost, code, pop in PACKAGED:
            p = Product.objects.create(
                name=name,
                category=cats[cat],
                unit=units[unit],
                sale_price=Decimal(price),
                cost_price=Decimal(cost),
                product_type=ProductType.PACKAGED,
                reorder_level=Decimal("24"),
                sku=f"P{len(products) + 1:03d}",
            )
            ProductBarcode.objects.create(product=p, code=code)
            products.append(p)
            weights[p.pk] = pop
        prepared: list[Product] = []
        for name, cat, price, cost, pop in PREPARED:
            p = Product.objects.create(
                name=name,
                category=cats[cat],
                unit=units["pcs"],
                sale_price=Decimal(price),
                cost_price=Decimal(cost),
                product_type=ProductType.PREPARED,
                track_stock=False,
            )
            ProductBarcode.objects.create(product=p, code=f"CM{p.pk:06d}", is_generated=True)
            prepared.append(p)
            weights[p.pk] = pop
        ingredients: list[tuple[Product, Decimal]] = []
        for name, unit, cost, rate in INGREDIENTS:
            p = Product.objects.create(
                name=name,
                category=cats["Kitchen"],
                unit=units[unit],
                cost_price=Decimal(cost),
                product_type=ProductType.INGREDIENT,
                reorder_level=Decimal("5"),
            )
            ingredients.append((p, Decimal(str(rate)) / 110))
        for p in [*products, *prepared]:
            PriceHistory.objects.create(
                product=p, new_sale_price=p.sale_price, new_cost_price=p.cost_price, changed_by=owner, note="created"
            )
        sellable = [*products, *prepared]

        supplier_names = ["Shan Distributors", "Metro Wholesale", "Al-Fatah Cash & Carry", "Fresh Kitchen Supplies"]
        suppliers = [
            Supplier.objects.create(name=n, phone=f"0300-{random.randint(1000000, 9999999)}") for n in supplier_names
        ]
        customers = [
            Customer.objects.create(
                name=f"{random.choice(FIRST)} {random.choice(LAST)}",
                kind="staff" if i % 5 == 0 else "student",
                code=f"{'EMP' if i % 5 == 0 else 'BS'}-{2400 + i}",
                phone=f"0333-{random.randint(1000000, 9999999)}",
                credit_limit=Decimal(random.choice([2000, 3000, 5000])),
            )
            for i in range(40)
        ]
        exp_cats = {
            n: ExpenseCategory.objects.create(name=n)
            for n in ("Gas", "Electricity", "Wages", "Cleaning", "Repairs", "Transport")
        }

        stock = Stock()
        sales: list[Sale] = []
        items: list[SaleItem] = []
        payments: list[Payment] = []
        refunds: list[Refund] = []
        refund_items: list[RefundItem] = []
        credit: list[CreditEntry] = []
        cust_balance: dict[int, Decimal] = defaultdict(lambda: Decimal("0"))
        purchases: list[Purchase] = []
        purchase_items: list[tuple[Purchase, PurchaseItem]] = []
        sup_payments: list[SupplierPayment] = []
        expenses: list[Expense] = []
        shifts: list[Shift] = []
        cash_moves: list[CashMovement] = []
        seq: defaultdict[int, int] = defaultdict(int)
        prices = {p.pk: p.sale_price for p in sellable}
        today = dt.datetime.now(TZ).date()
        start = today - dt.timedelta(days=days)
        now = dt.datetime.now(TZ)
        price_change_day = start + dt.timedelta(days=days // 2)

        def at(day: dt.date, hour: float) -> dt.datetime:
            return dt.datetime.combine(day, dt.time(int(hour), int((hour % 1) * 60), random.randint(0, 59)), TZ)

        def purchase(
            outlet: Outlet, supplier: Supplier, day: dt.date, lines: list[tuple[Product, Decimal, Decimal]], user: User
        ) -> None:
            when = at(day, 7.5)
            total = sum((money(q * c) for _, q, c in lines), Decimal("0"))
            pu = Purchase(
                outlet=outlet,
                supplier=supplier,
                invoice_number=f"INV-{len(purchases) + 1001}",
                purchase_date=day,
                total=total,
                created_by=user,
                created_at=when,
            )
            purchases.append(pu)
            for prod, q, c in lines:
                purchase_items.append(
                    (
                        pu,
                        PurchaseItem(
                            product=prod,
                            quantity=q,
                            unit_cost=c,
                            line_total=money(q * c),
                            expiry_date=day + dt.timedelta(days=random.choice([30, 60, 90])),
                        ),
                    )
                )
                stock.move(
                    outlet.pk,
                    prod.pk,
                    MovementKind.PURCHASE,
                    q,
                    c,
                    when,
                    user,
                    ("purchase", ""),
                    f"{supplier.name} {pu.invoice_number}",
                )
            if random.random() < 0.7:
                sup_payments.append(
                    SupplierPayment(
                        supplier=supplier,
                        outlet=outlet,
                        payment_date=day,
                        amount=total,
                        method="cash",
                        notes="Paid on delivery",
                        created_by=user,
                        created_at=when,
                    )
                )

        for d in range(days + 1):
            day = start + dt.timedelta(days=d)
            if day == price_change_day:
                for p in random.sample(products, 3):
                    old = prices[p.pk]
                    prices[p.pk] = old + 10
                    PriceHistory.objects.create(
                        product=p,
                        old_sale_price=old,
                        new_sale_price=prices[p.pk],
                        changed_by=owner,
                        note="supplier price rise",
                    )
            weekend = day.weekday() >= 5
            for oi, (outlet, terminal) in enumerate(zip(outlets, terminals, strict=True)):
                mgr, cashier = managers[oi], cashiers[oi]
                # Weekly stock top-up (Mondays, and on day one).
                if d == 0 or day.weekday() == 0:
                    lines: list[tuple[Product, Decimal, Decimal]] = []
                    for p in products:
                        need = Decimal(weights[p.pk] * 9) - stock.qty[(outlet.pk, p.pk)]
                        if need > 0:
                            buy_cost = (p.cost_price * Decimal(random.uniform(0.97, 1.05))).quantize(Q2)
                            lines.append((p, need.to_integral_value(), buy_cost))
                    if lines:
                        purchase(outlet, suppliers[oi % 3], day, lines, mgr)
                    # Top ingredients up to about a week and a half of kitchen use.
                    ing = []
                    for p, ing_rate in ingredients:
                        target = (ing_rate * Decimal("110000")).quantize(Decimal("1"))
                        need = target - stock.qty[(outlet.pk, p.pk)]
                        if need > 0:
                            ing.append((p, need, (p.cost_price * Decimal(random.uniform(0.95, 1.08))).quantize(Q2)))
                    if ing:
                        purchase(outlet, suppliers[3], day, ing, mgr)
                if weekend and random.random() < 0.6:
                    continue
                day_end = min(at(day, 17.5), now) if day == today else at(day, 17.5)
                if day == today and now.hour < 8:
                    continue
                opened = at(day, 7.9)
                shift = Shift(
                    id=uuid.uuid4(),
                    terminal=terminal,
                    outlet=outlet,
                    user=cashier,
                    opening_cash=Decimal("2000"),
                    start_sequence=seq[terminal.pk] + 1,
                    status=Shift.Status.OPEN,
                )
                shift.opened_at = opened
                shifts.append(shift)
                cash_sales = Decimal("0")
                cash_refunds = Decimal("0")
                n_sales = random.randint(25, 45) if weekend else random.randint(90, 160)
                hours = sorted(
                    random.choices(
                        [8, 9, 10, 11, 12, 13, 14, 15, 16, 17], weights=[6, 10, 14, 12, 22, 20, 8, 5, 4, 2], k=n_sales
                    )
                )
                prepared_rupees = Decimal("0")
                for h in hours:
                    sold_at = at(day, h + random.random() * 0.98)
                    if sold_at > day_end:
                        continue
                    seq[terminal.pk] += 1
                    sale = Sale(
                        id=uuid.uuid4(),
                        outlet=outlet,
                        terminal=terminal,
                        shift=shift,
                        cashier=cashier,
                        sequence=seq[terminal.pk],
                        receipt_no=f"{terminal.code}-{seq[terminal.pk]:06d}",
                        sold_at=sold_at,
                        created_at=sold_at,
                        subtotal=Decimal("0"),
                        total=Decimal("0"),
                    )
                    chosen = random.choices(
                        sellable, weights=[weights[p.pk] for p in sellable], k=random.choice([1, 1, 2, 2, 3, 4])
                    )
                    basket: dict[int, tuple[Product, Decimal]] = {}
                    for p in chosen:
                        q = basket.get(p.pk, (p, Decimal("0")))[1] + 1
                        basket[p.pk] = (p, q)
                    subtotal = cost_total = Decimal("0")
                    sale_items = []
                    for n, (p, q) in enumerate(basket.values(), start=1):
                        unit_price = prices[p.pk]
                        line = money(q * unit_price)
                        if p.product_type == ProductType.PREPARED:
                            unit_cost = p.cost_price
                            prepared_rupees += line
                        else:
                            key = (outlet.pk, p.pk)
                            unit_cost = stock.avg[key] if stock.avg[key] > 0 else p.cost_price
                            stock.move(
                                outlet.pk,
                                p.pk,
                                MovementKind.SALE,
                                -q,
                                unit_cost,
                                sold_at,
                                cashier,
                                ("sale", str(sale.id)),
                                sale.receipt_no,
                            )
                        sale_items.append(
                            SaleItem(
                                sale=sale,
                                line_no=n,
                                product=p,
                                product_name=p.name,
                                quantity=q,
                                unit_price=unit_price,
                                expected_price=unit_price,
                                line_subtotal=line,
                                line_total=line,
                                unit_cost=unit_cost,
                                cost_total=money(q * unit_cost),
                            )
                        )
                        subtotal += line
                        cost_total += money(q * unit_cost)
                    discount = Decimal("0")
                    if random.random() < 0.04 and subtotal >= 200:
                        discount = money(subtotal * Decimal("0.05"))
                        shares = [money(i.line_total * discount / subtotal) for i in sale_items]
                        shares[0] += discount - sum(shares, Decimal("0"))
                        for i, share in zip(sale_items, shares, strict=True):
                            i.cart_discount_share = share
                            i.line_total -= share
                    total = subtotal - discount
                    sale.subtotal, sale.discount_total, sale.cart_discount, sale.total = (
                        subtotal,
                        discount,
                        discount,
                        total,
                    )
                    sale.cost_total = cost_total
                    r = random.random()
                    if r < 0.03 and total <= 500:
                        cust = random.choice(customers)
                        if cust_balance[cust.pk] + total <= cust.credit_limit:
                            sale.customer = cust
                            payments.append(Payment(sale=sale, method="credit", amount=total))
                            cust_balance[cust.pk] += total
                            credit.append(
                                CreditEntry(
                                    customer=cust,
                                    kind="sale",
                                    amount=total,
                                    balance_after=cust_balance[cust.pk],
                                    outlet=outlet,
                                    sale=sale,
                                    note=sale.receipt_no,
                                    created_by=cashier,
                                    created_at=sold_at,
                                )
                            )
                        else:
                            r = 0.5
                    if sale.customer_id is None:
                        if r < 0.14:
                            payments.append(
                                Payment(
                                    sale=sale,
                                    method="wallet",
                                    amount=total,
                                    reference=f"JC{random.randint(10**9, 10**10 - 1)}",
                                )
                            )
                        elif r < 0.19:
                            payments.append(Payment(sale=sale, method="card", amount=total))
                        else:
                            tendered = (
                                total
                                if random.random() < 0.4
                                else Decimal(next(n for n in (100, 500, 1000, 5000) if n >= total))
                                if total <= 5000
                                else total
                            )
                            sale.cash_tendered, sale.change_given = tendered, tendered - total
                            payments.append(Payment(sale=sale, method="cash", amount=total))
                            cash_sales += total
                    sales.append(sale)
                    items.extend(sale_items)
                    # The odd void (same shift) or refund later the same day.
                    if random.random() < 0.003 and sale.customer_id is None:
                        sale.status = Sale.Status.VOIDED
                        sale.void_reason = "Rang up the wrong item"
                        sale.voided_at = sold_at + dt.timedelta(minutes=2)
                        sale.voided_by = mgr
                        for i in sale_items:
                            if i.product.track_stock:
                                stock.move(
                                    outlet.pk,
                                    i.product_id,
                                    MovementKind.SALE_VOID,
                                    i.quantity,
                                    i.unit_cost,
                                    sale.voided_at,
                                    mgr,
                                    ("sale", str(sale.id)),
                                    "Void",
                                )
                        if payments[-1].method == "cash":
                            cash_sales -= total
                    elif random.random() < 0.006 and sale_items[0].product.track_stock and sale.customer_id is None:
                        i = sale_items[0]
                        when = sold_at + dt.timedelta(minutes=random.randint(5, 90))
                        if when <= day_end:
                            ref = Refund(
                                id=uuid.uuid4(),
                                sale=sale,
                                outlet=outlet,
                                shift=shift,
                                method="cash",
                                reason=random.choice(["Expired pack", "Damaged", "Changed mind"]),
                                total=money(i.line_total / i.quantity),
                                cost_total=money(i.unit_cost),
                                created_by=cashier,
                                approved_by=mgr,
                                created_at=when,
                            )
                            refunds.append(ref)
                            refund_items.append(
                                RefundItem(
                                    refund=ref,
                                    sale_item=i,
                                    quantity=Decimal("1"),
                                    amount=ref.total,
                                    unit_cost=i.unit_cost,
                                    cost_total=ref.cost_total,
                                    restock=True,
                                )
                            )
                            i.refunded_quantity = Decimal("1")
                            stock.move(
                                outlet.pk,
                                i.product_id,
                                MovementKind.REFUND,
                                Decimal("1"),
                                i.unit_cost,
                                when,
                                cashier,
                                ("refund", str(ref.id)),
                                ref.reason,
                            )
                            cash_refunds += ref.total
                # Kitchen use of ingredients, roughly in line with prepared food sold.
                for p, per_rupee in ingredients:
                    used = (prepared_rupees * per_rupee * Decimal(random.uniform(0.9, 1.15))).quantize(Decimal("0.001"))
                    used = min(used, max(stock.qty[(outlet.pk, p.pk)], Decimal("0")))
                    if used > 0:
                        stock.move(
                            outlet.pk,
                            p.pk,
                            MovementKind.USAGE,
                            -used,
                            None,
                            at(day, 17.6),
                            mgr,
                            ("manual", ""),
                            "Daily kitchen use",
                        )
                if random.random() < 0.25:
                    p = random.choice(products)
                    stock.move(
                        outlet.pk,
                        p.pk,
                        MovementKind.WASTE,
                        Decimal(random.randint(1, 3)) * -1,
                        None,
                        at(day, 17.7),
                        mgr,
                        ("manual", ""),
                        random.choice(["Expired", "Damaged in delivery", "Dropped"]),
                    )
                if random.random() < 0.3:
                    cash_moves.append(
                        CashMovement(
                            shift=shift,
                            kind="out",
                            amount=Decimal(random.choice([150, 200, 300])),
                            reason="Milk and supplies",
                            user=cashier,
                            created_at=at(day, 12),
                        )
                    )
                if day != today:
                    out = sum((m.amount for m in cash_moves if m.shift is shift), Decimal("0"))
                    expected = shift.opening_cash + cash_sales - cash_refunds - out
                    diff = Decimal(random.choice([0, 0, 0, 0, 0, 0, -10, -20, 10, -50]))
                    shift.status = Shift.Status.CLOSED
                    shift.closed_at = day_end + dt.timedelta(minutes=10)
                    shift.closed_by = cashier
                    shift.expected_cash, shift.counted_cash, shift.difference = expected, expected + diff, diff
                    shift.last_sequence = seq[terminal.pk]
                    shift.denominations = {"1000": int((expected + diff) // 1000)}
                # Expenses.
                if day.weekday() == 1:
                    expenses.append(
                        Expense(
                            outlet=outlet,
                            category=exp_cats["Gas"],
                            expense_date=day,
                            amount=Decimal(random.choice([3200, 3400, 3600])),
                            description="LPG cylinder refill",
                            payee="City Gas",
                            created_by=mgr,
                            created_at=at(day, 9),
                        )
                    )
                if day.day == 1 or d == 0:
                    expenses.append(
                        Expense(
                            outlet=outlet,
                            category=exp_cats["Wages"],
                            expense_date=day,
                            amount=Decimal("45000"),
                            description="Kitchen helper wages",
                            created_by=owner,
                            created_at=at(day, 10),
                        )
                    )
                    expenses.append(
                        Expense(
                            outlet=outlet,
                            category=exp_cats["Electricity"],
                            expense_date=day,
                            amount=Decimal(random.randint(9000, 14000)),
                            description="Electricity bill share",
                            payment_method="bank",
                            created_by=owner,
                            created_at=at(day, 10),
                        )
                    )
                if random.random() < 0.08:
                    expenses.append(
                        Expense(
                            outlet=outlet,
                            category=exp_cats["Cleaning"],
                            expense_date=day,
                            amount=Decimal(random.choice([450, 600, 800])),
                            description="Cleaning supplies",
                            created_by=mgr,
                            created_at=at(day, 11),
                        )
                    )
            # Customers pay something back now and then.
            if day.weekday() == 4:
                for c in customers:
                    if cust_balance[c.pk] > 500 and random.random() < 0.6:
                        amount = money(cust_balance[c.pk] * Decimal(random.choice(["0.5", "1"])))
                        cust_balance[c.pk] -= amount
                        credit.append(
                            CreditEntry(
                                customer=c,
                                kind="payment",
                                amount=-amount,
                                balance_after=cust_balance[c.pk],
                                outlet=outlets[0],
                                method="cash",
                                created_by=managers[0],
                                created_at=at(day, 15),
                            )
                        )

        Shift.objects.bulk_create(shifts)
        for sh in shifts:  # opened_at is auto_now_add on Shift
            Shift.objects.filter(pk=sh.pk).update(opened_at=sh.opened_at)
        Sale.objects.bulk_create(sales, batch_size=2000)
        SaleItem.objects.bulk_create(items, batch_size=5000)
        Payment.objects.bulk_create(payments, batch_size=5000)
        Refund.objects.bulk_create(refunds)
        RefundItem.objects.bulk_create(refund_items)
        CashMovement.objects.bulk_create(cash_moves)
        Purchase.objects.bulk_create(purchases)
        for pu, pi in purchase_items:
            pi.purchase = pu
        PurchaseItem.objects.bulk_create([pi for _, pi in purchase_items], batch_size=5000)
        SupplierPayment.objects.bulk_create(sup_payments)
        StockMovement.objects.bulk_create(stock.movements, batch_size=5000)
        StockLevel.objects.bulk_create(
            [
                StockLevel(outlet_id=o, product_id=p, quantity=q, avg_cost=stock.avg[(o, p)], needs_count=q < 0)
                for (o, p), q in stock.qty.items()
            ]
        )
        Expense.objects.bulk_create(expenses)
        CreditEntry.objects.bulk_create(credit, batch_size=5000)
        for c in customers:
            Customer.objects.filter(pk=c.pk).update(balance=cust_balance[c.pk])
        for pid, pr in prices.items():
            Product.objects.filter(pk=pid).update(sale_price=pr)
