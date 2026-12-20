"""Automated exit checks for Stages 1-5 of real field data integration."""

from __future__ import annotations

import math
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import create_app

from .conftest import make_settings


def test_stage1_and_stage2_site_without_gps_and_manual_pin_rule(client: TestClient) -> None:
    fid = client.post("/api/v1/projects", json={"name": "Salem Real", "mode": "FIELD"}).json()["id"]
    # FIELD rejects demo-checks and reset-demo
    assert client.get(f"/api/v1/projects/{fid}/demo-checks").status_code == 403
    assert client.post(f"/api/v1/projects/{fid}/reset-demo", json={"confirm": True}).status_code == 403

    cor = client.post(
        f"/api/v1/projects/{fid}/corridors",
        json={"code": "MDR1", "name": "Village Link", "length_m": 6000, "origin": "measured", "source": "field"},
    ).json()

    # Save without location (awaiting confirmation)
    s_unloc = client.post(
        f"/api/v1/projects/{fid}/sites",
        json={
            "corridor_id": cor["id"],
            "code": "U01",
            "name": "Unlocated Crossing",
            "centre_m": 500,
            "feature_type": "school",
            "village": "Example Village",
            "district": "Salem",
            "road_name": "MDR-1",
            "origin": "measured",
            "source": "field note",
        },
    ).json()
    assert s_unloc["lat"] is None
    assert s_unloc["location_status"] == "awaiting_confirmation"
    assert s_unloc["accuracy_m"] is None

    # Phone fix at (11.664, 78.146) ±7.5m, officer moves pin to (11.665, 78.147):
    # MUST mark manual_adjusted_pin and NOT transfer phone GPS accuracy!
    s_adj = client.post(
        f"/api/v1/projects/{fid}/sites",
        json={
            "corridor_id": cor["id"],
            "code": "J02",
            "name": "Adjusted Pin Junction",
            "centre_m": 1500,
            "feature_type": "T-junction",
            "lat": 11.665,
            "lon": 78.147,
            "accuracy_m": 7.5,
            "phone_fix_lat": 11.664,
            "phone_fix_lon": 78.146,
            "phone_fix_accuracy_m": 7.5,
            "phone_fix_at": "2026-12-20T05:10:00Z",
            "crs": "EPSG:4326",
            "origin": "measured",
            "source": "browser GPS adjusted",
        },
    ).json()
    assert s_adj["location_source"] == "manual_adjusted_pin"
    assert s_adj["accuracy_m"] is None
    assert s_adj["phone_fix_accuracy_m"] == 7.5


