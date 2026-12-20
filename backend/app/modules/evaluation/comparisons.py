"""Before/after adjusted comparison and block-bootstrap interval checks (pure)."""

from __future__ import annotations

import math
import random
from typing import Any


def compute_binary_adjusted_change(
    *,
    treated_before: tuple[int, int] | None,
    treated_after: tuple[int, int] | None,
    comparison_before: tuple[int, int] | None,
    comparison_after: tuple[int, int] | None,
    treated_site: str = "treated",
    comparison_site: str | None = "comparison",
    method_treated: str = "video",
    method_comparison: str = "video",
    direction_treated: str = "inbound",
    direction_comparison: str = "inbound",
    target_before: float | None = 40.0,
    target_after: float | None = 40.0,
    time_band_treated: str = "day",
    time_band_comparison: str = "day",
    class_scope_treated: str = "all",
    class_scope_comparison: str = "all",
    blocks: list[dict[str, float]] | None = None,
    min_blocks: int = 5,
    seed: int = 42,
) -> dict[str, Any]:
    """Compute descriptive and adjusted percentage-point change (lower is desirable for above-target share)."""
    suppression_reasons: list[str] = []

    def _share(pair: tuple[int, int] | None, label: str) -> float | None:
        if pair is None:
            suppression_reasons.append(f"missing_period:{label}")
            return None
        num, den = int(pair[0]), int(pair[1])
        if den <= 0:
            suppression_reasons.append(f"zero_denominator:{label}")
            return None
        if num < 0 or num > den:
            suppression_reasons.append(f"invalid_counts:{label}")
            return None
        return num / den

    tb = _share(treated_before, "treated_before")
    ta = _share(treated_after, "treated_after")
    cb = _share(comparison_before, "comparison_before") if comparison_site else None
    ca = _share(comparison_after, "comparison_after") if comparison_site else None

    if not comparison_site or comparison_before is None or comparison_after is None:
        suppression_reasons.append("missing_comparison_site")
    elif comparison_site == treated_site:
        suppression_reasons.append("overlapping_treated_and_comparison_group")
    if method_treated != method_comparison:
        suppression_reasons.append("mismatched_measurement_method")
    if direction_treated != direction_comparison:
        suppression_reasons.append("mismatched_direction")
    if target_before != target_after:
        suppression_reasons.append("target_changed_across_periods")
    if time_band_treated != time_band_comparison:
        suppression_reasons.append("mismatched_time_band")
    if class_scope_treated != class_scope_comparison:
        suppression_reasons.append("mismatched_vehicle_class_scope")

    treated_change_pp = (100.0 * (ta - tb)) if (tb is not None and ta is not None) else None
    comparison_change_pp = (100.0 * (ca - cb)) if (cb is not None and ca is not None) else None

    unique_reasons = sorted(set(suppression_reasons))
    adjusted_pp: float | None = None
    if not unique_reasons and tb is not None and ta is not None and cb is not None and ca is not None:
        adjusted_pp = 100.0 * ((ta - tb) - (ca - cb))

    ci_info: dict[str, Any] = {"available": False, "reason": "interval unavailable — aggregate counts alone"}
    if adjusted_pp is not None and blocks and len(blocks) >= min_blocks:
        rng = random.Random(seed)
        diffs: list[float] = []
        for _ in range(500):
            sample = [rng.choice(blocks) for _ in range(len(blocks))]
            t_b = sum(b["treated_before_num"] for b in sample) / max(1.0, sum(b["treated_before_den"] for b in sample))
            t_a = sum(b["treated_after_num"] for b in sample) / max(1.0, sum(b["treated_after_den"] for b in sample))
            c_b = sum(b["comp_before_num"] for b in sample) / max(1.0, sum(b["comp_before_den"] for b in sample))
            c_a = sum(b["comp_after_num"] for b in sample) / max(1.0, sum(b["comp_after_den"] for b in sample))
            diffs.append(100.0 * ((t_a - t_b) - (c_a - c_b)))
        diffs.sort()
        ci_info = {
            "available": True,
            "seed": seed,
            "block_count": len(blocks),
            "ci95_pp": [diffs[int(0.025 * len(diffs))], diffs[min(len(diffs) - 1, int(0.975 * len(diffs)))]],
        }

    return {
        "outcome_type": "binary_share",
        "units": "percentage_points",
        "desirable_direction": "lower",
        "treated_before_share": tb,
        "treated_after_share": ta,
        "comparison_before_share": cb,
        "comparison_after_share": ca,
        "treated_change_pp": treated_change_pp,
        "comparison_change_pp": comparison_change_pp,
        "adjusted_pp": adjusted_pp,
        "adjusted_suppressed": bool(unique_reasons),
        "suppression_reasons": unique_reasons,
        "confidence_interval": ci_info,
        "interpretation": (
            "Descriptive association only. Causal claims require pre-trends, spillover checks, "
            "traffic-mix stability and engineering review. Does NOT report lives saved or crash reductions."
        ),
    }


def compute_distance_adjusted_change(
    *,
    treated_before_m: float | None,
    treated_after_m: float | None,
    comparison_before_m: float | None = None,
    comparison_after_m: float | None = None,
    is_modelled: bool = True,
    capped_at_window_m: float | None = None,
) -> dict[str, Any]:
    """Compare sight-line distances in metres without multiplying by 100 (higher is desirable)."""
    for v in (treated_before_m, treated_after_m, comparison_before_m, comparison_after_m):
        if v is not None and not math.isfinite(v):
            raise ValueError("Distance values must be finite.")
    t_delta = (treated_after_m - treated_before_m) if (treated_before_m is not None and treated_after_m is not None) else None
    c_delta = (comparison_after_m - comparison_before_m) if (comparison_before_m is not None and comparison_after_m is not None) else None
    adj_m = (t_delta - c_delta) if (t_delta is not None and c_delta is not None) else None
    return {
        "outcome_type": "distance",
        "units": "m",
        "desirable_direction": "higher",
        "is_modelled_scenario": is_modelled,
        "label": "modelled view gain (not field measurement)" if is_modelled else "measured first-obstruction distance change",
        "capped_at_window_m": capped_at_window_m,
        "treated_delta_m": t_delta,
        "comparison_delta_m": c_delta,
        "adjusted_m": adj_m,
        "warning": (
            "In field mode, '40 m clear in model' must NEVER be interpreted as a measured 40 m sight line."
            if is_modelled
            else "Verify same observation point, time of day and weather conditions."
        ),
    }
