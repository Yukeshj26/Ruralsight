"""Pure speed timing arithmetic with conservative sensitivity bounds (no cv2 required)."""

from __future__ import annotations

import math
from typing import Any


def nearest_rank_percentile(values: list[float], pct: float) -> float | None:
    """Nearest-rank percentile (e.g. p85 = ceil(0.85 * n) - 1 index in sorted list)."""
    if not values:
        return None
    s = sorted(values)
    idx = max(0, min(len(s) - 1, math.ceil((pct / 100.0) * len(s)) - 1))
    return s[idx]


def evaluate_timing_events(
    *,
    d_m: float,
    distance_error_m: float | None,
    combined_time_error_s: float | None,
    events: list[dict[str, Any]],
    target_kmh: float | None = None,
    require_uncertainty: bool = False,
) -> dict[str, Any]:
    """Compute central speed v = 3.6 * d / t and sensitivity bounds for crossing events.

    Rejects missing exit, non-positive/reversed elapsed time, duplicate track IDs,
    non-finite values, or uncertainty exceeding measurement bounds (e >= d or u >= t).
    Unrounded values are compared to target_kmh.
    """
    if not math.isfinite(d_m) or d_m <= 0:
        raise ValueError("Distance d_m must be a positive finite number.")

    if require_uncertainty and (distance_error_m is None or combined_time_error_s is None):
        raise ValueError(
            "In FIELD mode, distance_error_m and combined_time_error_s must be explicitly supplied "
            "(missing uncertainty cannot be treated as zero)."
        )

    e = 0.0 if distance_error_m is None else float(distance_error_m)
    u = 0.0 if combined_time_error_s is None else float(combined_time_error_s)
    if not math.isfinite(e) or e < 0 or e >= d_m:
        raise ValueError(f"distance_error_m ({e}) must satisfy 0 <= e < d_m ({d_m}).")
    if not math.isfinite(u) or u < 0:
        raise ValueError(f"combined_time_error_s ({u}) must satisfy u >= 0.")

    if target_kmh is not None and (not math.isfinite(target_kmh) or target_kmh <= 0):
        raise ValueError("target_kmh must be a positive finite number when supplied.")

    accepted: list[dict[str, Any]] = []
    rejected: list[dict[str, Any]] = []
    reject_reasons: dict[str, int] = {}
    seen_ids: set[str] = set()

    def _reject(ev_id: str, reason: str) -> None:
        rejected.append({"id": ev_id, "reason": reason})
        reject_reasons[reason] = reject_reasons.get(reason, 0) + 1

    for ev in events:
        ev_id = str(ev.get("id") or ev.get("track_id") or "")
        if not ev_id:
            _reject("unnamed", "missing_id")
            continue
        if ev_id in seen_ids:
            _reject(ev_id, "duplicate_track")
            continue
        seen_ids.add(ev_id)

        if ev.get("oscillation"):
            _reject(ev_id, "oscillation")
            continue
        if ev.get("scene_cut"):
            _reject(ev_id, "scene_cut")
            continue
        if ev.get("long_frame_gap"):
            _reject(ev_id, "long_frame_gap")
            continue
        if ev.get("occluded"):
            _reject(ev_id, "occlusion")
            continue
        if ev.get("reversed"):
            _reject(ev_id, "reversal")
            continue

        entry_ms = ev.get("entry_ms")
        exit_ms = ev.get("exit_ms")
        if entry_ms is None:
            _reject(ev_id, "missing_entry")
            continue
        if exit_ms is None:
            _reject(ev_id, "missing_exit")
            continue
        try:
            en = float(entry_ms)
            ex = float(exit_ms)
        except (TypeError, ValueError):
            _reject(ev_id, "invalid_timestamp")
            continue
        if not (math.isfinite(en) and math.isfinite(ex)):
            _reject(ev_id, "non_finite_timestamp")
            continue

        t_s = (ex - en) / 1000.0
        if t_s <= 0:
            _reject(ev_id, "non_positive_elapsed")
            continue
        if u >= t_s:
            _reject(ev_id, "time_uncertainty_exceeds_elapsed")
            continue

        v_central = 3.6 * d_m / t_s
        v_low = 3.6 * (d_m - e) / (t_s + u)
        v_high = 3.6 * (d_m + e) / (t_s - u)

        if target_kmh is None:
            classification = "descriptive_only"
        elif v_low > target_kmh:
            classification = "above"
        elif v_high <= target_kmh:
            classification = "at_or_below"
        else:
            classification = "uncertain"

        v_class = str(ev.get("vehicle_class") or "unknown").lower()
        if v_class not in {"motorcycle", "car", "bus", "truck", "auto", "bicycle"}:
            v_class = "unknown"

        accepted.append(
            {
                "id": ev_id,
                "entry_ms": en,
                "exit_ms": ex,
                "elapsed_s": t_s,
                "v_central_kmh": v_central,
                "v_low_kmh": v_low,
                "v_high_kmh": v_high,
                "classification": classification,
                "vehicle_class": v_class,
                "condition": str(ev.get("condition") or "unknown"),
                "direction": str(ev.get("direction") or "inbound"),
            }
        )

    valid_n = len(accepted)
    central_values = [a["v_central_kmh"] for a in accepted]
    definite_above = sum(1 for a in accepted if a["classification"] == "above")
    at_or_below = sum(1 for a in accepted if a["classification"] == "at_or_below")
    uncertain = sum(1 for a in accepted if a["classification"] == "uncertain")
    central_above = sum(1 for v in central_values if target_kmh is not None and v > target_kmh)

    median_kmh: float | None = None
    if central_values:
        sv = sorted(central_values)
        mid = len(sv) // 2
        median_kmh = sv[mid] if len(sv) % 2 == 1 else (sv[mid - 1] + sv[mid]) / 2.0

    p85_kmh = nearest_rank_percentile(central_values, 85.0)
    central_share = (central_above / valid_n) if (valid_n > 0 and target_kmh is not None) else None
    conservative_range = (
        [definite_above / valid_n, (definite_above + uncertain) / valid_n]
        if (valid_n > 0 and target_kmh is not None)
        else None
    )

    return {
        "mode_label": "timing calculation only",
        "distance_m": d_m,
        "distance_error_m": e if distance_error_m is not None else None,
        "combined_time_error_s": u if combined_time_error_s is not None else None,
        "target_kmh": target_kmh,
        "input_count": len(events),
        "valid_count": valid_n,
        "rejected_count": len(rejected),
        "reject_reasons": reject_reasons,
        "accepted": accepted,
        "rejected": rejected,
        "summary": {
            "median_kmh": median_kmh,
            "p85_nearest_rank_kmh": p85_kmh,
            "definite_above_count": definite_above,
            "at_or_below_count": at_or_below,
            "uncertain_count": uncertain,
            "central_above_count": central_above,
            "central_share_above_target": central_share,
            "conservative_share_range": conservative_range,
            "denominator": valid_n,
        },
        "limitations": (
            "Sensitivity bounds cover bounded distance/timing error only; they do not cover "
            "vehicle misidentification, camera shake, or unverified calibration. "
            "No individual enforcement output or plate OCR is produced."
        ),
    }


def interpolate_line_crossing_ms(
    p0: tuple[float, float], t0_ms: float,
    p1: tuple[float, float], t1_ms: float,
    line_a: tuple[float, float], line_b: tuple[float, float],
) -> float | None:
    """Linearly interpolate presentation timestamp where road-contact point crosses finite segment AB."""
    if t1_ms <= t0_ms:
        return None
    x1, y1 = p0
    x2, y2 = p1
    x3, y3 = line_a
    x4, y4 = line_b
    denom = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
    if abs(denom) < 1e-12:
        return None
    t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / denom
    u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / denom
    if 0.0 <= t <= 1.0 and 0.0 <= u <= 1.0:
        return t0_ms + t * (t1_ms - t0_ms)
    return None
