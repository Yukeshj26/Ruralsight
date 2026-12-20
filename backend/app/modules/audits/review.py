"""Finding workflow transitions and validation rules (pure)."""

from __future__ import annotations

ALLOWED_TRANSITIONS: dict[str, set[str]] = {
    "reported": {"confirmed", "rejected"},
    "confirmed": {"proposed", "reopened", "rejected"},
    "proposed": {"approved", "confirmed", "rejected", "reopened"},
    "approved": {"completed", "reopened", "rejected"},
    "completed": {"checked", "reopened"},
    "checked": {"reopened"},
    "reopened": {"confirmed", "proposed", "rejected"},
    "rejected": {"reopened"},
}

CHECKLIST_FIELDS = (
    "visibility",
    "signs",
    "lane_markings",
    "edge_markings",
    "walking_space",
    "crossing_access",
    "drainage_shoulder",
    "vegetation",
    "sight_obstructions",
    "lighting",
    "temporary_parking",
)

ALLOWED_CHECKLIST_VALUES = {
    "yes",
    "no",
    "unknown",
    "not_applicable",
    "present",
    "defective",
    "absent",
    "not_assessed",
}


def validate_transition(current: str, target: str, reviewer_role: str, reason: str) -> None:
    if target not in ALLOWED_TRANSITIONS.get(current, set()):
        allowed = sorted(ALLOWED_TRANSITIONS.get(current, set()))
        raise ValueError(f"Cannot move finding from '{current}' to '{target}'. Allowed: {allowed}.")
    if not reviewer_role.strip():
        raise ValueError("A named local reviewer role is required for state changes.")
    if target == "rejected" and not reason.strip():
        raise ValueError("Rejection reason is required when rejecting a finding.")
    if target == "reopened" and not reason.strip():
        raise ValueError("A reason is required when reopening a finding.")


def resolve_night_visibility(conditions: str, requested_night: str | None) -> str:
    """A daylight inspection cannot establish night visibility."""
    cond = (conditions or "").strip().lower()
    if cond in {"day", "daylight", "morning", "afternoon", "rain_day"}:
        return "unknown"
    if requested_night in {"adequate", "poor", "absent", "unknown", "not_assessed"}:
        return requested_night
    return "unknown"
