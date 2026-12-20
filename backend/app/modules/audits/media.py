"""Safe local media storage outside frontend dir: MIME verification, EXIF stripping, redacted previews."""

from __future__ import annotations

import io
import uuid
from pathlib import Path

from PIL import Image, ImageFilter, UnidentifiedImageError

ALLOWED_IMAGE_FORMATS = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}


def validate_and_store_image(
    data: bytes, *, media_dir: Path, project_id: str, max_bytes: int
) -> tuple[str, str, str, int]:
    """Decode bytes with Pillow to verify real MIME, strip EXIF, and store a blurred preview.

    Returns (raw_filename, preview_filename, mime_type, byte_size).
    No user-supplied filename or path is ever used on disk.
    """
    if len(data) == 0:
        raise ValueError("Uploaded image file is empty.")
    if len(data) > max_bytes:
        raise ValueError(f"Image exceeds local limit of {max_bytes // (1024 * 1024)} MB.")

    try:
        with Image.open(io.BytesIO(data)) as img:
            fmt = (img.format or "").upper()
            if fmt not in ALLOWED_IMAGE_FORMATS:
                raise ValueError(f"Unsupported image format '{fmt}'. Use JPEG, PNG, or WebP.")
            mime = ALLOWED_IMAGE_FORMATS[fmt]
            img.verify()
        # Re-open after verify() to strip all EXIF/metadata and create redacted preview.
        with Image.open(io.BytesIO(data)) as img:
            rgb = img.convert("RGB")
            base_id = uuid.uuid4().hex
            proj_dir = (media_dir / project_id).resolve()
            if media_dir.resolve() not in proj_dir.parents and proj_dir != media_dir.resolve():
                raise ValueError("Invalid media project directory.")
            proj_dir.mkdir(parents=True, exist_ok=True)

            raw_name = f"{base_id}.raw.jpg"
            preview_name = f"{base_id}.redacted.jpg"

            # Save EXIF-stripped private copy (never served directly in reports).
            rgb.save(proj_dir / raw_name, format="JPEG", quality=88, optimize=True)

            # Save redacted low-detail blurred preview (no faces/plates readable, no EXIF).
            preview = rgb.copy()
            preview.thumbnail((640, 640))
            preview = preview.filter(ImageFilter.GaussianBlur(radius=6))
            preview.save(proj_dir / preview_name, format="JPEG", quality=70, optimize=True)
            return raw_name, preview_name, mime, len(data)
    except UnidentifiedImageError as exc:
        raise ValueError("File could not be decoded as a valid image.") from exc