def test_stage3_pairing_auth_csrf_project_scope_and_revoke(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    object.__setattr__(settings, "require_auth", True)
    with TestClient(create_app(settings)) as client:
        p1 = client.post("/api/v1/projects", json={"name": "Field A", "mode": "FIELD"}).json()["id"]
        p2 = client.post("/api/v1/projects", json={"name": "Field B", "mode": "FIELD"}).json()["id"]

        pair_issue = client.post("/api/v1/auth/pairing-codes", json={"project_id": p1, "role": "field_officer"})
        assert pair_issue.status_code == 200
        code = pair_issue.json()["code"]

        # Redeem once
        redeem = client.post("/api/v1/auth/pair", json={"code": code})
        assert redeem.status_code == 200
        csrf = redeem.json()["csrf_token"]
        sess_id = redeem.json()["session_id"]

        # Reusing single-use pairing code fails
        assert client.post("/api/v1/auth/pair", json={"code": code}).status_code == 403

        # Cross-project access blocked (403)
        assert client.get(f"/api/v1/projects/{p2}/sites").status_code == 403

        # State change without CSRF header blocked (403)
        assert client.post(
            f"/api/v1/projects/{p1}/corridors",
            json={"code": "C1", "name": "R", "length_m": 1000},
        ).status_code == 403

        # With CSRF header succeeds
        ok = client.post(
            f"/api/v1/projects/{p1}/corridors",
            json={"code": "C1", "name": "Authorized Road", "length_m": 1000},
            headers={"X-CSRF-Token": csrf},
        )
        assert ok.status_code == 201

        # Revoke session -> 401
        assert client.post(f"/api/v1/auth/sessions/{sess_id}/revoke").status_code == 200
        assert client.get(f"/api/v1/projects/{p1}/sites").status_code == 401


def test_stage4_consented_journey_conversion_null_and_pause(client: TestClient) -> None:
    fid = client.post("/api/v1/projects", json={"name": "Journey Project", "mode": "FIELD"}).json()["id"]
    # Missing consent rejected
    bad = client.post(
        f"/api/v1/projects/{fid}/journeys",
        json={
            "trip_token": "tok_1234",
            "consent_accepted": False,
            "consent_purpose": "speed study",
            "consented_at": "2026-12-20T05:00:00Z",
            "samples": [],
        },
    )
    assert bad.status_code == 422

    # 10 m/s -> 36 km/h, null stays unknown, paused excluded
    ok = client.post(
        f"/api/v1/projects/{fid}/journeys",
        json={
            "trip_token": "tok_1234",
            "consent_accepted": True,
            "consent_purpose": "Consented corridor speed observation",
            "consent_version": "rs2-consent-v1",
            "consented_at": "2026-12-20T05:00:00Z",
            "summary_only": False,
            "samples": [
                {"time_utc": "2026-12-20T05:00:00Z", "lat": 11.1, "lon": 78.6, "accuracy_m": 5.0, "speed_ms": 10.0},
                {"time_utc": "2026-12-20T05:00:05Z", "lat": 11.101, "lon": 78.6, "accuracy_m": 6.0, "speed_ms": None},
                {"time_utc": "2026-12-20T05:00:10Z", "lat": 11.102, "lon": 78.6, "accuracy_m": 6.0, "speed_ms": 20.0, "paused": True},
            ],
        },
    )
    assert ok.status_code == 201
    s = ok.json()["summary"]
    assert s["speed_known_count"] == 1
    assert math.isclose(s["median_kmh"], 36.0, abs_tol=1e-6)
    assert s["quality_flags"]["missing_speed"] == 1
    assert s["quality_flags"]["paused_excluded"] == 1

    # Delete works
    jid = ok.json()["id"]
    assert client.delete(f"/api/v1/projects/{fid}/journeys/{jid}").json()["deleted"] is True


def test_stage5_video_upload_validation_independent_flags_and_cleanup(client: TestClient) -> None:
    from dataclasses import replace

    # Explicitly simulate an environment without the optional vision worker / weights.
    client.app.state.settings = replace(client.app.state.settings, vision_python=None)
    fid = client.post("/api/v1/projects", json={"name": "Video Field", "mode": "FIELD"}).json()["id"]
    cor = client.post(
        f"/api/v1/projects/{fid}/corridors",
        json={"code": "V1", "name": "Road", "length_m": 2000},
    ).json()
    site = client.post(
        f"/api/v1/projects/{fid}/sites",
        json={"corridor_id": cor["id"], "code": "S1", "name": "Cross", "centre_m": 500, "feature_type": "T-junction"},
    ).json()
    job = client.post(
        f"/api/v1/projects/{fid}/video/jobs",
        json={"site_id": site["id"], "label": "Morning clip", "source_mode": "video_file", "origin": "measured"},
    ).json()

    # Disallowed extension rejected
    assert client.post(
        f"/api/v1/projects/{fid}/video/jobs/{job['id']}/upload",
        files={"file": ("bad.exe", b"mz", "application/octet-stream")},
    ).status_code == 422

    # Valid .mp4 saved outside web/dist with honest flags
    up = client.post(
        f"/api/v1/projects/{fid}/video/jobs/{job['id']}/upload",
        files={"file": ("clip.mp4", b"\x00\x00\x00\x18ftypmp42", "video/mp4")},
    )
    assert up.status_code == 201
    body = up.json()
    assert body["has_uploaded_video"] is True
    assert body["model_available"] is False
    assert body["inference_completed"] is False
    assert body["calibration_valid"] is False
    assert body["status"] == "weights_unavailable"

    # Delete removes job cleanly
    assert client.delete(f"/api/v1/projects/{fid}/video/jobs/{job['id']}").json()["deleted"] is True
