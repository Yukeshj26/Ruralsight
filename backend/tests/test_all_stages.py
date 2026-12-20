"""Comprehensive acceptance tests covering stages 01–09, oracles and edge cases."""

from __future__ import annotations

import io
import itertools
import json
import math
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.config import PROJECT_ROOT
from app.db import utc_now
from app.domain.envelope import csv_safe_cell
from app.main import create_app
from app.modules.fleet.ingest import parse_fleet_csv
from app.modules.fleet.metrics import compute_fleet_summary, in_time_band_ist
from app.modules.geography.zones import (
    classify_zone,
    compute_corridor_zones,
    signed_distance_u,
)
from app.modules.planning.optimizer import PlanOption, solve_budget_plan, solve_camera_extension
from app.modules.projects.models import JobRecord
from app.modules.video.speed import evaluate_timing_events
from app.modules.visibility.projection import (
    Obstacle,
    SceneGeometry,
    solve_visibility,
    verify_side_by_ray_sampling,
)
from app.modules.visibility.scenarios import demo_scene_preset

from .conftest import make_settings


def _demo_id(client: TestClient) -> str:
    return client.get("/api/v1/projects").json()[0]["id"]


def _create_field(client: TestClient, name: str = "Field Pilot") -> str:
    return client.post("/api/v1/projects", json={"name": name, "mode": "FIELD"}).json()["id"]


# ---------- STAGE 01: idempotency, conflict, reset guard, job crash recovery ----------

def test_idempotency_replay_and_conflict(client: TestClient) -> None:
    hdr = {"X-Request-Id": "req-abc-1"}
    r1 = client.post("/api/v1/projects", json={"name": "Salem Block", "mode": "FIELD"}, headers=hdr)
    assert r1.status_code == 201
    # Identical retry replays without duplicate creation
    r2 = client.post("/api/v1/projects", json={"name": "Salem Block", "mode": "FIELD"}, headers=hdr)
    assert r2.status_code == 201
    assert r2.headers.get("X-Idempotent-Replay") == "true"
    assert r2.json()["id"] == r1.json()["id"]
    assert len(client.get("/api/v1/projects").json()) == 2
    # Same ID with modified payload -> 409 Conflict
    r3 = client.post("/api/v1/projects", json={"name": "Changed Name", "mode": "FIELD"}, headers=hdr)
    assert r3.status_code == 409
    assert r3.json()["error"]["code"] == "idempotency_conflict"


def test_field_reset_blocked_and_demo_reset_requires_confirm(client: TestClient) -> None:
    demo = _demo_id(client)
    field = _create_field(client)
    assert client.post(f"/api/v1/projects/{field}/reset-demo", json={"confirm": True}).status_code == 403
    assert client.post(f"/api/v1/projects/{demo}/reset-demo", json={"confirm": False}).status_code == 409
    res = client.post(f"/api/v1/projects/{demo}/reset-demo", json={"confirm": True})
    assert res.status_code == 200
    assert res.json()["data"]["seed_version"] == "rs2-demo-1"


def test_wrong_project_reference_returns_404(client: TestClient) -> None:
    demo = _demo_id(client)
    field = _create_field(client)
    v01 = client.get(f"/api/v1/projects/{demo}/sites").json()["data"][0]["id"]
    assert client.get(f"/api/v1/projects/{field}/sites/{v01}").status_code == 404


