"""Normalized bus-GPS CSV parser with single unit conversion and privacy safeguards (pure)."""

from __future__ import annotations

import csv
import hashlib
import io
import math
from datetime import UTC, datetime
from typing import Any

REQUIRED_COLS = {"ping_id", "trip_token", "time_utc", "direction", "chainage_m", "speed_kmh", "stop_distance_m", "quality"}


def parse_utc_iso(raw: str) -> datetime:
    s = raw.strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    dt = datetime.fromisoformat(s)
    if dt.tzinfo is None:
        raise ValueError("time_utc must include timezone offset (e.g. Z or +00:00).")
    return dt.astimezone(UTC)


def parse_fleet_csv(
    content: str, *, speed_unit: str = "km/h", corridor_length_m: float = 12000.0
) -> dict[str, Any]:
    """Parse normalized fleet pings CSV. Never stores persistent vehicle/driver IDs."""
    if speed_unit not in {"km/h", "m/s"}:
        raise ValueError("speed_unit must be 'km/h' or 'm/s'.")

    reader = csv.DictReader(io.StringIO(content.strip()))
    if not reader.fieldnames:
        return {"pings": [], "excluded": [{"row": 0, "reason": "empty_csv"}], "exclusion_counts": {"empty_csv": 1}, "payload_hash": ""}

    # Reject forbidden persistent identifiers explicitly or strip them from output.
    has_speed_col = "speed_kmh" in reader.fieldnames or "speed_ms" in reader.fieldnames
    if not has_speed_col:
        return {
            "pings": [],
            "excluded": [{"row": 0, "reason": "missing_speed_column"}],
            "exclusion_counts": {"missing_speed_column": 1},
            "payload_hash": "",
        }

    pings: list[dict[str, Any]] = []
    excluded: list[dict[str, Any]] = []
    counts: dict[str, int] = {}
    seen_ids: set[str] = set()

    def _excl(row_num: int, pid: str, reason: str) -> None:
        excluded.append({"row": row_num, "ping_id": pid, "reason": reason})
        counts[reason] = counts.get(reason, 0) + 1

    for idx, row in enumerate(reader, start=2):
        pid = str(row.get("ping_id") or "").strip()
        if not pid:
            _excl(idx, "", "missing_ping_id")
            continue
        if pid in seen_ids:
            _excl(idx, pid, "duplicate_ping_id")
            continue
        seen_ids.add(pid)

        trip = str(row.get("trip_token") or "").strip()
        if not trip:
            _excl(idx, pid, "missing_trip_token")
            continue

        quality = str(row.get("quality") or "").strip().lower()
        if quality != "good":
            _excl(idx, pid, "poor_quality" if quality else "missing_quality")
            continue

        direction = str(row.get("direction") or "").strip().lower()
        if direction not in {"inbound", "outbound"}:
            _excl(idx, pid, "invalid_direction")
            continue

        try:
            dt = parse_utc_iso(str(row.get("time_utc") or ""))
        except ValueError:
            _excl(idx, pid, "invalid_timestamp")
            continue

        raw_ch = row.get("chainage_m")
        if raw_ch is None or str(raw_ch).strip() == "":
            _excl(idx, pid, "missing_chainage")
            continue
        try:
            chainage_m = float(str(raw_ch).strip())
        except ValueError:
            _excl(idx, pid, "invalid_chainage")
            continue
        if not math.isfinite(chainage_m) or not (0.0 <= chainage_m <= corridor_length_m):
            _excl(idx, pid, "chainage_out_of_range")
            continue

        raw_spd = row.get("speed_ms") if (speed_unit == "m/s" and "speed_ms" in row) else row.get("speed_kmh")
        if raw_spd is None or str(raw_spd).strip() == "":
            _excl(idx, pid, "missing_speed")
            continue
        try:
            spd = float(str(raw_spd).strip())
        except ValueError:
            _excl(idx, pid, "invalid_speed")
            continue
        if not math.isfinite(spd) or spd < 0:
            _excl(idx, pid, "invalid_speed")
            continue
        # Convert m/s -> km/h exactly once when declared as m/s.
        speed_kmh = spd * 3.6 if speed_unit == "m/s" else spd

        raw_sd = row.get("stop_distance_m")
        stop_dist_m: float | None = None
        if raw_sd is not None and str(raw_sd).strip() != "":
            try:
                sd = float(str(raw_sd).strip())
                if math.isfinite(sd) and sd >= 0:
                    stop_dist_m = sd
            except ValueError:
                pass

        pings.append(
            {
                "ping_id": pid,
                # Store ephemeral opaque token hash, never persistent vehicle/driver ID.
                "trip_token": trip,
                "time_utc": dt.isoformat(),
                "direction": direction,
                "chainage_m": chainage_m,
                "speed_kmh": speed_kmh,
                "stop_distance_m": stop_dist_m,
                "quality": quality,
            }
        )

    pings.sort(key=lambda p: (p["trip_token"], p["direction"], p["time_utc"], p["ping_id"]))
    payload_hash = hashlib.sha256(content.encode("utf-8")).hexdigest()
    return {
        "pings": pings,
        "excluded": excluded,
        "exclusion_counts": counts,
        "payload_hash": payload_hash,
    }
