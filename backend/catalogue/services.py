from __future__ import annotations

import csv
import io
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

from django.db import transaction
from django.db.models import Q

from core import audit
from core.exceptions import BusinessError
from core.models import Outlet, User

from .models import Category, OutletPrice, PriceHistory, Product, ProductBarcode, ProductType, Unit, barcode_validator

PRODUCT_AUDIT_FIELDS = [
    "name",
    "sku",
    "product_type",
    "category_id",
    "unit_id",
    "sale_price",
    "cost_price",
    "track_stock",
    "reorder_level",
    "is_active",
]


def effective_price(product: Product, outlet_id: int) -> Decimal:
    for op in getattr(product, "_prefetched_objects_cache", {}).get("outlet_prices", []):
        if op.outlet_id == outlet_id:
            return op.sale_price
    op = OutletPrice.objects.filter(product=product, outlet_id=outlet_id).only("sale_price").first()
    return op.sale_price if op else product.sale_price


def _clean_barcodes(codes: list[str], product: Product | None) -> list[str]:
    cleaned: list[str] = []
    for raw in codes:
        code = raw.strip()
        if not code or code in cleaned:
            continue
        try:
            barcode_validator(code)
        except Exception as exc:
            raise BusinessError(f"Barcode {code!r} is not valid: use printable characters with no spaces.") from exc
        cleaned.append(code)
    clash = ProductBarcode.objects.filter(code__in=cleaned)
    if product is not None and product.pk:
        clash = clash.exclude(product=product)
    taken = clash.select_related("product").first()
    if taken:
        raise BusinessError(f"Barcode {taken.code} already belongs to {taken.product.name}.", code="barcode_taken")
    return cleaned


def _validate_type_rules(product: Product) -> None:
    if product.product_type in (ProductType.PACKAGED, ProductType.INGREDIENT):
        product.track_stock = True
    if product.product_type == ProductType.INGREDIENT and product.sale_price:
        product.sale_price = Decimal("0")


@transaction.atomic
def save_product(
    *,
    actor: User,
    data: dict[str, Any],
    instance: Product | None = None,
    barcodes: list[str] | None = None,
    outlet_prices: list[dict[str, Any]] | None = None,
    request: Any = None,
) -> Product:
    product = instance or Product()
    old = audit.snapshot(product, PRODUCT_AUDIT_FIELDS) if instance else {}
    old_sale, old_cost = (product.sale_price, product.cost_price) if instance else (None, None)
    for key, value in data.items():
        setattr(product, key, value)
    if product.sku == "":
        product.sku = None
    _validate_type_rules(product)
    product.save()

    if barcodes is not None:
        cleaned = _clean_barcodes(barcodes, product)
        existing = {b.code: b for b in product.barcodes.all()}
        for code, bc in existing.items():
            if code not in cleaned:
                bc.delete()
        for code in cleaned:
            if code not in existing:
                ProductBarcode.objects.create(product=product, code=code)

    if old_sale != product.sale_price or old_cost != product.cost_price:
        PriceHistory.objects.create(
            product=product,
            old_sale_price=old_sale,
            new_sale_price=product.sale_price,
            old_cost_price=old_cost,
            new_cost_price=product.cost_price,
            changed_by=actor,
            note="created" if instance is None else "",
        )

    if outlet_prices is not None:
        _save_outlet_prices(actor, product, outlet_prices, request)

    new = audit.snapshot(product, PRODUCT_AUDIT_FIELDS)
    if instance is None:
        audit.record("product_created", user=actor, entity=product, new=new, request=request)
    else:
        o, n = audit.changed(old, new)
        if n:
            action = "price_changed" if {"sale_price", "cost_price"} & n.keys() else "product_changed"
            audit.record(action, user=actor, entity=product, old=o, new=n, request=request)
    return product