def test_interrupted_job_recovery_on_restart(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    app = create_app(settings)
    with TestClient(app) as client:
        demo = _demo_id(client)
        with app.state.db.session_scope() as session:
            now = utc_now()
            session.add(
                JobRecord(
                    id="job_stuck",
                    project_id=demo,
                    job_type="video_analysis",
                    status="running",
                    progress_pct=42,
                    params_json="{}",
                    attempts=1,
                    cancel_requested=False,
                    created_at=now,
                    started_at=now,
                    updated_at=now,
                )
            )
    # Restart app: running job must become interrupted, never completed!
    app2 = create_app(settings)
    with TestClient(app2) as client2:
        health = client2.get("/api/v1/health").json()
        assert health["interrupted_jobs_recovered"] == 1
        job = client2.get(f"/api/v1/projects/{demo}/jobs/job_stuck").json()
        assert job["status"] == "interrupted"


# ---------- STAGE 02: geography zones, half-open boundaries, imports, screening ----------

def test_zone_half_open_boundaries_both_directions_and_overlap() -> None:
    # Inbound: u = c - 2500
    assert classify_zone(signed_distance_u(1600, 2500, "inbound")) == "approach"   # u=-900
    assert classify_zone(signed_distance_u(2099.9, 2500, "inbound")) == "approach"
    assert classify_zone(signed_distance_u(2100, 2500, "inbound")) == "transition" # u=-400
    assert classify_zone(signed_distance_u(2250, 2500, "inbound")) == "core"       # u=-250
    assert classify_zone(signed_distance_u(2749.9, 2500, "inbound")) == "core"
    assert classify_zone(signed_distance_u(2750, 2500, "inbound")) == "outside"    # u=+250
    # Outbound: u = 2500 - c
    assert classify_zone(signed_distance_u(3400, 2500, "outbound")) == "approach"  # u=-900
    assert classify_zone(signed_distance_u(2900, 2500, "outbound")) == "transition" # u=-400
    # Clipping at 0 (full clip & partial clip) and overlapping villages
    sites = [
        {"id": "s1", "code": "A", "name": "Fully Clipped", "centre_m": 400},
        {"id": "s2", "code": "B", "name": "Partially Clipped", "centre_m": 600},
        {"id": "s3", "code": "C", "name": "Close Neighbor", "centre_m": 1000},
    ]
    z = compute_corridor_zones(sites, 12000, "inbound")
    assert z["site_zones"][0]["zones"]["approach"]["clipped"] is True
    assert z["site_zones"][0]["zones"]["approach"]["empty"] is True
    assert z["site_zones"][1]["zones"]["approach"]["clipped"] is True
    assert z["site_zones"][1]["zones"]["approach"]["start_m"] == 0.0
    assert z["site_zones"][1]["zones"]["approach"]["end_m"] == 200.0
    assert len(z["overlaps"]) >= 1


def test_import_preview_validation_commit_idempotent_and_rollback(client: TestClient) -> None:
    demo = _demo_id(client)
    cor_id = client.get(f"/api/v1/projects/{demo}/corridors").json()["data"][0]["id"]
    bad_csv = (
        "feature_type,label,chainage_m,lat,lon,crs,origin,source\n"
        "school,Good School,2450,,,LOCAL_CHAINAGE_M,assumed,field log\n"
        "school,Good School,2450,,,LOCAL_CHAINAGE_M,assumed,field log\n"
        "school,Bad Lat,2500,99.0,78.0,EPSG:4326,assumed,field log\n"
    )
    prev = client.post(
        f"/api/v1/projects/{demo}/imports/preview",
        json={"corridor_id": cor_id, "format": "csv", "content": bad_csv},
    ).json()["data"]
    assert prev["valid_count"] == 1
    assert prev["error_count"] == 2
    # Default commit blocks invalid rows
    assert client.post(f"/api/v1/projects/{demo}/imports/commit", json={"preview_id": prev["preview_id"]}).status_code == 422
    # Error CSV downloadable
    err_csv = client.get(f"/api/v1/projects/{demo}/imports/{prev['preview_id']}/errors").text
    assert "Bad Lat" in err_csv
    # Explicit partial commit succeeds, repeat is harmless
    c1 = client.post(f"/api/v1/projects/{demo}/imports/commit", json={"preview_id": prev["preview_id"], "allow_partial": True}).json()["data"]
    assert c1["inserted_count"] == 1
    c2 = client.post(f"/api/v1/projects/{demo}/imports/commit", json={"preview_id": prev["preview_id"], "allow_partial": True}).json()["data"]
    assert c2["already_committed"] is True


def test_screening_works_without_gps_and_preserves_legal_limit_guard(client: TestClient) -> None:
    field = _create_field(client)
    cor = client.post(
        f"/api/v1/projects/{field}/corridors",
        json={"code": "FC1", "name": "No-Limit Road", "length_m": 5000, "verified_speed_limit_kmh": 40},
    )
    # Missing source/direction/class/effective_at -> 422
    assert cor.status_code == 422
    cor_ok = client.post(
        f"/api/v1/projects/{field}/corridors",
        json={"code": "FC1", "name": "Rural Road", "length_m": 5000, "target_kmh": 40},
    )
    assert cor_ok.status_code == 201
    scr = client.get(f"/api/v1/projects/{field}/screening").json()["data"]
    assert any(g["gap_type"] == "verified_legal_limit_missing" for g in scr["needs_evidence"])


# ---------- STAGE 03: ClearCorner exact math + ray sampling + invalid bounds ----------

def test_clearcorner_exact_oracles_and_ray_verification() -> None:
    pickup = solve_visibility(demo_scene_preset("pickup"))
    assert math.isclose(pickup["right"]["uninterrupted_m"], 14.0, rel_tol=0, abs_tol=1e-12)
    market = solve_visibility(demo_scene_preset("market"))
    assert math.isclose(market["left"]["uninterrupted_m"], 22.0, rel_tol=0, abs_tol=1e-12)
    hedge_only = solve_visibility(
        SceneGeometry(obstacles=(Obstacle(id="hedge", side="right", x_min=5, x_max=8, y_min=0.3, y_max=1.4),))
    )
    assert math.isclose(hedge_only["right"]["uninterrupted_m"], 25.0, abs_tol=1e-12)
    moved = solve_visibility(demo_scene_preset("bus_moved", 22.0))
    assert math.isclose(moved["right"]["uninterrupted_m"], 25.0, abs_tol=1e-12)
    moved_no_hedge = solve_visibility(
        SceneGeometry(obstacles=(Obstacle(id="bus", side="right", x_min=22, x_max=32, y_min=2, y_max=4.5),))
    )
    assert math.isclose(moved_no_hedge["right"]["uninterrupted_m"], 154.0 / 4.5, abs_tol=1e-12)
    open_sc = solve_visibility(demo_scene_preset("open"))
    assert open_sc["left"]["uninterrupted_m"] == 40.0
    assert open_sc["right"]["uninterrupted_m"] == 40.0

    # Independent ray/rectangle verification on sampled points along right lane
    pts = [1.0, 10.0, 13.9, 14.1, 20.0, 26.0, 39.5]
    ray_res = verify_side_by_ray_sampling(demo_scene_preset("pickup"), "right", pts)
    for row in ray_res:
        expected_blocked = row["d_m"] >= 14.0
        assert row["blocked"] == expected_blocked, row


def test_clearcorner_rejects_bad_geometry_and_handles_alternate_input(client: TestClient) -> None:
    demo = _demo_id(client)
    # Intersecting observer (y_min <= 0)
    bad = client.post(
        f"/api/v1/projects/{demo}/visibility/solve",
        json={"obstacles": [{"id": "o1", "side": "right", "bounds": [2, 5, -1, 1]}]},
    )
    assert bad.status_code == 422
    # Straddling lane (y_max > 7 on right lane)
    bad2 = client.post(
        f"/api/v1/projects/{demo}/visibility/solve",
        json={"obstacles": [{"id": "o2", "side": "right", "bounds": [2, 5, 4, 8]}]},
    )
    assert bad2.status_code == 422
    # Alternate input: bus at x=18 -> 18 * 7 / 4.5 = 28.0 m
    alt = client.post(
        f"/api/v1/projects/{demo}/visibility/solve",
        json={"obstacles": [{"id": "bus", "side": "right", "bounds": [18, 28, 2, 4.5]}]},
    ).json()["data"]
    assert math.isclose(alt["right"]["uninterrupted_m"], 28.0, abs_tol=1e-12)


# ---------- STAGE 04: offline packets, daylight->night unknown, media redaction, finding lifecycle ----------

def test_offline_packet_idempotency_conflict_and_finding_review(client: TestClient) -> None:
    demo = _demo_id(client)
    pkt = {
        "schema_version": "rs2-field-packet-1",
        "survey_id": "srv_test_001",
        "site_code": "V01",
        "direction": "inbound",
        "observer_role": "panchayat_reviewer",
        "observed_at": "2026-12-19T09:00:00+05:30",
        "observation_point": "West shoulder",
        "conditions": "day",
        "people_exposed": ["schoolchildren"],
        "subject": "Hedge encroaching corner view",
        "checklist": {"visibility": "defective", "lighting": "not_assessed"},
        "night_visibility": "adequate",  # daylight visit MUST force unknown!
        "notes": "Measured later",
    }
    r1 = client.post(f"/api/v1/projects/{demo}/audits/packets/commit", json={"packet": pkt})
    assert r1.status_code == 200
    assert r1.json()["audit"]["night_visibility"] == "unknown"
    fid = r1.json()["finding"]["id"]
    # Identical retry
    r2 = client.post(f"/api/v1/projects/{demo}/audits/packets/commit", json={"packet": pkt})
    assert r2.status_code == 200
    assert r2.json()["idempotent_replay"] is True
    # Changed copy with same ID -> 409
    pkt_changed = dict(pkt, notes="Tampered payload")
    assert client.post(f"/api/v1/projects/{demo}/audits/packets/commit", json={"packet": pkt_changed}).status_code == 409
    # Raw media inside packet rejected
    pkt_media = dict(pkt, survey_id="srv_media", raw_media="data:image/jpeg;base64,abc")
    assert client.post(f"/api/v1/projects/{demo}/audits/packets/commit", json={"packet": pkt_media}).status_code == 422
    # Reject without reason -> 422; with reason -> rejected
    assert client.post(f"/api/v1/projects/{demo}/findings/{fid}/review", json={"to_state": "rejected", "reviewer_role": "eng"}).status_code == 422
    rej = client.post(f"/api/v1/projects/{demo}/findings/{fid}/review", json={"to_state": "rejected", "reviewer_role": "eng", "reason": "Duplicate of F01"})
    assert rej.status_code == 200 and rej.json()["state"] == "rejected"
    hist = client.get(f"/api/v1/projects/{demo}/findings/{fid}/history").json()["data"]
    assert len(hist) == 2


def test_media_upload_mime_sniff_and_delete(client: TestClient) -> None:
    demo = _demo_id(client)
    site_id = client.get(f"/api/v1/projects/{demo}/sites").json()["data"][0]["id"]
    aud = client.post(
        f"/api/v1/projects/{demo}/sites/{site_id}/audits",
        json={"observer_role": "officer", "observed_at": "2026-12-19T10:00:00Z", "observation_point": "corner", "conditions": "day"},
    ).json()["audit"]
    # Fake JPEG rejected
    bad = client.post(
        f"/api/v1/projects/{demo}/audits/{aud['id']}/media",
        files={"file": ("evil.jpg", b"not an image at all", "image/jpeg")},
    )
    assert bad.status_code == 422
    # Valid PNG accepted & redacted preview returned
    buf = io.BytesIO()
    Image.new("RGB", (64, 64), (100, 140, 100)).save(buf, format="PNG")
    ok = client.post(
        f"/api/v1/projects/{demo}/audits/{aud['id']}/media",
        files={"file": ("../../traversal.png", buf.getvalue(), "image/png")},
    )
    assert ok.status_code == 201
    mid = ok.json()["id"]
    prev = client.get(ok.json()["preview_url"])
    assert prev.status_code == 200 and prev.headers["content-type"] == "image/jpeg"
    assert client.delete(f"/api/v1/projects/{demo}/media/{mid}").json()["deleted"] is True


# ---------- STAGE 05: Timing arithmetic ----------

def test_timing_events_oracle_and_edge_cases() -> None:
    case = json.loads((PROJECT_ROOT / "fixtures" / "case.json").read_text(encoding="utf-8"))
    tm = case["timing"]
    res = evaluate_timing_events(
        d_m=tm["d_m"], distance_error_m=tm["distance_error_m"], combined_time_error_s=tm["combined_time_error_s"],
        events=tm["events"], target_kmh=40.0,
    )
    assert [a["v_central_kmh"] for a in res["accepted"]] == [60.0, 40.0, 30.0]
    assert [a["classification"] for a in res["accepted"]] == ["above", "uncertain", "at_or_below"]
    assert res["rejected_count"] == 2
    assert res["summary"]["conservative_share_range"] == [1 / 3, 2 / 3]
    # Duplicate track rejected + FIELD missing uncertainty rejected
    dup = evaluate_timing_events(
        d_m=20, distance_error_m=0.2, combined_time_error_s=0.04,
        events=[{"id": "X", "entry_ms": 0, "exit_ms": 1000}, {"id": "X", "entry_ms": 2000, "exit_ms": 3000}],
    )
    assert dup["rejected_count"] == 1
    with pytest.raises(ValueError, match="FIELD"):
        evaluate_timing_events(d_m=20, distance_error_m=None, combined_time_error_s=None, events=[], require_uncertainty=True)


# ---------- STAGE 06: Fleet CSV & dwell & midnight band ----------

def test_fleet_csv_oracle_and_zero_denom_and_midnight_band() -> None:
    csv_text = (PROJECT_ROOT / "fixtures" / "fleet.csv").read_text(encoding="utf-8")
    parsed = parse_fleet_csv(csv_text, speed_unit="km/h", corridor_length_m=12000.0)
    assert parsed["exclusion_counts"]["duplicate_ping_id"] == 1
    assert parsed["exclusion_counts"]["poor_quality"] == 1
    res = compute_fleet_summary(parsed["pings"], site_centre_m=2500.0, target_kmh=40.0, trip_minimum=20)
    f = res["filtered"]
    assert f["matched_trips"] == 3
    assert f["approach_median_kmh"] == 60.0
    assert f["core_median_kmh"] == 45.0
    assert f["gap_kmh"] == 15.0
    assert math.isclose(f["raw_share_above_target"], 2 / 3, abs_tol=1e-12)
    assert math.isclose(f["weighted_share_above_target"], 7 / 9, abs_tol=1e-12)
    assert f["insufficient"] is True
    assert f["bootstrap_ci"] is None
    # Unfiltered keeps p07 (speed=2 at stop)
    assert res["unfiltered"]["dwell_filtered_count"] == 0
    assert f["dwell_filtered_count"] == 1
    # Zero denominator weighted share check
    zero_res = compute_fleet_summary(
        [
            {"ping_id": "a", "trip_token": "t1", "time_utc": "2026-01-05T02:00:00Z", "direction": "inbound", "chainage_m": 1900, "speed_kmh": 0, "stop_distance_m": 500, "quality": "good"},
            {"ping_id": "b", "trip_token": "t1", "time_utc": "2026-01-05T02:00:30Z", "direction": "inbound", "chainage_m": 2400, "speed_kmh": 0, "stop_distance_m": 500, "quality": "good"},
        ],
        site_centre_m=2500.0, target_kmh=40.0,
    )
    assert zero_res["filtered"]["zero_weight_denominator"] is True
    assert zero_res["filtered"]["weighted_share_above_target"] is None
    # Midnight crossing band 22:00 - 02:00 IST (16:30Z -> 20:30Z)
    assert in_time_band_ist("2026-01-05T17:30:00Z", 22, 2) is True  # 23:00 IST
    assert in_time_band_ist("2026-01-05T19:30:00Z", 22, 2) is True  # 01:00 IST
    assert in_time_band_ist("2026-01-05T05:00:00Z", 22, 2) is False # 10:30 IST


# ---------- STAGE 07: Budget optimizer & branch-and-bound agreement & camera extension ----------

def test_budget_optimizer_and_camera_oracles() -> None:
    case = json.loads((PROJECT_ROOT / "fixtures" / "case.json").read_text(encoding="utf-8"))
    opts = [
        PlanOption(id=o["id"], site=o["site"], name=o["name"], upfront_inr=o["upfront"], annual_inr=o["annual"], low_points=o["low"], high_points=o["high"])
        for o in case["planner"]["options"]
    ]
    assert solve_budget_plan(options=opts, budget_inr=50000, mandatory_sites=["V01"])["selected_ids"] == ["C", "D"]
    assert solve_budget_plan(options=opts, budget_inr=40000, mandatory_sites=["V01"])["selected_ids"] == ["C", "E"]
    inf = solve_budget_plan(options=opts, budget_inr=14999, mandatory_sites=["V01"])
    assert inf["status"] == "infeasible" and inf["minimum_extra_inr"] == 1
    # Exhaustive vs Branch-and-Bound agreement
    bnb = solve_budget_plan(options=opts, budget_inr=50000, mandatory_sites=["V01"], max_enumeration_states=1)
    assert bnb["selected_ids"] == ["C", "D"]
    assert bnb["low_points_total"] == 18
    # Unconfirmed price routed to review (never costed at 0!)
    unp = opts + [PlanOption(id="U", site="V02", name="Unpriced", upfront_inr=0, annual_inr=0, low_points=99, high_points=99, price_confirmed=False)]
    unp_res = solve_budget_plan(options=unp, budget_inr=50000, mandatory_sites=["V01"])
    assert len(unp_res["needs_review"]) == 1 and "U" not in unp_res["selected_ids"]
    # Camera extension oracles
    cam = case["camera_extension"]
    rob = solve_camera_extension(sites=cam["sites"], count=3, pair_weights=cam["pair_weights"], dry=cam["dry"], stress=cam["stress"])
    assert rob["selected"]["sites"] == "CDE"
    assert math.isclose(rob["selected"]["stress_score"], 27.20, abs_tol=1e-12)
    req = solve_camera_extension(sites=cam["sites"], count=3, pair_weights=cam["pair_weights"], dry=cam["dry"], stress=cam["stress"], required_pair="AB")
    assert req["selected"]["sites"] == "ABC"
    assert math.isclose(req["selected"]["dry_score"], 48.60, abs_tol=1e-12)
    assert math.isclose(req["selected"]["stress_score"], 17.2375, abs_tol=1e-12)


# ---------- STAGE 08 & 09: live demo-checks oracle, redaction, formula-injection CSV ----------

def test_demo_checks_live_oracle_and_guards(tmp_path: Path) -> None:
    s_on = make_settings(tmp_path / "on", enable_demo_checks=True)
    with TestClient(create_app(s_on)) as client:
        demo = _demo_id(client)
        field = _create_field(client)
        # FIELD rejects demo-checks
        assert client.get(f"/api/v1/projects/{field}/demo-checks").status_code == 403
        # DEMO returns exact live computed oracle values
        actual = client.get(f"/api/v1/projects/{demo}/demo-checks").json()
        assert math.isclose(actual["market_left_m"], 22.0, abs_tol=1e-12)
        assert math.isclose(actual["pickup_right_m"], 14.0, abs_tol=1e-12)
        assert math.isclose(actual["moved_right_m"], 25.0, abs_tol=1e-12)
        assert math.isclose(actual["moved_without_hedge_right_m"], 154.0 / 4.5, abs_tol=1e-12)
        assert actual["timing_kmh"] == [60.0, 40.0, 30.0]
        assert actual["timing_rejected"] == 2
        assert actual["fleet_trips"] == 3
        assert math.isclose(actual["gap_kmh"], 15.0, abs_tol=1e-12)
        assert math.isclose(actual["raw_share"], 2 / 3, abs_tol=1e-12)
        assert math.isclose(actual["weighted_share"], 7 / 9, abs_tol=1e-12)
        assert actual["insufficient"] is True
        assert actual["plan_50000"] == ["C", "D"]
        assert actual["plan_40000"] == ["C", "E"]
        assert actual["minimum_extra_inr"] == 1
        assert math.isclose(actual["adjusted_pp"], -10.0, abs_tol=1e-12)
        assert actual["robust_sites"] == "CDE"
        assert actual["required_sites"] == "ABC"

        # Reports redaction & CSV formula-injection neutralization
        rep = client.get(f"/api/v1/projects/{demo}/reports/export.json").json()
        assert "SYNTHETIC EXAMPLE" in rep["project"]["synthetic_notice"]
        assert "trip_token" not in json.dumps(rep)
        csv_rep = client.get(f"/api/v1/projects/{demo}/reports/export.csv").text
        assert "SYNTHETIC EXAMPLE" in csv_rep
        assert csv_safe_cell("=HYPERLINK('bad')") == "'=HYPERLINK('bad')"
        assert csv_safe_cell(42) == 42

    # Disabling demo-checks hides the route cleanly without breaking the app
    s_off = make_settings(tmp_path / "off", enable_demo_checks=False)
    with TestClient(create_app(s_off)) as client_off:
        demo_off = _demo_id(client_off)
        assert client_off.get("/api/v1/health").status_code == 200
        assert client_off.get(f"/api/v1/projects/{demo_off}/demo-checks").status_code == 404
