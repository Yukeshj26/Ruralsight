"""ClearCorner 2D planar visibility projection (pure math, no HTTP/DB)."""

from __future__ import annotations

import hashlib
import json
import math
from dataclasses import dataclass
from typing import Literal

Side = Literal["left", "right"]

MODEL_VERSION = "clearcorner-2d-v1"
LIMITATIONS_NOTICE = (
    "2D flat-plan geometric model only. Slopes, obstacle heights, road curvature, "
    "glare, rain, night lighting and moving traffic are outside this model. "
    "A clear window means 'no block modelled within this window' — never 'safe to cross'."
)


@dataclass(frozen=True)
class Obstacle:
    id: str
    side: Side
    x_min: float
    x_max: float
    y_min: float
    y_max: float
    label: str = ""
    source: str = "manual"
    origin: str = "assumed"


@dataclass(frozen=True)
class SceneGeometry:
    near_edge_m: float = 5.0
    right_lane_m: float = 7.0
    left_lane_m: float = 11.0
    window_m: float = 40.0
    setback_m: float = 0.0
    obstacles: tuple[Obstacle, ...] = ()

    def input_revision_hash(self) -> str:
        canonical = {
            "v": MODEL_VERSION,
            "near_edge_m": self.near_edge_m,
            "right_lane_m": self.right_lane_m,
            "left_lane_m": self.left_lane_m,
            "window_m": self.window_m,
            "setback_m": self.setback_m,
            "obstacles": [
                {
                    "id": o.id,
                    "side": o.side,
                    "bounds": [o.x_min, o.x_max, o.y_min, o.y_max],
                }
                for o in sorted(self.obstacles, key=lambda x: x.id)
            ],
        }
        return hashlib.sha256(json.dumps(canonical, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()[:16]


def _check_finite_pos(val: float, name: str, allow_zero: bool = False) -> None:
    if not math.isfinite(val):
        raise ValueError(f"{name} must be a finite number.")
    if allow_zero and val < 0:
        raise ValueError(f"{name} must be >= 0 (got {val}).")
    if not allow_zero and val <= 0:
        raise ValueError(f"{name} must be > 0 (got {val}).")


def validate_scene(scene: SceneGeometry) -> SceneGeometry:
    """Validate and apply rider setback consistently to road and obstacles."""
    _check_finite_pos(scene.near_edge_m, "near_edge_m")
    _check_finite_pos(scene.right_lane_m, "right_lane_m")
    _check_finite_pos(scene.left_lane_m, "left_lane_m")
    _check_finite_pos(scene.window_m, "window_m")
    _check_finite_pos(scene.setback_m, "setback_m", allow_zero=True)

    dy = scene.setback_m
    near_edge = scene.near_edge_m + dy
    right_lane = scene.right_lane_m + dy
    left_lane = scene.left_lane_m + dy

    if near_edge >= right_lane:
        raise ValueError(f"right_lane_m ({scene.right_lane_m}) must exceed near_edge_m ({scene.near_edge_m}).")
    if right_lane >= left_lane:
        raise ValueError(f"left_lane_m ({scene.left_lane_m}) must exceed right_lane_m ({scene.right_lane_m}).")

    seen_ids: set[str] = set()
    transformed: list[Obstacle] = []
    for obs in scene.obstacles:
        if not obs.id.strip():
            raise ValueError("Obstacle id must not be empty.")
        if obs.id in seen_ids:
            raise ValueError(f"Duplicate obstacle id '{obs.id}'.")
        seen_ids.add(obs.id)
        if obs.side not in ("left", "right"):
            raise ValueError(f"Obstacle '{obs.id}' side must be 'left' or 'right'.")
        for fname, fval in (
            ("x_min", obs.x_min),
            ("x_max", obs.x_max),
            ("y_min", obs.y_min),
            ("y_max", obs.y_max),
        ):
            if not math.isfinite(fval):
                raise ValueError(f"Obstacle '{obs.id}' {fname} must be finite.")
        if obs.x_min < 0:
            raise ValueError(f"Obstacle '{obs.id}' x_min ({obs.x_min}) must be >= 0 (use absolute x distances).")
        if obs.x_max <= obs.x_min:
            raise ValueError(f"Obstacle '{obs.id}' x_max ({obs.x_max}) must be > x_min ({obs.x_min}).")
        if obs.y_max <= obs.y_min:
            raise ValueError(f"Obstacle '{obs.id}' y_max ({obs.y_max}) must be > y_min ({obs.y_min}).")

        ty_min = obs.y_min + dy
        ty_max = obs.y_max + dy
        lane_y = right_lane if obs.side == "right" else left_lane

        if ty_min <= 0:
            raise ValueError(
                f"Obstacle '{obs.id}' intersects or sits behind the waiting rider (y_min={ty_min:.3f} <= 0). "
                "Correct obstacle position or increase rider setback."
            )
        if ty_min >= lane_y or ty_max > lane_y:
            raise ValueError(
                f"Obstacle '{obs.id}' (y=[{ty_min:.3f}, {ty_max:.3f}]) straddles or lies beyond the "
                f"{obs.side} approaching lane at y={lane_y:.3f} m. Adjust bounds before solving."
            )

        transformed.append(
            Obstacle(
                id=obs.id,
                side=obs.side,
                x_min=obs.x_min,
                x_max=obs.x_max,
                y_min=ty_min,
                y_max=ty_max,
                label=obs.label or obs.id,
                source=obs.source,
                origin=obs.origin,
            )
        )

    return SceneGeometry(
        near_edge_m=near_edge,
        right_lane_m=right_lane,
        left_lane_m=left_lane,
        window_m=scene.window_m,
        setback_m=0.0,
        obstacles=tuple(transformed),
    )


def _merge_intervals(raw: list[tuple[float, float, str]]) -> list[dict[str, object]]:
    """Merge overlapping [start, end] blocked intervals while preserving blocker IDs."""
    if not raw:
        return []
    raw_sorted = sorted(raw, key=lambda t: (t[0], t[1], t[2]))
    merged: list[dict[str, object]] = []
    for start, end, oid in raw_sorted:
        if not merged or start > float(merged[-1]["end_m"]):  # strictly disjoint
            merged.append({"start_m": start, "end_m": end, "blocker_ids": [oid]})
        else:
            cur = merged[-1]
            cur["end_m"] = max(float(cur["end_m"]), end)
            ids: list[str] = cur["blocker_ids"]  # type: ignore[assignment]
            if oid not in ids:
                ids.append(oid)
                ids.sort()
    return merged


def _solve_side(obstacles: list[Obstacle], lane_y: float, window_m: float) -> dict[str, object]:
    """Project all four rectangle corners onto the lane using d = abs(x) * L / y."""
    raw_blocked: list[tuple[float, float, str]] = []
    per_obstacle: list[dict[str, object]] = []
    outside_window_ids: list[str] = []

    for obs in obstacles:
        corners = (
            abs(obs.x_min) * lane_y / obs.y_min,
            abs(obs.x_min) * lane_y / obs.y_max,
            abs(obs.x_max) * lane_y / obs.y_min,
            abs(obs.x_max) * lane_y / obs.y_max,
        )
        raw_lo = min(corners)
        raw_hi = max(corners)
        clipped_lo = max(0.0, raw_lo)
        clipped_hi = min(window_m, raw_hi)
        in_window = clipped_lo < clipped_hi
        if in_window:
            raw_blocked.append((clipped_lo, clipped_hi, obs.id))
        else:
            outside_window_ids.append(obs.id)
        per_obstacle.append(
            {
                "id": obs.id,
                "label": obs.label,
                "bounds": [obs.x_min, obs.x_max, obs.y_min, obs.y_max],
                "projected_raw_m": [raw_lo, raw_hi],
                "projected_clipped_m": [clipped_lo, clipped_hi] if in_window else None,
                "outside_window": not in_window,
            }
        )

    blocked = _merge_intervals(raw_blocked)
    visible: list[dict[str, object]] = []
    cursor = 0.0
    for seg in blocked:
        s, e = float(seg["start_m"]), float(seg["end_m"])
        if s > cursor:
            visible.append({"start_m": cursor, "end_m": s})
        cursor = max(cursor, e)
    if cursor < window_m:
        visible.append({"start_m": cursor, "end_m": window_m})

    if blocked:
        first_block_m: float | None = float(blocked[0]["start_m"])
        uninterrupted_m = first_block_m
        # Any obstacle whose clipped start equals first_block_m (within tiny float tol)
        eps = 1e-12
        first_blocker_ids = sorted(
            obs_id
            for lo, _hi, obs_id in raw_blocked
            if abs(lo - first_block_m) <= eps
        )
    else:
        first_block_m = None
        uninterrupted_m = window_m
        first_blocker_ids = []

    status = "no_block_modelled_in_window" if first_block_m is None else "blocked_in_window"
    return {
        "lane_offset_m": lane_y,
        "window_m": window_m,
        "first_block_m": first_block_m,
        "uninterrupted_m": uninterrupted_m,
        "status": status,
        "first_blocker_ids": first_blocker_ids,
        "visible_intervals": visible,
        "blocked_intervals": blocked,
        "obstacles": per_obstacle,
        "outside_window_ids": outside_window_ids,
    }


def solve_visibility(scene: SceneGeometry) -> dict[str, object]:
    """Compute exact 2D left/right sight-line intervals without rounding."""
    rev_hash = scene.input_revision_hash()
    t_scene = validate_scene(scene)
    left_obs = [o for o in t_scene.obstacles if o.side == "left"]
    right_obs = [o for o in t_scene.obstacles if o.side == "right"]
    return {
        "model_version": MODEL_VERSION,
        "input_hash": rev_hash,
        "near_edge_m": t_scene.near_edge_m,
        "right_lane_m": t_scene.right_lane_m,
        "left_lane_m": t_scene.left_lane_m,
        "window_m": t_scene.window_m,
        "applied_setback_m": scene.setback_m,
        "left": _solve_side(left_obs, t_scene.left_lane_m, t_scene.window_m),
        "right": _solve_side(right_obs, t_scene.right_lane_m, t_scene.window_m),
        "limitations": LIMITATIONS_NOTICE,
    }


def _segment_intersects_rect(
    x1: float, y1: float, x2: float, y2: float,
    rx1: float, rx2: float, ry1: float, ry2: float,
) -> bool:
    """Liang-Barsky slab intersection of ray segment (x1,y1)->(x2,y2) with axis-aligned rectangle."""
    dx = x2 - x1
    dy = y2 - y1
    t0, t1 = 0.0, 1.0
    for p, q in ((-dx, x1 - rx1), (dx, rx2 - x1), (-dy, y1 - ry1), (dy, ry2 - y1)):
        if p == 0:
            if q < 0:
                return False
        else:
            t = q / p
            if p < 0:
                if t > t1:
                    return False
                t0 = max(t0, t)
            else:
                if t < t0:
                    return False
                t1 = min(t1, t)
    return t0 <= t1


def verify_side_by_ray_sampling(
    scene: SceneGeometry, side: Side, sample_points: list[float]
) -> list[dict[str, object]]:
    """Independent ray/rectangle intersection check from (0,0) to (d, lane_y) for each d."""
    t_scene = validate_scene(scene)
    lane_y = t_scene.right_lane_m if side == "right" else t_scene.left_lane_m
    obs = [o for o in t_scene.obstacles if o.side == side]
    checks: list[dict[str, object]] = []
    for d in sample_points:
        hit_ids = [
            o.id
            for o in obs
            if _segment_intersects_rect(0.0, 0.0, d, lane_y, o.x_min, o.x_max, o.y_min, o.y_max)
        ]
        checks.append({"d_m": d, "blocked": bool(hit_ids), "hit_ids": hit_ids})
    return checks