def _save_outlet_prices(actor: User, product: Product, rows: list[dict[str, Any]], request: Any) -> None:
    existing = {op.outlet_id: op for op in product.outlet_prices.all()}
    wanted: dict[int, Decimal] = {}
    for row in rows:
        outlet = row["outlet"]
        outlet_id = outlet.pk if isinstance(outlet, Outlet) else int(outlet)
        wanted[outlet_id] = Decimal(row["sale_price"])
    for outlet_id, op in existing.items():
        if outlet_id not in wanted:
            PriceHistory.objects.create(
                product=product,
                outlet_id=outlet_id,
                old_sale_price=op.sale_price,
                new_sale_price=product.sale_price,
                changed_by=actor,
                note="override removed",
            )
            audit.record(
                "price_changed",
                user=actor,
                entity=product,
                outlet=outlet_id,
                old={"outlet_price": op.sale_price},
                new={"outlet_price": None},
                request=request,
            )
            op.delete()
    for outlet_id, price in wanted.items():
        current = existing.get(outlet_id)
        if current is None or current.sale_price != price:
            PriceHistory.objects.create(
                product=product,
                outlet_id=outlet_id,
                old_sale_price=current.sale_price if current else product.sale_price,
                new_sale_price=price,
                changed_by=actor,
                note="outlet price",
            )
            audit.record(
                "price_changed",
                user=actor,
                entity=product,
                outlet=outlet_id,
                old={"outlet_price": current.sale_price if current else None},
                new={"outlet_price": price},
                request=request,
            )
            OutletPrice.objects.update_or_create(product=product, outlet_id=outlet_id, defaults={"sale_price": price})


def generate_barcode(product: Product) -> ProductBarcode:
    """Internal Code 128 barcode for items that came without one (e.g. 'CM000123')."""
    code = f"CM{product.pk:06d}"
    n = 0
    while ProductBarcode.objects.filter(code=code).exclude(product=product).exists():
        n += 1
        code = f"CM{product.pk:06d}-{n}"
    bc, _ = ProductBarcode.objects.get_or_create(product=product, code=code, defaults={"is_generated": True})
    return bc


@transaction.atomic
def bulk_price_update(
    *, actor: User, product_ids: list[int], mode: str, value: Decimal, round_to: Decimal | None, request: Any = None
) -> int:
    """mode: 'set' (new price), 'percent' (+/- %), 'amount' (+/- Rs)."""
    products = list(
        Product.objects.select_for_update().filter(pk__in=product_ids).exclude(product_type=ProductType.INGREDIENT)
    )
    changed = 0
    for product in products:
        old = product.sale_price
        if mode == "set":
            new = value
        elif mode == "percent":
            new = old * (Decimal("100") + value) / Decimal("100")
        elif mode == "amount":
            new = old + value
        else:
            raise BusinessError("Unknown price update mode.")
        if round_to and round_to > 0:
            new = (new / round_to).quantize(Decimal("1"), rounding=ROUND_HALF_UP) * round_to
        new = new.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        if new < 0:
            raise BusinessError(f"{product.name} would get a negative price.")
        if new == old:
            continue
        product.sale_price = new
        product.save(update_fields=["sale_price", "updated_at"])
        PriceHistory.objects.create(
            product=product, old_sale_price=old, new_sale_price=new, changed_by=actor, note="bulk update"
        )
        audit.record(
            "price_changed",
            user=actor,
            entity=product,
            old={"sale_price": old},
            new={"sale_price": new, "via": "bulk update"},
            request=request,
        )
        changed += 1
    return changed


# --- CSV import / export -------------------------------------------------------------------

CSV_COLUMNS = [
    "sku",
    "name",
    "type",
    "category",
    "unit",
    "sale_price",
    "cost_price",
    "barcodes",
    "reorder_level",
    "track_stock",
    "active",
]
TRUE = {"1", "yes", "y", "true", "t"}
FALSE = {"0", "no", "n", "false", "f", ""}
MAX_IMPORT_ROWS = 5000


