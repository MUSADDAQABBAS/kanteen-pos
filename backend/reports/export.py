"""Render a report Table as CSV or Excel."""

from __future__ import annotations

import csv
import datetime as dt
import io
from decimal import Decimal
from typing import Any

from django.http import HttpResponse
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from .services import TZ, Filters, Table

FORMATS = {"money": "#,##0.00", "qty": "#,##0.###", "int": "#,##0", "pct": '0.0"%"'}


def _cell(value: Any, kind: str) -> Any:
    if value is None:
        return ""
    if isinstance(value, dt.datetime):
        return value.astimezone(TZ).replace(tzinfo=None)
    if kind == "date" and isinstance(value, str) and value:
        return dt.date.fromisoformat(value)
    if isinstance(value, str) and value[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + value  # no spreadsheet formulas from user text
    return value


def _filename(key: str, f: Filters, ext: str) -> str:
    return f"{key}-{f.date_from.isoformat()}-to-{f.date_to.isoformat()}.{ext}"


def to_csv(key: str, table: Table, f: Filters) -> HttpResponse:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow([table.title, f"{f.date_from:%d %b %Y} – {f.date_to:%d %b %Y}"])
    w.writerow([c.label for c in table.columns])
    for row in table.rows:
        out = []
        for c in table.columns:
            v = _cell(row.get(c.key), c.kind)
            out.append(v.strftime("%Y-%m-%d %H:%M") if isinstance(v, dt.datetime) else v)
        w.writerow(out)
    if table.totals:
        w.writerow([("Total" if i == 0 else table.totals.get(c.key, "")) for i, c in enumerate(table.columns)])
    resp = HttpResponse("﻿" + buf.getvalue(), content_type="text/csv; charset=utf-8")
    resp["Content-Disposition"] = f'attachment; filename="{_filename(key, f, "csv")}"'
    return resp


def to_xlsx(key: str, table: Table, f: Filters, business: str) -> HttpResponse:
    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = table.title[:31]
    ws.append([business])
    ws.append([table.title, f"{f.date_from:%d %b %Y} – {f.date_to:%d %b %Y}"])
    ws["A1"].font = Font(bold=True, size=13)
    ws["A2"].font = Font(bold=True)
    ws.append([])
    ws.append([c.label for c in table.columns])
    header_row = ws.max_row
    for i in range(1, len(table.columns) + 1):
        cell = ws.cell(row=header_row, column=i)
        cell.font = Font(bold=True)
        cell.fill = PatternFill("solid", fgColor="E4F1EA")
    for row in table.rows:
        ws.append([_cell(row.get(c.key), c.kind) for c in table.columns])
        r = ws.max_row
        for i, c in enumerate(table.columns, start=1):
            cell = ws.cell(row=r, column=i)
            if c.kind in FORMATS:
                cell.number_format = FORMATS[c.kind]
                cell.alignment = Alignment(horizontal="right")
                if isinstance(cell.value, Decimal):
                    cell.value = float(cell.value) if c.kind == "pct" else cell.value
            elif c.kind == "datetime":
                cell.number_format = "dd mmm yyyy hh:mm"
            elif c.kind == "date":
                cell.number_format = "dd mmm yyyy"
    if table.totals:
        ws.append([("Total" if i == 0 else table.totals.get(c.key)) for i, c in enumerate(table.columns)])
        r = ws.max_row
        for i, c in enumerate(table.columns, start=1):
            cell = ws.cell(row=r, column=i)
            cell.font = Font(bold=True)
            if c.kind in FORMATS:
                cell.number_format = FORMATS[c.kind]
    for note in table.notes:
        ws.append([])
        ws.append([note])
    for i, c in enumerate(table.columns, start=1):
        ws.column_dimensions[get_column_letter(i)].width = max(12, min(45, len(c.label) + 4))
    ws.freeze_panes = f"A{header_row + 1}"
    buf = io.BytesIO()
    wb.save(buf)
    resp = HttpResponse(
        buf.getvalue(), content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    resp["Content-Disposition"] = f'attachment; filename="{_filename(key, f, "xlsx")}"'
    return resp
