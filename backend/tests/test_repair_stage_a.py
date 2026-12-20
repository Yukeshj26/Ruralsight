"""Stage A regression tests — reproduce before fixing."""

from __future__ import annotations

from fastapi.testclient import TestClient


def _seed_field_site(client: TestClient, name: str = "Repair Field A") -> tuple[str, str]:
    pid = client.post("/api/v1/projects", json={"name": name, "mode": "FIELD"}).json()["id"]
    cor = client.post(
        f"/api/v1/projects/{pid}/corridors",
        json={"code": "FC1", "name": "Pilot Link", "length_m": 4000, "origin": "measured", "source": "field"},
    ).json()
    site = client.post(
        f"/api/v1/projects/{pid}/sites",
        json={
            "corridor_id": cor["id"],
            "code": "S01",
            "name": "School Junction",
            "centre_m": 500,
            "feature_type": "school",
            "origin": "measured",
            "source": "field note",
        },
    ).json()
    return pid, site["id"]


def test_video_file_job_cannot_claim_ai_inference_from_manual_timing(client: TestClient) -> None:
    """Reproduces Stage A.4: video_file job + calibration + manual 20m/1.2s event returned inference_completed=true."""
    pid, sid = _seed_field_site(client)
    job = client.post(
        f"/api/v1/projects/{pid}/video/jobs",
        json={
            "site_id": sid,
            "label": "Unuploaded clip",
            "source_mode": "video_file",
            "origin": "measured",
            "source": "field camera",
        },
    ).json()
    jid = job["id"]
    cal = client.put(
        f"/api/v1/projects/{pid}/video/jobs/{jid}/calibration",
        json={
            "measured_distance_m": 20.0,
            "distance_error_m": 0.2,
            "combined_time_error_s": 0.04,
            "entry_line": [[0, 100], [200, 100]],
            "exit_line": [[0, 300], [200, 300]],
            "source": "tape measurement",
        },
    )
    assert cal.status_code == 200

    res = client.post(
        f"/api/v1/projects/{pid}/video/jobs/{jid}/timing-events",
        json={
            "d_m": 20.0,
            "distance_error_m": 0.2,
            "combined_time_error_s": 0.04,
            "target_kmh": None,
            "events": [{"id": "M1", "entry_ms": 0, "exit_ms": 1200}],
        },
    )
    # Manual timing events MUST be rejected on a pixel-only video_file job.
    assert res.status_code == 422, f"Expected 422, got {res.status_code}: {res.text}"

    detail = client.get(f"/api/v1/projects/{pid}/video/jobs/{jid}").json()
    assert detail["inference_completed"] is False
    assert detail["result_provenance"] is None


def test_video_job_target_defaults_none_and_consistent_provenance(client: TestClient) -> None:
    """Reproduces Stage A.2 & A.4: omitted target_kmh defaulted to 40.0; results lacked provenance flags."""
    pid, sid = _seed_field_site(client, "Repair Field B")
    created = client.post(
        f"/api/v1/projects/{pid}/video/jobs",
        json={
            "site_id": sid,
            "label": "Descriptive timing",
            "source_mode": "timing_only",
            "origin": "measured",
            "source": "manual stopwatch",
        },
    ).json()
    assert created["target_kmh"] is None
    assert created["result_provenance"] is None
    assert "model_available" in created
    assert created["inference_completed"] is False

    jid = created["id"]
    submitted = client.post(
        f"/api/v1/projects/{pid}/video/jobs/{jid}/timing-events",
        json={
            "d_m": 20.0,
            "distance_error_m": 0.2,
            "combined_time_error_s": 0.04,
            "events": [{"id": "T1", "entry_ms": 0, "exit_ms": 1800}],
        },
    )
    assert submitted.status_code == 200
    env_data = submitted.json()["data"]
    assert env_data["target_kmh"] is None
    assert env_data["accepted"][0]["classification"] == "descriptive_only"
    assert env_data["result_provenance"] == "manual_timing"

    detail = client.get(f"/api/v1/projects/{pid}/video/jobs/{jid}").json()
    listed = client.get(f"/api/v1/projects/{pid}/video/jobs").json()["data"][0]
    results = client.get(f"/api/v1/projects/{pid}/video/jobs/{jid}/results").json()["data"]
    for view in (detail, listed, results):
        assert view["result_provenance"] == "manual_timing"
        assert view["inference_completed"] is False
        assert "model_available" in view
        assert "calibration_valid" in view


def test_dashboard_separates_passages_journeys_and_gps_pings(client: TestClient) -> None:
    """Reproduces Stage A.5: dashboard summed manual timing passages + raw fleet GPS pings."""
    pid, sid = _seed_field_site(client, "Dashboard Separation")
    # 1 manual timing passage
    job = client.post(
        f"/api/v1/projects/{pid}/video/jobs",
        json={"site_id": sid, "label": "Manual 1", "source_mode": "timing_only", "origin": "measured", "source": "stopwatch"},
    ).json()
    assert client.post(
        f"/api/v1/projects/{pid}/video/jobs/{job['id']}/timing-events",
        json={
            "d_m": 20.0,
            "distance_error_m": 0.2,
            "combined_time_error_s": 0.04,
            "target_kmh": None,
            "events": [{"id": "T1", "entry_ms": 0, "exit_ms": 1500}],
        },
    ).status_code == 200

    # 2 raw bus GPS pings
    csv_body = (
        "ping_id,trip_token,time_utc,direction,chainage_m,speed_kmh,stop_distance_m,quality\n"
        "p1,tr1,2026-12-20T05:00:00Z,inbound,200,48,300,good\n"
        "p2,tr1,2026-12-20T05:00:20Z,inbound,500,42,300,good\n"
    )
    imp = client.post(
        f"/api/v1/projects/{pid}/fleet/imports/commit",
        json={"csv_content": csv_body, "source": "bus CSV", "speed_unit": "km/h"},
    )
    assert imp.status_code in (200, 201)

    # 1 consented phone journey
    jrn = client.post(
        f"/api/v1/projects/{pid}/journeys",
        json={
            "trip_token": "tok_j1",
            "consent_accepted": True,
            "consent_purpose": "speed study",
            "consented_at": "2026-12-20T05:00:00Z",
            "summary_only": False,
            "samples": [{"time_utc": "2026-12-20T05:00:00Z", "lat": 11.1, "lon": 78.6, "accuracy_m": 5.0, "speed_ms": 10.0}],
        },
    )
    assert jrn.status_code == 201

    # 1 reported finding awaiting review
    fnd = client.post(
        f"/api/v1/projects/{pid}/findings",
        json={"site_id": sid, "subject": "Hedge near curve", "category": "visibility", "origin": "measured", "source": "field"},
    )
    assert fnd.status_code == 201

    dash = client.get(f"/api/v1/projects/{pid}/dashboard").json()["data"]
    assert dash["findings_awaiting_review"] == 1
    assert dash["timed_vehicle_passages"]["count"] == 1
    assert dash["tracked_video_passages"]["count"] == 0
    assert dash["consented_journey_summaries"]["journey_count"] == 1
    assert dash["consented_journey_summaries"]["speed_known_sample_count"] == 1
    assert dash["fleet_gps_pings"]["good_ping_count"] == 2
    # Must NEVER add raw GPS pings to a vehicle passage count!
    assert dash["valid_vehicle_observations"] == 1
