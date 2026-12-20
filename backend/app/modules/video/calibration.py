"""Calibration validation: two finite lines, independent surveyed distance, optional homography."""

from __future__ import annotations

import math
from typing import Any


def _point_dist(a: list[float], b: list[float]) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def validate_calibration(payload: dict[str, Any]) -> list[str]:
    """Validate calibration geometry before accepting a video speed job."""
    errors: list[str] = []
    d_m = payload.get("measured_distance_m")
    if d_m is None or not math.isfinite(float(d_m)) or float(d_m) <= 0:
        errors.append("Independent measured_distance_m > 0 is required; a pixel gap alone is invalid.")
    dist_err = payload.get("distance_error_m")
    if dist_err is None or not math.isfinite(float(dist_err)) or float(dist_err) < 0:
        errors.append("distance_error_m >= 0 is required.")
    elif d_m is not None and float(dist_err) >= float(d_m):
        errors.append("distance_error_m must be strictly less than measured_distance_m.")
    source = str(payload.get("source") or "").strip()
    if not source:
        errors.append("Calibration source (e.g. tape measurement / total station) is required.")

    for line_name in ("entry_line", "exit_line"):
        line = payload.get(line_name)
        if not isinstance(line, list) or len(line) != 2:
            errors.append(f"{line_name} must contain exactly 2 [x, y] pixel endpoints.")
            continue
        p0, p1 = line
        if not (isinstance(p0, list) and len(p0) == 2 and isinstance(p1, list) and len(p1) == 2):
            errors.append(f"{line_name} endpoints must be [x, y] pairs.")
            continue
        if _point_dist(p0, p1) < 10.0:
            errors.append(f"{line_name} segment is degenerate (< 10 px length).")

    # Optional planar homography points check (non-collinear 4+ correspondences)
    homography_pts = payload.get("homography_points")
    if homography_pts:
        if len(homography_pts) < 4:
            errors.append("Planar homography requires at least 4 independently surveyed road-plane points.")
        else:
            # Check non-collinearity of first 3 pixel points using signed triangle area
            p0, p1, p2 = (pt["px"] for pt in homography_pts[:3])
            area = abs((p1[0] - p0[0]) * (p2[1] - p0[1]) - (p2[0] - p0[0]) * (p1[1] - p0[1])) / 2.0
            if area < 50.0:
                errors.append("Homography pixel points are nearly collinear (degenerate fit rejected).")
    return errors
