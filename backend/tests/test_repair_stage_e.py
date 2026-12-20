"""Stage E regression tests — summary-only journeys, idempotency, 10 m/s = 36 km/h, null speed."""

from __future__ import annotations

import math

from fastapi.testclient import TestClient


def test_journey_summary_only_idempotency_and_unit_conversion(client: TestClient) -> None:
    pid = client.post("/api/v1/projects", json={"name": "Journey E", "mode": "FIELD"}).json()["id"]
    payload = {
        "trip_token": "tok_e1",
        "consent_accepted": True,
        "consent_purpose": "aggregate corridor speed observation",
        "consent_version": "rs2-consent-v1",
        "consented_at": "2026-12-20T05:00:00Z",
        "retention_days": 14,
        "summary_only": True,
        "samples": [
            {"time_utc": "2026-12-20T05:00:00Z", "lat": None, "lon": None, "accuracy_m": 5.0, "speed_ms": 10.0, "segment_index": 0},
            {"time_utc": "2026-12-20T05:00:05Z", "lat": None, "lon": None, "accuracy_m": 6.0, "speed_ms": None, "segment_index": 0},
            {"time_utc": "2026-12-20T05:00:15Z", "lat": None, "lon": None, "accuracy_m": 6.0, "speed_ms": 15.0, "segment_index": 1, "gap_before": True},
        ],
    }
    r1 = client.post(f"/api/v1/projects/{pid}/journeys", json=payload, headers={"X-Request-Id": "jrn_req_001"})
    assert r1.status_code == 201
    s = r1.json()["summary"]
    assert s["speed_known_count"] == 2
    assert math.isclose(s["min_kmh"], 36.0, abs_tol=1e-6)
    assert math.isclose(s["max_kmh"], 54.0, abs_tol=1e-6)
    assert s["quality_flags"]["missing_speed"] == 1
    assert s["quality_flags"]["gap_breaks"] == 1
    assert s["coordinates_transferred"] is False

    # Retry identical save with same X-Request-Id -> idempotent replay, zero duplicate!
    r2 = client.post(f"/api/v1/projects/{pid}/journeys", json=payload, headers={"X-Request-Id": "jrn_req_001"})
    assert r2.status_code == 201
    assert r2.headers.get("X-Idempotent-Replay") == "true", "Expected X-Idempotent-Replay on journey retry"
    assert r2.json()["id"] == r1.json()["id"]
    assert len(client.get(f"/api/v1/projects/{pid}/journeys").json()["data"]) == 1
