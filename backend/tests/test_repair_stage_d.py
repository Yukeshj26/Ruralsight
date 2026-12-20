"""Stage D regression tests — proxy detection, project list scoping, and role-derived authority."""

from __future__ import annotations

import io
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image

from app.main import create_app

from .conftest import make_settings


def _png_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (32, 32), color=(40, 110, 60)).save(buf, format="PNG")
    return buf.getvalue()


def test_proxied_phone_treated_as_remote_and_role_enforced(tmp_path: Path) -> None:
    """Reproduces Stage D gaps: X-Forwarded-For bypassed loopback check, GET /projects leaked all projects, field_officer could confirm findings."""
    settings = make_settings(tmp_path)
    object.__setattr__(settings, "require_auth", True)
    with TestClient(create_app(settings)) as client:
        # Loopback console creates FIELD project + corridor + site
        pid = client.post("/api/v1/projects", json={"name": "Pilot Phone", "mode": "FIELD"}).json()["id"]
        cor = client.post(
            f"/api/v1/projects/{pid}/corridors",
            json={"code": "C1", "name": "Road", "length_m": 2000},
        ).json()
        site = client.post(
            f"/api/v1/projects/{pid}/sites",
            json={"corridor_id": cor["id"], "code": "S1", "name": "Turn", "centre_m": 300, "feature_type": "T-junction"},
        ).json()

        # Proxied request (simulating Caddy HTTPS proxy) MUST NOT be treated as loopback!
        proxy_hdr = {"X-Forwarded-For": "192.168.1.50", "X-Forwarded-Proto": "https"}
        assert client.get("/api/v1/projects", headers=proxy_hdr).status_code == 401
        assert client.post(
            "/api/v1/auth/pairing-codes",
            json={"project_id": pid, "role": "field_officer"},
            headers=proxy_hdr,
        ).status_code == 403

        # Issue pairing code for field_officer from loopback
        code_fo = client.post(
            "/api/v1/auth/pairing-codes",
            json={"project_id": pid, "role": "field_officer"},
        ).json()["code"]
        pair_fo = client.post("/api/v1/auth/pair", json={"code": code_fo}, headers=proxy_hdr)
        assert pair_fo.status_code == 200
        csrf_fo = pair_fo.json()["csrf_token"]
        sess_fo = pair_fo.json()["session_id"]
        # Ensure secure flag set behind HTTPS proxy
        assert "secure" in pair_fo.headers.get("set-cookie", "").lower()

        # Project list MUST only expose the paired project (no DEMO leak!).
        # Send the Secure cookie over https://testserver (matching real HTTPS proxy behavior).
        https_client = TestClient(client.app, base_url="https://testserver")
        https_client.cookies.update(client.cookies)
        proj_list = https_client.get("/api/v1/projects", headers=proxy_hdr)
        assert proj_list.status_code == 200
        assert [p["id"] for p in proj_list.json()] == [pid]

        # Field officer can submit an audit + multipart photo with CSRF token
        aud = https_client.post(
            f"/api/v1/projects/{pid}/sites/{site['id']}/audits",
            json={
                "observer_role": "forged_reviewer",
                "observed_at": "2026-12-20T05:00:00Z",
                "observation_point": "West edge",
                "conditions": "day",
                "origin": "measured",
                "create_finding_subject": "Bush blocking view",
            },
            headers={**proxy_hdr, "X-CSRF-Token": csrf_fo},
        )
        assert aud.status_code == 201
        # Observer role derived from session, not forged payload
        assert aud.json()["audit"]["observer_role"] == "field_officer"
        aid = aud.json()["audit"]["id"]
        fid = aud.json()["finding"]["id"]

        up = https_client.post(
            f"/api/v1/projects/{pid}/audits/{aid}/media",
            files={"file": ("ok.png", _png_bytes(), "image/png")},
            headers={**proxy_hdr, "X-CSRF-Token": csrf_fo, "X-Request-Id": "auth_med_1"},
        )
        assert up.status_code == 201

        # Field officer MUST NOT confirm findings (even if claiming reviewer_role in body)
        bad_confirm = https_client.post(
            f"/api/v1/projects/{pid}/findings/{fid}/review",
            json={"to_state": "confirmed", "reviewer_role": "district_engineer", "reason": "self approve"},
            headers={**proxy_hdr, "X-CSRF-Token": csrf_fo},
        )
        assert bad_confirm.status_code == 403

        # Revoke officer session -> 401
        client.post(f"/api/v1/auth/sessions/{sess_fo}/revoke")
        assert https_client.get(f"/api/v1/projects/{pid}/sites", headers=proxy_hdr).status_code == 401

        # Re-pair as reviewer -> can confirm finding and role comes from session
        code_rev = client.post(
            "/api/v1/auth/pairing-codes",
            json={"project_id": pid, "role": "reviewer"},
        ).json()["code"]
        pair_rev = https_client.post("/api/v1/auth/pair", json={"code": code_rev}, headers=proxy_hdr)
        csrf_rev = pair_rev.json()["csrf_token"]
        ok_confirm = https_client.post(
            f"/api/v1/projects/{pid}/findings/{fid}/review",
            json={"to_state": "confirmed", "reviewer_role": "spoofed_role", "reason": "verified on site"},
            headers={**proxy_hdr, "X-CSRF-Token": csrf_rev},
        )
        assert ok_confirm.status_code == 200
        assert ok_confirm.json()["reviewer_role"] == "reviewer"