@dataclass
class ImportRow:
    line: int
    action: str = ""  # create | update | error
    name: str = ""
    errors: list[str] = field(default_factory=list)
    data: dict[str, Any] = field(default_factory=dict)
    barcodes: list[str] = field(default_factory=list)
    product_id: int | None = None


def _dec(value: str, label: str, errors: list[str], dp: int = 2) -> Decimal | None:
    value = (value or "").strip().replace(",", "")
    if value == "":
        return None
    try:
        d = Decimal(value)
    except InvalidOperation:
        errors.append(f"{label} '{value}' is not a number")
        return None
    if d < 0:
        errors.append(f"{label} cannot be negative")
        return None
    if d.as_tuple().exponent < -dp:  # type: ignore[operator]
        errors.append(f"{label} has more than {dp} decimals")
    return d


def parse_import(content: bytes) -> list[ImportRow]:
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise BusinessError("The file is not UTF-8 text. Save it from Excel as 'CSV UTF-8'.") from exc
    reader = csv.DictReader(io.StringIO(text))
    headers = [h.strip().lower() for h in (reader.fieldnames or [])]
    missing = {"name", "sale_price"} - set(headers)
    if missing:
        raise BusinessError(f"Missing column(s): {', '.join(sorted(missing))}. Download the template for the layout.")
    reader.fieldnames = headers
    categories = {c.name.lower(): c for c in Category.objects.all()}
    units = {u.symbol.lower(): u for u in Unit.objects.all()} | {u.name.lower(): u for u in Unit.objects.all()}
    default_unit = units.get("pcs") or Unit.objects.order_by("id").first()
    by_sku = {p.sku.lower(): p for p in Product.objects.exclude(sku__isnull=True) if p.sku}
    by_barcode = {b.code: b.product_id for b in ProductBarcode.objects.all()}
    seen_skus: set[str] = set()
    seen_barcodes: dict[str, int] = {}
    rows: list[ImportRow] = []
    for i, raw in enumerate(reader, start=2):
        if i - 1 > MAX_IMPORT_ROWS:
            raise BusinessError(f"Import at most {MAX_IMPORT_ROWS} rows at a time.")
        rec = {k: (v or "").strip() for k, v in raw.items() if k}
        if not any(rec.values()):
            continue
        row = ImportRow(line=i, name=rec.get("name", ""))
        errs = row.errors
        if not row.name:
            errs.append("Name is required")
        ptype = (rec.get("type") or "packaged").lower()
        if ptype not in ProductType.values:
            errs.append(f"Type must be one of {', '.join(ProductType.values)}")
        sale = _dec(rec.get("sale_price", ""), "Sale price", errs)
        cost = _dec(rec.get("cost_price", ""), "Cost price", errs, dp=4)
        reorder = _dec(rec.get("reorder_level", ""), "Reorder level", errs, dp=3)
        if sale is None and ptype != ProductType.INGREDIENT and not errs:
            errs.append("Sale price is required")
        cat_name = rec.get("category", "")
        category = categories.get(cat_name.lower()) if cat_name else None
        category_marker = cat_name if cat_name and category is None else None  # created on commit
        unit_name = rec.get("unit", "")
        unit = units.get(unit_name.lower()) if unit_name else default_unit
        if unit is None:
            errs.append(f"Unit '{unit_name}' does not exist" if unit_name else "No units are set up")
        track = rec.get("track_stock", "").lower()
        if track and track not in TRUE | FALSE:
            errs.append("track_stock must be yes or no")
        active = rec.get("active", "").lower()
        if active and active not in TRUE | FALSE:
            errs.append("active must be yes or no")
        sku = rec.get("sku", "") or None
        if sku:
            if sku.lower() in seen_skus:
                errs.append(f"SKU {sku} appears twice in the file")
            seen_skus.add(sku.lower())
        barcodes = [b.strip() for b in rec.get("barcodes", "").replace(";", "|").split("|") if b.strip()]
        for code in barcodes:
            try:
                barcode_validator(code)
            except Exception:  # noqa: BLE001
                errs.append(f"Barcode '{code}' is not valid")
        existing = by_sku.get(sku.lower()) if sku else None
        if existing is None:
            for code in barcodes:
                if code in by_barcode:
                    existing = Product.objects.get(pk=by_barcode[code])
                    break
        for code in barcodes:
            owner = by_barcode.get(code)
            if owner is not None and (existing is None or owner != existing.pk):
                errs.append(f"Barcode {code} already belongs to another product")
            if code in seen_barcodes and seen_barcodes[code] != i:
                errs.append(f"Barcode {code} appears twice in the file")
            seen_barcodes[code] = i
        row.product_id = existing.pk if existing else None
        row.action = "error" if errs else ("update" if existing else "create")
        row.barcodes = barcodes
        row.data = {
            "name": row.name,
            "sku": sku,
            "product_type": ptype,
            "category": category,
            "category_new": category_marker,
            "unit": unit,
            "sale_price": sale if sale is not None else Decimal("0"),
            "cost_price": cost if cost is not None else (existing.cost_price if existing else Decimal("0")),
            "reorder_level": reorder if reorder is not None else (existing.reorder_level if existing else Decimal("0")),
            "track_stock": (track in TRUE) if track else (existing.track_stock if existing else True),
            "is_active": (active in TRUE) if active else True,
        }
        rows.append(row)
    if not rows:
        raise BusinessError("The file has no product rows.")
    return rows


