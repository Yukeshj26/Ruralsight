"""Stage C regression tests — retry-safe multipart media uploads and idempotency."""

from __future__ import annotations

import io

from fastapi.testclient import TestClient
from PIL import Image


def _make_png(color: tuple[int, int, int] = (80, 120, 90)) -> bytes:
    buf = io.BytesIO()
    img = Image.new("RGB", (64, 48), color=color)
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_media_upload_idempotent_replay_and_conflict(client: TestClient) -> None:
    """Reproduces Stage C.4: upload_audit_media ignored X-Request-Id, creating duplicates on retry."""
    pid = client.post("/api/v1/projects", json={"name": "Offline Photo Test", "mode": "FIELD"}).json()["id"]
    cor = client.post(
        f"/api/v1/projects/{pid}/corridors",
        json={"code": "C1", "name": "Main", "length_m": 2000, "origin": "measured", "source": "field"},
    ).json()
    site = client.post(
        f"/api/v1/projects/{pid}/sites",
        json={"corridor_id": cor["id"], "code": "S1", "name": "Gate", "centre_m": 100, "feature_type": "school"},
        headers={"X-Request-Id": "site_req_001"},
    ).json()
    # Replaying site with same X-Request-Id returns same site ID
    site_replay = client.post(
        f"/api/v1/projects/{pid}/sites",
        json={"corridor_id": cor["id"], "code": "S1", "name": "Gate", "centre_m": 100, "feature_type": "school"},
        headers={"X-Request-Id": "site_req_001"},
    )
    assert site_replay.json()["id"] == site["id"]
    assert site_replay.headers.get("X-Idempotent-Replay") == "true"

    aud = client.post(
        f"/api/v1/projects/{pid}/sites/{site['id']}/audits",
        json={
            "observer_role": "field_officer",
            "observed_at": "2026-12-20T05:00:00Z",
            "observation_point": "West shoulder",
            "conditions": "day",
            "origin": "measured",
            "create_finding_subject": "Blocked sightline",
        },
        headers={"X-Request-Id": "aud_req_001"},
    ).json()
    aid = aud["audit"]["id"]

    png_a = _make_png((80, 120, 90))
    up1 = client.post(
        f"/api/v1/projects/{pid}/audits/{aid}/media",
        files={"file": ("photo.png", png_a, "image/png")},
        data={"retention_days": "30"},
        headers={"X-Request-Id": "med_req_001"},
    )
    assert up1.status_code == 201
    mid1 = up1.json()["id"]

    # Retry identical upload with same X-Request-Id -> MUST replay same media ID, no duplicate!
    up2 = client.post(
        f"/api/v1/projects/{pid}/audits/{aid}/media",
        files={"file": ("photo.png", png_a, "image/png")},
        data={"retention_days": "30"},
        headers={"X-Request-Id": "med_req_001"},
    )
    assert up2.status_code == 201
    assert up2.headers.get("X-Idempotent-Replay") == "true", "Expected X-Idempotent-Replay on media retry"
    assert up2.json()["id"] == mid1

    detail = client.get(f"/api/v1/projects/{pid}/audits/{aid}").json()
    assert len(detail["media"]) == 1

    # Reusing same X-Request-Id with DIFFERENT bytes -> MUST return 409 Conflict!
    png_b = _make_png((200, 50, 40))
    conflict = client.post(
        f"/api/v1/projects/{pid}/audits/{aid}/media",
        files={"file": ("photo.png", png_b, "image/png")},
        data={"retention_days": "30"},
        headers={"X-Request-Id": "med_req_001"},
    )
    assert conflict.status_code == 409
