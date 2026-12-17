from __future__ import annotations

import dataclasses
import datetime as dt
from decimal import Decimal
from typing import Any

from django.http import HttpResponse
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from core.access import IsManagerOrOwner, can_see_cost, user_of
from core.models import BusinessSettings

from . import export, services


def _json(value: Any, kind: str = "") -> Any:
    if isinstance(value, Decimal):
        if kind in ("money", ""):
            return f"{value:.2f}"
        return format(value.normalize(), "f") if kind in ("qty", "pct") else str(value)
    if isinstance(value, dt.datetime | dt.date):
        return value.isoformat()
    return value


class ReportListView(APIView):
    permission_classes = [IsManagerOrOwner]

    def get(self, request: Request) -> Response:
        cost = can_see_cost(user_of(request))
        return Response(
            [
                {"key": r.key, "title": r.title, "group": r.group, "dated": r.dated}
                for r in services.REPORTS.values()
                if cost or not r.needs_cost
            ]
        )


class ReportView(APIView):
    permission_classes = [IsManagerOrOwner]

    def get(self, request: Request, key: str) -> Response | HttpResponse:
        user = user_of(request)
        f = services.build_filters(user, request.query_params)
        table = services.run(key, user, f)
        fmt = request.query_params.get("export")
        if fmt == "csv":
            return export.to_csv(key, table, f)
        if fmt == "xlsx":
            return export.to_xlsx(key, table, f, BusinessSettings.load().business_name)
        kinds = {c.key: c.kind for c in table.columns}
        return Response(
            {
                "key": key,
                "title": table.title,
                "date_from": f.date_from,
                "date_to": f.date_to,
                "columns": [dataclasses.asdict(c) for c in table.columns],
                "rows": [
                    {k: _json(v, kinds.get(k, "text")) for k, v in r.items() if not k.startswith("_")}
                    for r in table.rows
                ],
                "totals": {k: _json(v, kinds.get(k, "")) for k, v in table.totals.items()},
                "notes": table.notes,
                "extra": table.extra,
            }
        )


class DashboardView(APIView):
    permission_classes = [IsManagerOrOwner]

    def get(self, request: Request) -> Response:
        from .dashboard import dashboard

        user = user_of(request)
        params = dict(request.query_params.items())
        params.pop("date_to", None)
        f = services.build_filters(user, params)
        return Response(dashboard(user, f))