@transaction.atomic
def commit_import(*, actor: User, content: bytes, request: Any = None) -> dict[str, int]:
    rows = parse_import(content)
    bad = [r for r in rows if r.errors]
    if bad:
        raise BusinessError(f"{len(bad)} row(s) have errors. Fix them and preview again.", code="import_errors")
    created = updated = 0
    new_categories: dict[str, Category] = {}
    for row in rows:
        data = dict(row.data)
        new_cat = data.pop("category_new")
        if new_cat:
            key = new_cat.lower()
            if key not in new_categories:
                new_categories[key] = Category.objects.filter(name__iexact=new_cat).first() or Category.objects.create(
                    name=new_cat
                )
            data["category"] = new_categories[key]
        instance = Product.objects.select_for_update().get(pk=row.product_id) if row.product_id else None
        product = save_product(
            actor=actor,
            data=data,
            instance=instance,
            request=None,
            barcodes=(
                sorted({*instance.barcodes.values_list("code", flat=True), *row.barcodes}) if instance else row.barcodes
            ),
        )
        if instance:
            updated += 1
        else:
            created += 1
        del product
    audit.record(
        "products_imported",
        user=actor,
        entity_type="product",
        label=f"{created} new, {updated} updated",
        new={"created": created, "updated": updated},
        request=request,
    )
    return {"created": created, "updated": updated}


def export_csv(queryset: Any, *, include_cost: bool) -> str:
    out = io.StringIO()
    columns = [c for c in CSV_COLUMNS if include_cost or c != "cost_price"]
    writer = csv.writer(out)
    writer.writerow(columns)
    for p in queryset.select_related("category", "unit").prefetch_related("barcodes"):
        values = {
            "sku": p.sku or "",
            "name": p.name,
            "type": p.product_type,
            "category": p.category.name if p.category else "",
            "unit": p.unit.symbol,
            "sale_price": p.sale_price,
            "cost_price": p.cost_price,
            "barcodes": "|".join(b.code for b in p.barcodes.all()),
            "reorder_level": p.reorder_level,
            "track_stock": "yes" if p.track_stock else "no",
            "active": "yes" if p.is_active else "no",
        }
        writer.writerow([_safe_cell(values[c]) for c in columns])
    return out.getvalue()


def _safe_cell(value: Any) -> Any:
    """Stop spreadsheet formula injection when the CSV is opened in Excel."""
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + value
    return value


def search_products(qs: Any, term: str) -> Any:
    term = term.strip()
    if not term:
        return qs
    return qs.filter(Q(name__icontains=term) | Q(sku__iexact=term) | Q(barcodes__code=term)).distinct()
