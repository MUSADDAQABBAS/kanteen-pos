from __future__ import annotations

from decimal import Decimal

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from catalogue.models import PriceHistory, Product, ProductBarcode
from core.models import AuditLog

pytestmark = pytest.mark.django_db


def product_body(unit, **kw):
    return {
        "name": "Lays Masala",
        "product_type": "packaged",
        "unit": unit.id,
        "sale_price": "70.00",
        "cost_price": "55.00",
        "barcodes": ["0089612345"],
        **kw,
    }


def test_create_product_with_barcodes_keeps_leading_zeros(api, manager, unit):
    res = api(manager).post("/api/products/", product_body(unit), format="json")
    assert res.status_code == 201, res.content
    assert res.json()["barcodes"] == ["0089612345"]
    assert ProductBarcode.objects.get().code == "0089612345"
    assert PriceHistory.objects.count() == 1


def test_cashier_can_view_but_not_edit_and_never_sees_cost(api, cashier, manager, unit, outlet):
    pid = api(manager).post("/api/products/", product_body(unit), format="json").json()["id"]
    client = api(cashier)
    for url in (f"/api/products/{pid}/", f"/api/products/?outlet={outlet.id}"):
        body = client.get(url).json()
        item = body["results"][0] if "results" in body else body
        assert "cost_price" not in item and "avg_cost" not in item
        assert "cost" not in str(item).lower()
    assert client.patch(f"/api/products/{pid}/", {"sale_price": "1"}, format="json").status_code == 403
    assert client.get(f"/api/products/{pid}/price_history/").json()[0].get("new_cost_price") is None
    res = client.get("/api/products/export/")
    assert "cost_price" not in res.content.decode()


def test_barcode_must_be_unique(api, manager, unit):
    api(manager).post("/api/products/", product_body(unit), format="json")
    res = api(manager).post("/api/products/", product_body(unit, name="Other"), format="json")
    assert res.status_code == 400
    assert "already belongs" in res.json()["detail"]


def test_price_change_is_audited_and_history_kept(api, owner, unit):
    client = api(owner)
    pid = client.post("/api/products/", product_body(unit), format="json").json()["id"]
    client.patch(f"/api/products/{pid}/", {"sale_price": "75.00"}, format="json")
    hist = PriceHistory.objects.filter(product_id=pid).order_by("id")
    assert [h.new_sale_price for h in hist] == [Decimal("70.00"), Decimal("75.00")]
    log = AuditLog.objects.get(action="price_changed")
    assert log.old_values == {"sale_price": "70.00"} and log.new_values == {"sale_price": "75.00"}


def test_outlet_price_override(api, owner, unit, outlet):
    client = api(owner)
    pid = client.post(
        "/api/products/", product_body(unit, outlet_prices=[{"outlet": outlet.id, "sale_price": "65"}]), format="json"
    ).json()["id"]
    from catalogue.services import effective_price

    p = Product.objects.get(pk=pid)
    assert effective_price(p, outlet.id) == Decimal("65.00")
    assert PriceHistory.objects.filter(product=p, outlet=outlet).exists()


def test_lookup_by_barcode_and_search(api, cashier, make_product):
    make_product("Nestle Water", barcode="000123")
    assert api(cashier).get("/api/products/lookup/?code=000123").json()["name"] == "Nestle Water"
    assert api(cashier).get("/api/products/lookup/?code=123").status_code == 404
    assert api(cashier).get("/api/products/?q=000123").json()["count"] == 1
    assert api(cashier).get("/api/products/?q=nestle").json()["count"] == 1


def test_bulk_price_update(api, manager, make_product):
    a, b = make_product("A", "100"), make_product("B", "47")
    res = api(manager).post(
        "/api/products/bulk_price/",
        {"product_ids": [a.id, b.id], "mode": "percent", "value": "10", "round_to": "5"},
        format="json",
    )
    assert res.json() == {"changed": 2}
    a.refresh_from_db()
    b.refresh_from_db()
    assert (a.sale_price, b.sale_price) == (Decimal("110.00"), Decimal("50.00"))


def test_generate_barcode(api, manager, make_product):
    p = make_product("Samosa", ptype="prepared", track_stock=False)
    res = api(manager).post(f"/api/products/{p.id}/generate_barcode/")
    assert res.json()["code"] == f"CM{p.id:06d}"


def test_ingredient_has_no_price_and_tracks_stock(api, manager, unit):
    res = api(manager).post(
        "/api/products/", product_body(unit, product_type="ingredient", sale_price="0", barcodes=[]), format="json"
    )
    assert res.status_code == 201, res.content
    assert res.json()["track_stock"] is True


def test_image_upload_checks_real_type(api, manager, make_product):
    p = make_product()
    fake = SimpleUploadedFile("x.png", b"not an image", content_type="image/png")
    res = api(manager).post(f"/api/products/{p.id}/image/", {"image": fake}, format="multipart")
    assert res.status_code == 400
    import io

    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (4, 4), "green").save(buf, "PNG")
    good = SimpleUploadedFile("x.png", buf.getvalue(), content_type="image/png")
    res = api(manager).post(f"/api/products/{p.id}/image/", {"image": good}, format="multipart")
    assert res.status_code == 200 and res.json()["image"].endswith(".png")


CSV_OK = (
    "sku,name,type,category,unit,sale_price,cost_price,barcodes,reorder_level,track_stock,active\n"
    "W-1,Water 500ml,packaged,Drinks,pcs,60,40,000111|000112,24,yes,yes\n"
    ",Samosa,prepared,Snacks,pcs,50,18,,0,no,yes\n"
)


def upload(content: str) -> SimpleUploadedFile:
    return SimpleUploadedFile("p.csv", content.encode(), content_type="text/csv")


def test_csv_import_preview_and_commit(api, manager, unit, category):
    client = api(manager)
    prev = client.post("/api/products/import_preview/", {"file": upload(CSV_OK)}, format="multipart").json()
    assert prev["summary"] == {"create": 2, "update": 0, "error": 0}
    res = client.post("/api/products/import_commit/", {"file": upload(CSV_OK)}, format="multipart")
    assert res.status_code == 201 and res.json() == {"created": 2, "updated": 0}
    water = Product.objects.get(sku="W-1")
    assert sorted(water.barcodes.values_list("code", flat=True)) == ["000111", "000112"]
    assert Product.objects.get(name="Samosa").category.name == "Snacks"
    again = client.post("/api/products/import_preview/", {"file": upload(CSV_OK)}, format="multipart").json()
    assert again["summary"]["update"] == 1  # matched by SKU (Samosa has no SKU/barcode → create)


def test_csv_import_reports_row_errors_and_refuses_commit(api, manager, unit):
    bad = CSV_OK + "X-2,,packaged,,boxes,abc,,,,maybe,\n"
    prev = api(manager).post("/api/products/import_preview/", {"file": upload(bad)}, format="multipart").json()
    row = next(r for r in prev["rows"] if r["line"] == 4)
    assert row["action"] == "error"
    assert any("Name is required" in e for e in row["errors"])
    assert any("not a number" in e for e in row["errors"])
    assert any("Unit 'boxes'" in e for e in row["errors"])
    res = api(manager).post("/api/products/import_commit/", {"file": upload(bad)}, format="multipart")
    assert res.status_code == 400 and Product.objects.count() == 0


def test_csv_export_escapes_formulas(api, owner, make_product):
    make_product('=HYPERLINK("x")')
    body = api(owner).get("/api/products/export/").content.decode()
    assert "'=HYPERLINK" in body
