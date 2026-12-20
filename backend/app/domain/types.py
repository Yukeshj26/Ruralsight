"""Shared domain value types, provenance enums, and numeric guards."""

from __future__ import annotations

import math
from datetime import datetime
from enum import StrEnum
from zoneinfo import ZoneInfo

PROJECT_NAME_MIN = 1
PROJECT_NAME_MAX = 100
DEMO_WORKSPACE_NAME = "Rural India Demo"
SEED_VERSION = "rs2-demo-1"
APP_REVISION = "2.0.0"
IST = ZoneInfo("Asia/Kolkata")


class ProjectMode(StrEnum):
    """DEMO workspaces are for training; FIELD workspaces hold real survey data.

    A project's mode is fixed at creation and can never change.
    """

    DEMO = "DEMO"
    FIELD = "FIELD"


class EvidenceOrigin(StrEnum):
    MEASURED = "measured"
    SIMULATED = "simulated"
    ASSUMED = "assumed"
    CITED = "cited"


class EvidenceMethod(StrEnum):
    MANUAL = "manual"
    VIDEO = "video"
    GPS = "gps"
    GEOMETRY = "geometry"
    BUDGET = "budget"
    COMPARISON = "comparison"


class SourceStatus(StrEnum):
    OK = "ok"
    SIMULATED = "simulated"
    UNKNOWN = "unknown"
    INSUFFICIENT = "insufficient"
    UNSUPPORTED = "unsupported"
    FAILED = "failed"
    UNTESTED = "untested"
    PARTIAL = "partial"


class JobStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    CANCELLED = "cancelled"
    COMPLETED = "completed"
    FAILED = "failed"
    INTERRUPTED = "interrupted"


def normalise_project_name(value: str) -> str:
    """Trim surrounding whitespace and enforce the 1-100 character rule."""
    name = value.strip()
    if not PROJECT_NAME_MIN <= len(name) <= PROJECT_NAME_MAX:
        raise ValueError(
            f"Name must be {PROJECT_NAME_MIN}-{PROJECT_NAME_MAX} characters after trimming."
        )
    if any(ord(ch) < 32 for ch in name):
        raise ValueError("Name must not contain control characters.")
    return name


def require_finite(value: float, field: str = "value") -> float:
    """Reject NaN, +Inf and -Inf for numeric inputs."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{field} must be a finite number.")
    if not math.isfinite(value):
        raise ValueError(f"{field} must be a finite number (NaN/Infinity rejected).")
    return float(value)


def to_ist_iso(dt: datetime) -> str:
    """Format a timezone-aware datetime in Asia/Kolkata (IST)."""
    if dt.tzinfo is None:
        raise ValueError("Datetime must be timezone-aware.")
    return dt.astimezone(IST).isoformat()


def format_inr(amount: int) -> str:
    """Indian digit grouping for whole-rupee integers, e.g. 100000 -> ₹1,00,000."""
    negative = amount < 0
    s = str(abs(int(amount)))
    if len(s) <= 3:
        grouped = s
    else:
        head, tail = s[:-3], s[-3:]
        parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:])
            head = head[:-2]
        if head:
            parts.insert(0, head)
        grouped = ",".join(parts) + "," + tail
    return f"-₹{grouped}" if negative else f"₹{grouped}"
