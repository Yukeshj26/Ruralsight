"""Shared API result envelope, idempotency fingerprinting, and CSV/export safety."""

from __future__ import annotations

import hashlib
import json
import math
from typing import Any, Generic, TypeVar

from pydantic import BaseModel, Field

T = TypeVar("T")


class ResultEnvelope(BaseModel, Generic[T]):
    """Standard envelope returned by analysis and query endpoints."""

    data: T
    units: dict[str, str] = Field(default_factory=dict)
    sample_count: int | None = None
    source_status: str = "ok"
    evidence_ids: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    revision: int = 1


def sanitize_json_numbers(obj: Any) -> Any:
    """Recursively reject NaN and Infinity inside arbitrary JSON-like payloads."""
    if isinstance(obj, float):
        if not math.isfinite(obj):
            raise ValueError("Non-finite float values (NaN/Infinity) are not allowed.")
        return obj
    if isinstance(obj, dict):
        return {k: sanitize_json_numbers(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [sanitize_json_numbers(v) for v in obj]
    return obj


def canonical_fingerprint(method: str, path: str, payload: Any) -> str:
    """Deterministic SHA-256 fingerprint of an HTTP write request."""
    clean = sanitize_json_numbers(payload)
    blob = json.dumps(
        {"method": method.upper(), "path": path, "payload": clean},
        sort_keys=True,
        separators=(",", ":"),
        default=str,
        allow_nan=False,
    ).encode("utf-8")
    return hashlib.sha256(blob).hexdigest()


_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def csv_safe_cell(value: Any) -> Any:
    """Neutralize spreadsheet formula injection for string cells.

    Numeric types (int/float/None/bool) pass through untouched so spreadsheets
    preserve real numbers; text starting with =, +, -, @, tab or CR is prefixed
    with a leading apostrophe.
    """
    if value is None or isinstance(value, (int, float, bool)):
        return value
    s = str(value)
    if s and s[0] in _FORMULA_PREFIXES:
        return "'" + s
    return s
