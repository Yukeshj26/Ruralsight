"""Offline CSV and GeoJSON importer with validation and error report export."""

from __future__ import annotations

import csv
import hashlib
import io
import json
import math
from typing import Any

ALLOWED_FEATURE_TYPES = {
    "route",
    "village_boundary",
    "junction",
    "school",
    "market",
    "crossing",
    "bus_stop",
    "building_cluster",
    "local_report",
    "settlement",
}

ALLOWED_ORIGINS = {"measured", "simulated", "assumed", "cited"}

CSV_TEMPLATE_HEADER = (
    "feature_type,label,chainage_m,lat,lon,crs,origin,source,licence,"
    "accuracy_m,contributor_role,observed_date,notes"
)

CSV_TEMPLATE_SAMPLE = (
    "school,Example Panchayat School,2480,,,LOCAL_CHAINAGE_M,assumed,"
    "manual field log,internal,5,field_officer,2026-12-19,Replace with authorized survey data"
)


def _parse_optional_float(raw: Any, field: str) -> tuple[float | None, str | None]:
    if raw is None or str(raw).strip() == "":
        return None, None
    try:
        v = float(str(raw).strip())
    except ValueError:
        return None, f"{field} must be a number (got {str(raw)[:40]!r})."
    if not math.isfinite(v):
        return None, f"{field} must be finite (NaN/Infinity rejected)."
    return v, None


