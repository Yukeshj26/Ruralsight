"""Tests for Phase 2 FIELD mode: GPS tagging, audit X-Request-Id sync dedupe, DB dashboard & isolation."""

from __future__ import annotations

import io
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image

from app.main import create_app

from .conftest import make_settings


def test_empty_field_dashboard_and_demo_isolation(client: TestClient) -> None:
    field_id = client.post("/api/v1/projects", json={"name": "Live District", "mode": "FIELD"}).json()["id"]
    dash = client.get(f"/api/v1/projects/{field_id}/dashboard").json()["data"]
    assert dash["mode"] == "FIELD"
    assert dash["total_corridors"] == 0
    assert dash["total_sites"] == 0
    assert dash["sites_with_gps"] == 0
    assert dash["total_surveyed_locations"] == 0
    assert dash["verified_hazards"] == 0
    assert dash["pending_inspections"] == 0
    assert dash["visibility_issues"] == 0
    assert dash["valid_vehicle_observations"] == 0
    assert dash["available_budget_inr"] is None
    assert dash["completed_follow_ups"] == 0
    assert dash["speed_distributions"]["video_timing_only"]["count"] == 0
    assert dash["speed_distributions"]["bus_gps_only"]["count"] == 0
    # DEMO dashboard remains populated separately
    demo_id = client.get("/api/v1/projects").json()[0]["id"]
    demo_dash = client.get(f"/api/v1/projects/{demo_id}/dashboard").json()["data"]
    assert demo_dash["total_sites"] == 3
    assert demo_dash["verified_hazards"] == 3


def test_field_gps_site_audit_dedupe_photo_and_persistence(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    with TestClient(create_app(settings)) as client:
        field_id = client.post("/api/v1/projects", json={"name": "Thanjavur Field", "mode": "FIELD"}).json()["id"]
        cor = client.post(
            f"/api/v1/projects/{field_id}/corridors",
            json={"code": "SH99", "name": "Real Pilot Road", "length_m": 4000, "origin": "measured", "source": "field"},
        ).json()
        site = client.post(
            f"/api/v1/projects/{field_id}/sites",
            json={
                "corridor_id": cor["id"],
                "code": "J01",
                "name": "East School T-Junction",
                "centre_m": 1200,
                "feature_type": "T-junction",
                "users": ["schoolchildren"],
                "lat": 10.7870,
                "lon": 79.1378,
                "accuracy_m": 6.4,
                "crs": "EPSG:4326",
                "origin": "measured",
                "source": "browser GPS",
            },
        ).json()
        assert site["lat"] == 10.7870 and site["accuracy_m"] == 6.4

        # Offline sync retry with identical X-Request-Id must NOT duplicate audit or finding
        audit_payload = {
            "direction": "inbound",
            "observer_role": "field_officer",
            "observed_at": "2026-12-20T05:00:00Z",
            "observation_point": "West shoulder",
            "conditions": "day",
            "checklist": {"visibility": "defective", "signs": "absent", "crossing_access": "defective"},
            "lat": 10.7871,
            "lon": 79.1379,
            "gps_accuracy_m": 5.2,
            "location_source": "device_gps",
            "category": "visibility",
            "create_finding_subject": "Bus bay encroaching sight line",
        }
        r1 = client.post(
            f"/api/v1/projects/{field_id}/sites/{site['id']}/audits",
            json=audit_payload,
            headers={"X-Request-Id": "sync-req-100"},
        )
        assert r1.status_code == 201
        assert r1.json()["audit"]["lat"] == 10.7871
        assert r1.json()["audit"]["night_visibility"] == "unknown"
        fid = r1.json()["finding"]["id"]

        r2 = client.post(
            f"/api/v1/projects/{field_id}/sites/{site['id']}/audits",
            json=audit_payload,
            headers={"X-Request-Id": "sync-req-100"},
        )
        assert r2.status_code == 201
        assert r2.headers.get("X-Idempotent-Replay") == "true"
        assert r2.json()["audit"]["id"] == r1.json()["audit"]["id"]

        # Same X-Request-Id with changed payload -> 409 Conflict
        changed = dict(audit_payload, notes="Different observation")
        r3 = client.post(
            f"/api/v1/projects/{field_id}/sites/{site['id']}/audits",
            json=changed,
            headers={"X-Request-Id": "sync-req-100"},
        )
        assert r3.status_code == 409

        # Upload real PNG image
        buf = io.BytesIO()
        Image.new("RGB", (48, 48), (78, 122, 84)).save(buf, format="PNG")
        up = client.post(
            f"/api/v1/projects/{field_id}/audits/{r1.json()['audit']['id']}/media",
            files={"file": ("field.png", buf.getvalue(), "image/png")},
        )
        assert up.status_code == 201

        # Confirm finding -> dashboard updates immediately
        client.post(
            f"/api/v1/projects/{field_id}/findings/{fid}/review",
            json={"to_state": "confirmed", "reviewer_role": "district_engineer", "reason": "Verified on site"},
        )
        dash = client.get(f"/api/v1/projects/{field_id}/dashboard").json()["data"]
        assert dash["total_sites"] == 1
        assert dash["sites_with_gps"] == 1
        assert dash["total_surveyed_locations"] == 1
        assert dash["verified_hazards"] == 1
        assert dash["visibility_issues"] == 1
        assert dash["pending_inspections"] == 0

    # Restart server: all FIELD records persist cleanly
    with TestClient(create_app(settings)) as client2:
        dash2 = client2.get(f"/api/v1/projects/{field_id}/dashboard").json()["data"]
        assert dash2["total_surveyed_locations"] == 1
        assert dash2["verified_hazards"] == 1
