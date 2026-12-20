"""Stage F tests — corrupt media rejection, honest decoder flag, tracker math, calibration withholding."""

from __future__ import annotations

import math

from fastapi.testclient import TestClient

from app.modules.video.tracker import LineCrossingAccumulator


def _setup_video_job(client: TestClient) -> tuple[str, str]:
    pid = client.post("/api/v1/projects", json={"name": "Stage F Video", "mode": "FIELD"}).json()["id"]
    cor = client.post(
        f"/api/v1/projects/{pid}/corridors",
        json={"code": "C1", "name": "Road", "length_m": 2000},
    ).json()
    site = client.post(
        f"/api/v1/projects/{pid}/sites",
        json={"corridor_id": cor["id"], "code": "S1", "name": "Junction", "centre_m": 300, "feature_type": "T-junction"},
    ).json()
    job = client.post(
        f"/api/v1/projects/{pid}/video/jobs",
        json={"site_id": site["id"], "label": "Clip F", "source_mode": "video_file", "origin": "measured", "source": "tripod camera"},
    ).json()
    return pid, job["id"]


def test_corrupt_video_rejected_and_analyze_honestly_guarded(client: TestClient) -> None:
    from dataclasses import replace

    # Explicitly test header-only fallback when optional vision worker / PyAV decoder is absent.
    client.app.state.settings = replace(client.app.state.settings, vision_python=None)
    pid, jid = _setup_video_job(client)

    # Disguised non-video garbage rejected with 422
    bad = client.post(
        f"/api/v1/projects/{pid}/video/jobs/{jid}/upload",
        files={"file": ("fake.mp4", b"THIS IS DEFINITELY NOT AN MP4 VIDEO", "video/mp4")},
    )
    assert bad.status_code == 422

    # Tiny file rejected
    tiny = client.post(
        f"/api/v1/projects/{pid}/video/jobs/{jid}/upload",
        files={"file": ("tiny.mp4", b"1234", "video/mp4")},
    )
    assert tiny.status_code == 422

    # Recognized container header without PyAV decoder stays video_validated=False (honest!)
    up = client.post(
        f"/api/v1/projects/{pid}/video/jobs/{jid}/upload",
        files={"file": ("header.mp4", b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom", "video/mp4")},
    )
    assert up.status_code == 201
    assert up.json()["has_uploaded_video"] is True
    assert up.json()["video_validated"] is False
    assert up.json()["inference_completed"] is False

    # Add calibration, then attempt /analyze without weights/.venv-vision -> MUST fail loudly (422)
    cal = client.put(
        f"/api/v1/projects/{pid}/video/jobs/{jid}/calibration",
        json={
            "measured_distance_m": 20.0,
            "distance_error_m": 0.2,
            "combined_time_error_s": 0.04,
            "entry_line": [[0, 100], [300, 100]],
            "exit_line": [[0, 300], [300, 300]],
            "source": "steel tape",
        },
    )
    assert cal.status_code == 200

    analyze = client.post(f"/api/v1/projects/{pid}/video/jobs/{jid}/analyze")
    assert analyze.status_code == 422
    detail = client.get(f"/api/v1/projects/{pid}/video/jobs/{jid}").json()
    assert detail["inference_completed"] is False
    assert detail["result_provenance"] is None


def test_tracker_finite_line_interpolation_rejection_and_missing_calibration() -> None:
    acc = LineCrossingAccumulator(
        entry_line=((0.0, 100.0), (200.0, 100.0)),
        exit_line=((0.0, 200.0), (200.0, 200.0)),
    )
    # Track 1: clean crossing of y=100 at t=1000ms and y=200 at t=3000ms (500ms frame steps) -> elapsed=2.0s, d=20m => 36.0 km/h
    for t_ms, y2 in [(0.0, 50.0), (500.0, 75.0), (1000.0, 100.0), (1500.0, 125.0), (2000.0, 150.0), (2500.0, 175.0), (3000.0, 200.0), (3500.0, 225.0), (4000.0, 250.0)]:
        acc.observe(1, (80.0, y2 - 10.0, 120.0, y2), t_ms, "car")

    # Track 2: oscillating across entry line twice -> rejected
    acc.observe(2, (50.0, 80.0, 90.0, 90.0), 0.0, "motorcycle")
    acc.observe(2, (50.0, 105.0, 90.0, 115.0), 500.0, "motorcycle")
    acc.observe(2, (50.0, 80.0, 90.0, 90.0), 1000.0, "motorcycle")

    # Track 3: long frame gap (>1000ms) -> rejected
    acc.observe(3, (120.0, 80.0, 150.0, 90.0), 0.0, "bus")
    acc.observe(3, (120.0, 140.0, 150.0, 150.0), 1500.0, "bus")
    acc.observe(3, (120.0, 210.0, 150.0, 220.0), 2000.0, "bus")

    # Without calibration: speed withheld completely!
    uncal = acc.finalize(calibration=None)
    assert uncal["valid_count"] == 0
    assert uncal["accepted"] == []
    assert uncal["rejected_count"] == 3

    # With surveyed two-line calibration + uncertainty
    cal = {
        "measured_distance_m": 20.0,
        "distance_error_m": 0.2,
        "combined_time_error_s": 0.04,
    }
    res = acc.finalize(calibration=cal, target_kmh=40.0, require_uncertainty=True)
    assert res["valid_count"] == 1
    assert res["accepted"][0]["id"] == "T1"
    assert math.isclose(res["accepted"][0]["v_central_kmh"], 36.0, abs_tol=1e-6)
    assert res["result_provenance"] == "ai_pixel_inference"
    assert res["inference_completed"] is True
    reasons = {r["id"]: r["reason"] for r in res["rejected"]}
    assert reasons["T2"] == "oscillation"
    assert reasons["T3"] == "long_frame_gap"