def _validate_row(
    raw: dict[str, Any], row_num: int, corridor_length_m: float, seen_keys: set[tuple[str, str, float | None]]
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    errors: list[str] = []
    ftype = str(raw.get("feature_type") or "").strip().lower()
    if ftype not in ALLOWED_FEATURE_TYPES:
        errors.append(f"Unsupported feature_type '{ftype}'. Allowed: {', '.join(sorted(ALLOWED_FEATURE_TYPES))}.")
    label = str(raw.get("label") or "").strip()
    if not label:
        errors.append("Missing required label.")
    source = str(raw.get("source") or "").strip()
    if not source:
        errors.append("Missing required source.")
    origin = str(raw.get("origin") or "assumed").strip().lower()
    if origin not in ALLOWED_ORIGINS:
        errors.append(f"Invalid origin '{origin}'.")
    crs = str(raw.get("crs") or "LOCAL_CHAINAGE_M").strip()
    licence = str(raw.get("licence") or "internal").strip()
    contributor_role = str(raw.get("contributor_role") or "field_officer").strip()
    observed_date = str(raw.get("observed_date") or "").strip() or None
    notes = str(raw.get("notes") or "").strip()

    chainage_m, err = _parse_optional_float(raw.get("chainage_m"), "chainage_m")
    if err:
        errors.append(err)
    elif chainage_m is not None and not (0.0 <= chainage_m <= corridor_length_m):
        errors.append(f"chainage_m={chainage_m} outside corridor [0, {corridor_length_m}].")

    lat, err = _parse_optional_float(raw.get("lat"), "lat")
    if err:
        errors.append(err)
    lon, err = _parse_optional_float(raw.get("lon"), "lon")
    if err:
        errors.append(err)
    if (lat is None) != (lon is None):
        errors.append("Both lat and lon must be supplied together.")
    if lat is not None and not (-90.0 <= lat <= 90.0):
        errors.append(f"lat={lat} out of range [-90, 90] (check lat/lon order).")
    if lon is not None and not (-180.0 <= lon <= 180.0):
        errors.append(f"lon={lon} out of range [-180, 180] (check lat/lon order).")
    if chainage_m is None and lat is None:
        errors.append("Provide either chainage_m or both lat and lon.")

    acc, err = _parse_optional_float(raw.get("accuracy_m"), "accuracy_m")
    if err:
        errors.append(err)
    elif acc is not None and acc < 0:
        errors.append("accuracy_m cannot be negative.")

    dedup_key = (ftype, label.lower(), chainage_m)
    if not errors and dedup_key in seen_keys:
        errors.append("Duplicate row (same feature_type, label and chainage_m).")
    if errors:
        return None, {"row": row_num, "errors": errors, "raw": {k: str(v)[:120] for k, v in raw.items()}}
    seen_keys.add(dedup_key)
    return (
        {
            "feature_type": ftype,
            "label": label[:160],
            "chainage_m": chainage_m,
            "lat": lat,
            "lon": lon,
            "crs": crs[:64],
            "origin": origin,
            "source": source[:200],
            "licence": licence[:120],
            "accuracy_m": acc,
            "contributor_role": contributor_role[:100],
            "observed_date": observed_date[:32] if observed_date else None,
            "verified": False,  # Local reports remain unverified until reviewed.
            "properties": {"notes": notes[:500]} if notes else {},
        },
        None,
    )


def preview_import(
    fmt: str, content: str, corridor_length_m: float
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], str]:
    """Validate CSV or GeoJSON import payload without committing to the database."""
    payload_hash = hashlib.sha256(f"{fmt}:{content}".encode("utf-8")).hexdigest()
    valid: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []
    seen: set[tuple[str, str, float | None]] = set()

    if fmt == "csv":
        reader = csv.DictReader(io.StringIO(content.strip()))
        if not reader.fieldnames:
            return [], [{"row": 0, "errors": ["CSV file is empty or missing header row."], "raw": {}}], payload_hash
        for idx, row in enumerate(reader, start=2):
            v, e = _validate_row(row, idx, corridor_length_m, seen)
            if v:
                valid.append(v)
            if e:
                errors.append(e)
    elif fmt == "geojson":
        try:
            doc = json.loads(content)
        except json.JSONDecodeError as exc:
            return [], [{"row": 0, "errors": [f"Invalid GeoJSON: {exc.msg}"], "raw": {}}], payload_hash
        if not isinstance(doc, dict) or doc.get("type") != "FeatureCollection":
            return [], [{"row": 0, "errors": ["GeoJSON root must be a FeatureCollection."], "raw": {}}], payload_hash
        feats = doc.get("features")
        if not isinstance(feats, list):
            return [], [{"row": 0, "errors": ["GeoJSON features must be a list."], "raw": {}}], payload_hash
        for idx, feat in enumerate(feats, start=1):
            if not isinstance(feat, dict) or feat.get("type") != "Feature":
                errors.append({"row": idx, "errors": ["Entry is not a valid GeoJSON Feature."], "raw": {}})
                continue
            props = feat.get("properties") or {}
            geom = feat.get("geometry") or {}
            row = dict(props)
            gtype = geom.get("type")
            coords = geom.get("coordinates")
            if gtype == "Point" and isinstance(coords, list) and len(coords) >= 2:
                # GeoJSON order is [lon, lat]
                row.setdefault("lon", coords[0])
                row.setdefault("lat", coords[1])
                row.setdefault("crs", "EPSG:4326")
            elif gtype is not None and gtype not in {"Point", "LineString", "Polygon", "MultiPolygon"}:
                errors.append({"row": idx, "errors": [f"Unsupported geometry type '{gtype}'."], "raw": props})
                continue
            v, e = _validate_row(row, idx, corridor_length_m, seen)
            if v:
                valid.append(v)
            if e:
                errors.append(e)
    else:
        return [], [{"row": 0, "errors": [f"Unsupported format '{fmt}'. Use csv or geojson."], "raw": {}}], payload_hash

    return valid, errors, payload_hash


def error_rows_to_csv(error_rows: list[dict[str, Any]]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["row", "errors", "label", "feature_type", "chainage_m", "lat", "lon"])
    for item in error_rows:
        raw = item.get("raw") or {}
        writer.writerow(
            [
                item.get("row", ""),
                "; ".join(item.get("errors", [])),
                raw.get("label", ""),
                raw.get("feature_type", ""),
                raw.get("chainage_m", ""),
                raw.get("lat", ""),
                raw.get("lon", ""),
            ]
        )
    return buf.getvalue()
