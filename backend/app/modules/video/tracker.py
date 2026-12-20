"""Pure-Python ephemeral track & finite-line crossing accumulator (no cv2 required)."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from app.modules.video.speed import evaluate_timing_events, interpolate_line_crossing_ms

# COCO class IDs mapped to RURAL-SIGHT vehicle categories; unsupported stay 'unknown'.
COCO_CLASS_MAP: dict[int, str] = {
    1: "bicycle",
    2: "car",
    3: "motorcycle",
    5: "bus",
    7: "truck",
}

MAX_FRAME_GAP_MS = 1000.0


@dataclass
class TrackState:
    ephemeral_id: str
    vehicle_class: str = "unknown"
    last_pt: tuple[float, float] | None = None
    last_pts_ms: float | None = None
    entry_ms: float | None = None
    exit_ms: float | None = None
    entry_count: int = 0
    exit_count: int = 0
    long_frame_gap: bool = False
    reversed_order: bool = False


@dataclass
class LineCrossingAccumulator:
    """Count each vehicle passage once using finite-line interpolation and PTS timestamps."""

    entry_line: tuple[tuple[float, float], tuple[float, float]]
    exit_line: tuple[tuple[float, float], tuple[float, float]]
    direction: str = "inbound"
    condition: str = "unknown"
    tracks: dict[str, TrackState] = field(default_factory=dict)

    def observe(
        self,
        raw_track_id: int | str,
        bbox_xyxy: tuple[float, float, float, float],
        pts_ms: float,
        vehicle_class: str = "unknown",
    ) -> None:
        tid = f"T{raw_track_id}"
        x1, _y1, x2, y2 = bbox_xyxy
        contact = ((x1 + x2) / 2.0, y2)
        st = self.tracks.get(tid)
        if st is None:
            st = TrackState(ephemeral_id=tid, vehicle_class=vehicle_class, last_pt=contact, last_pts_ms=pts_ms)
            self.tracks[tid] = st
            return
        if st.vehicle_class == "unknown" and vehicle_class != "unknown":
            st.vehicle_class = vehicle_class

        assert st.last_pt is not None and st.last_pts_ms is not None
        if pts_ms - st.last_pts_ms > MAX_FRAME_GAP_MS:
            st.long_frame_gap = True

        if pts_ms > st.last_pts_ms:
            en = interpolate_line_crossing_ms(st.last_pt, st.last_pts_ms, contact, pts_ms, self.entry_line[0], self.entry_line[1])
            ex = interpolate_line_crossing_ms(st.last_pt, st.last_pts_ms, contact, pts_ms, self.exit_line[0], self.exit_line[1])
            if en is not None:
                # Deduplicate exact-vertex crossings shared by two adjacent segments at the same timestamp.
                if st.entry_ms is None or abs(en - st.entry_ms) > 1e-3:
                    st.entry_count += 1
                    if st.entry_ms is None:
                        st.entry_ms = en
                if st.exit_ms is not None and st.entry_ms > st.exit_ms:
                    st.reversed_order = True
            if ex is not None:
                if st.exit_ms is None or abs(ex - st.exit_ms) > 1e-3:
                    st.exit_count += 1
                    if st.exit_ms is None:
                        st.exit_ms = ex
                if st.entry_ms is not None and ex < st.entry_ms:
                    st.reversed_order = True

        st.last_pt = contact
        st.last_pts_ms = pts_ms

    def to_events(self) -> list[dict[str, Any]]:
        events: list[dict[str, Any]] = []
        for st in self.tracks.values():
            if st.entry_count == 0 and st.exit_count == 0:
                continue
            ev: dict[str, Any] = {
                "id": st.ephemeral_id,
                "entry_ms": st.entry_ms,
                "exit_ms": st.exit_ms,
                "vehicle_class": st.vehicle_class,
                "condition": self.condition,
                "direction": self.direction,
            }
            if st.entry_count > 1 or st.exit_count > 1:
                ev["oscillation"] = True
            if st.long_frame_gap:
                ev["long_frame_gap"] = True
            if st.reversed_order:
                ev["reversed"] = True
            events.append(ev)
        return events

    def finalize(
        self,
        *,
        calibration: dict[str, Any] | None,
        target_kmh: float | None = None,
        require_uncertainty: bool = True,
    ) -> dict[str, Any]:
        events = self.to_events()
        if not calibration or calibration.get("measured_distance_m") is None:
            # Without independent two-line calibration + uncertainty, withhold speeds completely.
            return {
                "mode_label": "tracked counts only (uncalibrated — speed withheld)",
                "result_provenance": "ai_pixel_inference",
                "inference_completed": True,
                "input_count": len(events),
                "valid_count": 0,
                "rejected_count": len(events),
                "reject_reasons": {"missing_calibration": len(events)} if events else {},
                "accepted": [],
                "rejected": [{"id": e["id"], "reason": "missing_calibration"} for e in events],
                "summary": {
                    "median_kmh": None,
                    "p85_nearest_rank_kmh": None,
                    "conservative_share_range": None,
                    "denominator": 0,
                },
                "limitations": "Speed withheld because independent two-line calibration and uncertainty were not supplied.",
            }
        res = evaluate_timing_events(
            d_m=float(calibration["measured_distance_m"]),
            distance_error_m=calibration.get("distance_error_m"),
            combined_time_error_s=calibration.get("combined_time_error_s"),
            events=events,
            target_kmh=target_kmh,
            require_uncertainty=require_uncertainty,
        )
        res["mode_label"] = "local YOLO+ByteTrack pixel inference"
        res["result_provenance"] = "ai_pixel_inference"
        res["inference_completed"] = True
        return res
