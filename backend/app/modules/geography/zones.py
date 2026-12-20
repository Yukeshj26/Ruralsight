"""Direction-aware approach, transition and core zone calculations (pure)."""

from __future__ import annotations

import math
from dataclasses import dataclass

DEFAULT_APPROACH_U: tuple[float, float] = (-900.0, -400.0)
DEFAULT_TRANSITION_U: tuple[float, float] = (-400.0, -250.0)
DEFAULT_CORE_U: tuple[float, float] = (-250.0, 250.0)


@dataclass(frozen=True)
class ZoneSpec:
    approach: tuple[float, float] = DEFAULT_APPROACH_U
    transition: tuple[float, float] = DEFAULT_TRANSITION_U
    core: tuple[float, float] = DEFAULT_CORE_U

    def validate(self) -> None:
        for label, (lo, hi) in (
            ("approach", self.approach),
            ("transition", self.transition),
            ("core", self.core),
        ):
            if not (math.isfinite(lo) and math.isfinite(hi)) or lo >= hi:
                raise ValueError(f"Invalid {label} interval [{lo}, {hi}); start must be < end.")


def signed_distance_u(chainage_m: float, centre_m: float, direction: str, direction_increasing: str = "inbound") -> float:
    """Signed distance u from site centre in the vehicle travel direction.

    When travelling in the increasing-chainage direction (default 'inbound'),
    u = chainage_m - centre_m (negative = upstream/approaching).
    For the opposite direction, u reverses: u = centre_m - chainage_m.
    """
    if direction == direction_increasing:
        return chainage_m - centre_m
    return centre_m - chainage_m


def classify_zone(u_m: float, spec: ZoneSpec = ZoneSpec()) -> str:
    """Half-open zone intervals: [start, end)."""
    if spec.approach[0] <= u_m < spec.approach[1]:
        return "approach"
    if spec.transition[0] <= u_m < spec.transition[1]:
        return "transition"
    if spec.core[0] <= u_m < spec.core[1]:
        return "core"
    return "outside"


def zone_chainage_bounds(
    centre_m: float,
    corridor_length_m: float,
    direction: str,
    direction_increasing: str = "inbound",
    spec: ZoneSpec = ZoneSpec(),
) -> dict[str, dict[str, object]]:
    """Convert half-open u intervals to route-clipped chainage intervals."""
    spec.validate()
    result: dict[str, dict[str, object]] = {}
    for name, (u_lo, u_hi) in (
        ("approach", spec.approach),
        ("transition", spec.transition),
        ("core", spec.core),
    ):
        if direction == direction_increasing:
            raw_lo = centre_m + u_lo
            raw_hi = centre_m + u_hi
        else:
            # Since u = centre - c, u in [u_lo, u_hi) <=> c in (centre - u_hi, centre - u_lo]
            raw_lo = centre_m - u_hi
            raw_hi = centre_m - u_lo
        clipped_lo = max(0.0, raw_lo)
        clipped_hi = min(corridor_length_m, raw_hi)
        clipped = (raw_lo < 0.0) or (raw_hi > corridor_length_m)
        empty = clipped_lo >= clipped_hi
        result[name] = {
            "u_start_m": u_lo,
            "u_end_m": u_hi,
            "raw_start_m": raw_lo,
            "raw_end_m": raw_hi,
            "start_m": clipped_lo if not empty else None,
            "end_m": clipped_hi if not empty else None,
            "clipped": clipped,
            "empty": empty,
            "interval_type": "[start, end)" if direction == direction_increasing else "(start, end]",
        }
    return result


def compute_corridor_zones(
    sites: list[dict[str, object]],
    corridor_length_m: float,
    direction: str,
    direction_increasing: str = "inbound",
    spec: ZoneSpec = ZoneSpec(),
) -> dict[str, object]:
    """Build zone envelopes for every site and detect overlaps across sites."""
    site_zones: list[dict[str, object]] = []
    intervals_for_overlap: list[tuple[str, str, float, float]] = []
    for s in sorted(sites, key=lambda x: (float(x["centre_m"]), str(x["code"]))):
        bounds = zone_chainage_bounds(
            float(s["centre_m"]),
            corridor_length_m,
            direction,
            direction_increasing,
            spec,
        )
        site_zones.append(
            {
                "site_id": s["id"],
                "site_code": s["code"],
                "site_name": s["name"],
                "centre_m": float(s["centre_m"]),
                "direction": direction,
                "zones": bounds,
            }
        )
        for zname, zb in bounds.items():
            if not zb["empty"] and zb["start_m"] is not None and zb["end_m"] is not None:
                intervals_for_overlap.append(
                    (str(s["code"]), zname, float(zb["start_m"]), float(zb["end_m"]))
                )

    overlaps: list[dict[str, object]] = []
    for i in range(len(intervals_for_overlap)):
        a_site, a_zone, a_lo, a_hi = intervals_for_overlap[i]
        for j in range(i + 1, len(intervals_for_overlap)):
            b_site, b_zone, b_lo, b_hi = intervals_for_overlap[j]
            if a_site == b_site:
                continue
            ov_lo = max(a_lo, b_lo)
            ov_hi = min(a_hi, b_hi)
            if ov_lo < ov_hi:
                overlaps.append(
                    {
                        "site_a": a_site,
                        "zone_a": a_zone,
                        "site_b": b_site,
                        "zone_b": b_zone,
                        "overlap_start_m": ov_lo,
                        "overlap_end_m": ov_hi,
                        "overlap_length_m": ov_hi - ov_lo,
                        "review_required": True,
                    }
                )
    return {"direction": direction, "site_zones": site_zones, "overlaps": overlaps}


def match_chainage_to_sites(
    chainage_m: float,
    sites: list[dict[str, object]],
    corridor_length_m: float,
    direction: str,
    direction_increasing: str = "inbound",
    spec: ZoneSpec = ZoneSpec(),
) -> list[dict[str, object]]:
    """Return every matching (site, zone, u_m) for a chainage; >1 means ambiguous overlap."""
    matches: list[dict[str, object]] = []
    if not (0.0 <= chainage_m <= corridor_length_m):
        return matches
    for s in sites:
        u = signed_distance_u(chainage_m, float(s["centre_m"]), direction, direction_increasing)
        zone = classify_zone(u, spec)
        if zone != "outside":
            matches.append({"site_id": s["id"], "site_code": s["code"], "zone": zone, "u_m": u})
    return matches


def cluster_settlement_candidates(
    chainages_m: list[float], max_gap_m: float = 250.0
) -> list[dict[str, object]]:
    """Fallback settlement extent grouping when official settlement polygons are absent."""
    if max_gap_m <= 0 or not math.isfinite(max_gap_m):
        raise ValueError("max_gap_m must be a positive finite number.")
    pts = sorted(c for c in chainages_m if math.isfinite(c))
    if not pts:
        return []
    clusters: list[list[float]] = [[pts[0]]]
    for c in pts[1:]:
        if c - clusters[-1][-1] <= max_gap_m:
            clusters[-1].append(c)
        else:
            clusters.append([c])
    return [
        {
            "cluster_index": idx + 1,
            "start_m": group[0],
            "end_m": group[-1],
            "feature_count": len(group),
            "centre_m": (group[0] + group[-1]) / 2.0,
            "uncertainty": "candidate_only_requires_officer_confirmation",
            "max_gap_m": max_gap_m,
        }
        for idx, group in enumerate(clusters)
    ]


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Geodesic distance in metres between two WGS84 lat/lon points."""
    r = 6_371_000.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))
