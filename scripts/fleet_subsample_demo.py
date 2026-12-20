"""Compare a 1 Hz synthetic corridor trace against 10 s and 30 s subsamples across phases."""

from __future__ import annotations

import json
import random
import statistics


def simulate_subsampling(trips: int = 30, seed: int = 11) -> dict:
    rng = random.Random(seed)
    ref_core_meds = []
    results = {}
    traces = []
    for _ in range(trips):
        # 60-second pass at ~1 Hz moving through core [2250, 2750) at ~12–16 m/s
        pos = 1800.0
        pts = []
        for s in range(90):
            base_v = 16.5 if pos < 2250 else 11.8
            v_ms = max(1.0, base_v + rng.gauss(0, 1.0))
            pts.append((s, pos, v_ms * 3.6))
            pos += v_ms
        traces.append(pts)
        core = [v for _s, p, v in pts if 2250 <= p < 2750]
        if core:
            ref_core_meds.append(statistics.median(core))
    ref_med = statistics.median(ref_core_meds)
    for interval in (10, 30):
        phase_reports = []
        for phase in (0, interval // 2):
            sub_meds = []
            missed = 0
            for pts in traces:
                core = [v for s, p, v in pts if s % interval == phase and 2250 <= p < 2750]
                if not core:
                    missed += 1
                else:
                    sub_meds.append(statistics.median(core))
            sub_med = statistics.median(sub_meds) if sub_meds else None
            phase_reports.append(
                {
                    "phase_s": phase,
                    "missed_passes": missed,
                    "core_median_kmh": round(sub_med, 2) if sub_med is not None else None,
                    "error_vs_1hz_kmh": round(sub_med - ref_med, 2) if sub_med is not None else None,
                }
            )
        results[f"{interval}s"] = phase_reports
    return {"reference_1hz_core_median_kmh": round(ref_med, 2), "trips": trips, "subsamples": results}


if __name__ == "__main__":
    print(json.dumps(simulate_subsampling(), indent=2))
