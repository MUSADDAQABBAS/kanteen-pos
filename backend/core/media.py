"""Serve uploaded files only to signed-in users. Receipts need manager rights."""

from __future__ import annotations

import mimetypes
from pathlib import Path

from django.conf import settings
from django.http import FileResponse, Http404, HttpRequest, HttpResponseBase

from .access import is_manager_or_owner

PUBLIC_PREFIXES = ("branding/", "products/")


def protected_media(request: HttpRequest, path: str) -> HttpResponseBase:
    user = request.user
    if not user.is_authenticated:
        raise Http404
    if not path.startswith(PUBLIC_PREFIXES) and not is_manager_or_owner(user):  # type: ignore[arg-type]
        raise Http404
    root = Path(settings.MEDIA_ROOT).resolve()
    target = (root / path).resolve()
    if root not in target.parents or not target.is_file():
        raise Http404
    content_type = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
    response = FileResponse(target.open("rb"), content_type=content_type)
    response["X-Content-Type-Options"] = "nosniff"
    response["Cache-Control"] = "private, max-age=3600"
    return response
