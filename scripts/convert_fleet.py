"""Local converter: AIS-140 / archived GTFS-RT vehicle positions -> normalized fleet CSV.

Supported subset only (no direct government API or live tracking).
Usage:
  python scripts/convert_fleet.py --input gtfs_archive.json --format gtfs_rt_json --output fleet_norm.csv
"""

from __future__ import annotations

import argparse
import csv
import json
from datetime import UTC, datetime
from pathlib import Path


def convert_gtfs_rt_json(src: Path, dst: Path) -> int:
    doc = json.loads(src.read_text(encoding="utf-8"))
    entities = doc.get("entity") or []
    rows = []
    for idx, ent in enumerate(entities, start=1):
        veh = ent.get("vehicle") or {}
        pos = veh.get("position") or {}
        ts = veh.get("timestamp")
        speed_ms = pos.get("speed")
        if ts is None or speed_ms is None:
            continue
        dt = datetime.fromtimestamp(float(ts), tz=UTC).isoformat().replace("+00:00", "Z")
        rows.append(
            {
                "ping_id": f"gtfs_{idx}",
                "trip_token": f"tok_{abs(hash(str((veh.get('trip') or {}).get('trip_id', idx)))) % 100000}",
                "time_utc": dt,
                "direction": str(veh.get("direction") or "inbound"),
                "chainage_m": str(pos.get("chainage_m", "")),
                "speed_kmh": f"{float(speed_ms) * 3.6:.3f}",
                "stop_distance_m": str(pos.get("stop_distance_m", "")),
                "quality": "good",
            }
        )
    with dst.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(
            f,
            fieldnames=["ping_id", "trip_token", "time_utc", "direction", "chainage_m", "speed_kmh", "stop_distance_m", "quality"],
        )
        w.writeheader()
        w.writerows(rows)
    return len(rows)


def main() -> None:
    parser = argparse.ArgumentParser(description="Convert archived GTFS-RT JSON subset to normalized fleet CSV.")
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--format", default="gtfs_rt_json", choices=["gtfs_rt_json"])
    args = parser.parse_args()
    count = convert_gtfs_rt_json(args.input, args.output)
    print(f"Converted {count} records to {args.output} (persistent vehicle/driver IDs omitted).")


if __name__ == "__main__":
    main()
