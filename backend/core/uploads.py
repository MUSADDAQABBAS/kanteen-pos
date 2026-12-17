"""Upload validation: check real file type (not just the name) and size."""

from __future__ import annotations

from django.core.files.uploadedfile import UploadedFile
from PIL import Image, UnidentifiedImageError

from .exceptions import BusinessError

IMAGE_FORMATS = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp"}
MAX_IMAGE_BYTES = 3 * 1024 * 1024
MAX_PDF_BYTES = 5 * 1024 * 1024


def validate_image(upload: UploadedFile, *, max_bytes: int = MAX_IMAGE_BYTES) -> str:
    """Return the safe extension for an uploaded image or raise BusinessError."""
    if upload.size is None or upload.size > max_bytes:
        raise BusinessError(f"The image is too large. The limit is {max_bytes // (1024 * 1024)} MB.")
    try:
        upload.seek(0)
        with Image.open(upload) as img:
            fmt = img.format or ""
            img.verify()
    except (UnidentifiedImageError, OSError, SyntaxError) as exc:
        raise BusinessError("That file is not a picture. Use a JPG, PNG or WEBP image.") from exc
    finally:
        upload.seek(0)
    if fmt not in IMAGE_FORMATS:
        raise BusinessError("Use a JPG, PNG or WEBP image.")
    return IMAGE_FORMATS[fmt]


def validate_receipt(upload: UploadedFile) -> str:
    """Receipts may be a photo or a PDF."""
    upload.seek(0)
    head = upload.read(5)
    upload.seek(0)
    if head == b"%PDF-":
        if upload.size is None or upload.size > MAX_PDF_BYTES:
            raise BusinessError("The PDF is too large. The limit is 5 MB.")
        return "pdf"
    return validate_image(upload)
