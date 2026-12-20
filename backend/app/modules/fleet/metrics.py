"""Bus GPS speed summary metrics, dwell heuristic and seeded trip bootstrap (pure)."""

from __future__ import annotations

import math
import random
import statistics
from datetime import datetime
from typing import Any

from app.domain.types import IST
from app.modules.geography.zones import ZoneSpec, classify_zone, signed_distance_u


def in_time_band_ist(time_utc_iso: str, start_hour: int, end_hour: int) -> bool:
    """Check if UTC timestamp falls in IST hour band [start_hour, end_hour), supporting midnight wrap."""
    s = time_utc_iso.replace("Z", "+00:00")
    dt = datetime.fromisoformat(s).astimezone(IST)
    hr = dt.hour + dt.minute / 60.0
    if start_hour == end_hour:
        return True
    if start_hour < end_hour:
        return start_hour <= hr < end_hour
    # Crossing midnight, e.g. 22:00 -> 02:00
    return hr >= start_hour or hr < end_hour


def compute_fleet_summary(
    pings: list[dict[str, Any]],
    *,
    site_centre_m: float,
    direction: str = "inbound",
    direction_increasing: str = "inbound",
    target_kmh: float = 40.0,
    trip_minimum: int = 20,
    dwell_below_kmh: float = 5.0,
    stop_radius_m: float = 30.0,
    zone_spec: ZoneSpec = ZoneSpec(),
    band_start_ist: int | None = None,
    band_end_ist: int | None = None,
    bootstrap_seed: int = 42,
    bootstrap_iters: int = 500,
) -> dict[str, Any]:
    """Compute matched-trip approach/core medians, gap, unweighted & speed-weighted shares."""
    if not math.isfinite(target_kmh) or target_kmh <= 0:
        raise ValueError("target_kmh must be positive and finite.")
    if trip_minimum < 1:
        raise ValueError("trip_minimum must be >= 1.")

    def _run_pass(apply_dwell_filter: bool) -> dict[str, Any]:
        tagged_approach: dict[str, list[float]] = {}
        tagged_core: dict[str, list[float]] = {}
        tagged_transition: dict[str, list[float]] = {}
        dwell_dropped = 0
        raw_in_dir = 0
        gap_warnings = 0

        prev_by_trip: dict[str, datetime] = {}
        for p in sorted(pings, key=lambda x: (x["trip_token"], x["time_utc"])):
            if p.get("direction") != direction:
                continue
            if p.get("quality") != "good":
                continue
            if band_start_ist is not None and band_end_ist is not None:
                if not in_time_band_ist(str(p["time_utc"]), band_start_ist, band_end_ist):
                    continue
            raw_in_dir += 1

            trip = str(p["trip_token"])
            dt = datetime.fromisoformat(str(p["time_utc"]).replace("Z", "+00:00"))
            if trip in prev_by_trip and (dt - prev_by_trip[trip]).total_seconds() >= 30.0:
                gap_warnings += 1
            prev_by_trip[trip] = dt

            spd = float(p["speed_kmh"])
            sd = p.get("stop_distance_m")
            is_dwell = (spd < dwell_below_kmh) and (sd is not None and float(sd) <= stop_radius_m)
            if apply_dwell_filter and is_dwell:
                dwell_dropped += 1
                continue

            u = signed_distance_u(float(p["chainage_m"]), site_centre_m, direction, direction_increasing)
            zone = classify_zone(u, zone_spec)
            if zone == "approach":
                tagged_approach.setdefault(trip, []).append(spd)
            elif zone == "transition":
                tagged_transition.setdefault(trip, []).append(spd)
            elif zone == "core":
                tagged_core.setdefault(trip, []).append(spd)

        matched_trips = sorted(set(tagged_approach) & set(tagged_core))
        unique_trips = sorted(set(tagged_approach) | set(tagged_core) | set(tagged_transition))
        approach_vals = [v for t in matched_trips for v in tagged_approach[t]]
        core_vals = [v for t in matched_trips for v in tagged_core[t]]

        app_med = statistics.median(approach_vals) if approach_vals else None
        core_med = statistics.median(core_vals) if core_vals else None
        gap = (app_med - core_med) if (app_med is not None and core_med is not None) else None

        # Core pings strictly above target (matched trips)
        raw_share: float | None = None
        weighted_share: float | None = None
        zero_weight_denom = False
        if core_vals:
            raw_share = sum(1 for v in core_vals if v > target_kmh) / len(core_vals)
            denom = sum(core_vals)
            if denom == 0.0:
                zero_weight_denom = True
                weighted_share = None
            else:
                weighted_share = sum(v for v in core_vals if v > target_kmh) / denom

        insufficient = len(matched_trips) < trip_minimum
        bootstrap_ci = None
        if not insufficient and matched_trips:
            rng = random.Random(bootstrap_seed)
            gaps_boot: list[float] = []
            for _ in range(bootstrap_iters):
                sample_trips = [rng.choice(matched_trips) for _ in range(len(matched_trips))]
                ba = [v for t in sample_trips for v in tagged_approach[t]]
                bc = [v for t in sample_trips for v in tagged_core[t]]
                if ba and bc:
                    gaps_boot.append(statistics.median(ba) - statistics.median(bc))
            if gaps_boot:
                gaps_boot.sort()
                lo_i = max(0, int(0.025 * len(gaps_boot)))
                hi_i = min(len(gaps_boot) - 1, int(0.975 * len(gaps_boot)))
                bootstrap_ci = {
                    "unit": "trip",
                    "seed": bootstrap_seed,
                    "iterations": bootstrap_iters,
                    "gap_kmh_95ci": [gaps_boot[lo_i], gaps_boot[hi_i]],
                }

        return {
            "raw_pings_in_direction": raw_in_dir,
            "dwell_filtered_count": dwell_dropped,
            "sparse_gap_events_30s_plus": gap_warnings,
            "unique_trips": len(unique_trips),
            "matched_trips": len(matched_trips),
            "matched_trip_coverage": (len(matched_trips) / len(unique_trips)) if unique_trips else 0.0,
            "approach_ping_count": len(approach_vals),
            "core_ping_count": len(core_vals),
            "approach_median_kmh": app_med,
            "core_median_kmh": core_med,
            "gap_kmh": gap,
            "raw_share_above_target": raw_share,
            "weighted_share_above_target": weighted_share,
            "zero_weight_denominator": zero_weight_denom,
            "missing_zones": [
                z
                for z, bucket in (("approach", tagged_approach), ("transition", tagged_transition), ("core", tagged_core))
                if not bucket
            ],
            "insufficient": insufficient,
            "status_label": "insufficient_evidence" if insufficient else "diagnostic_complete",
            "bootstrap_ci": bootstrap_ci,
            "ranking_withheld": insufficient,
        }

    filtered = _run_pass(apply_dwell_filter=True)
    unfiltered = _run_pass(apply_dwell_filter=False)

    return {
        "direction": direction,
        "target_kmh": target_kmh,
        "trip_minimum": trip_minimum,
        "dwell_assumption": {
            "origin": "assumed",
            "rule": f"speed_kmh < {dwell_below_kmh} AND stop_distance_m <= {stop_radius_m}",
        },
        "filtered": filtered,
        "unfiltered": unfiltered,
        "limitations": (
            "Bus GPS pings represent instrumented fleet runs only — NOT a census of all road users. "
            "Exploratory speed-weighted shares cannot restore missed passes, and independent-binomial "
            "confidence intervals do not apply to correlated pings. A fleet flag requests a field check only."
        ),
    }
