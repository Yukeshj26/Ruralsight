"""Idempotent demo workspace seeder reading fixtures/case.json and fixtures/fleet.csv."""

from __future__ import annotations

import json
from pathlib import Path

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.db import utc_now
from app.domain.jobs import record_evidence
from app.domain.types import SEED_VERSION
from app.modules.audits.models import Audit, AuditMedia, AuditPacket, Finding, FindingHistory
from app.modules.evaluation.comparisons import compute_binary_adjusted_change
from app.modules.evaluation.models import EvaluationComparison, FollowUp, WorkOrder
from app.modules.fleet.ingest import parse_fleet_csv
from app.modules.fleet.models import FleetImport, FleetPing, FleetSummaryImport
from app.modules.geography.models import Corridor, CorridorFeature, ImportPreview, Site
from app.modules.geography.zones import ZoneSpec, classify_zone, signed_distance_u
from app.modules.planning.models import PlannerOption, PlannerPlan
from app.modules.projects.models import EventLog, EvidenceRecord, JobRecord, Project, RevisionLog
from app.modules.video.models import VideoJob
from app.modules.video.speed import evaluate_timing_events
from app.modules.visibility.models import VisibilityComparison, VisibilityLayout
from app.modules.visibility.projection import Obstacle, SceneGeometry, solve_visibility
from app.modules.visibility.scenarios import compare_scenes


def seed_demo_data(session: Session, project: Project, fixtures_dir: Path) -> bool:
    """Seed fictional C01/V01-V03 demo inputs idempotently. Never touches FIELD projects."""
    if project.mode != "DEMO":
        return False
    case_path = fixtures_dir / "case.json"
    if not case_path.is_file():
        return False

    # Already seeded with this version? Leave user edits untouched.
    existing_cor = session.scalars(select(Corridor).where(Corridor.project_id == project.id)).first()
    if existing_cor is not None and project.seed_version == SEED_VERSION:
        return False

    case = json.loads(case_path.read_text(encoding="utf-8"))
    now = utc_now()
    pid = project.id

    cor_cfg = case["corridor"]
    cor = Corridor(
        id=f"{pid[:8]}_{cor_cfg['id']}",
        project_id=pid,
        code=cor_cfg["id"],
        name="Fictional Rural Demo Corridor (12 km)",
        length_m=float(cor_cfg["length_m"]),
        time_zone=cor_cfg["time_zone"],
        direction_increasing=cor_cfg["direction_increasing"],
        target_kmh=float(cor_cfg["target_kmh"]),
        verified_speed_limit_kmh=cor_cfg["verified_speed_limit_kmh"],
        approach_start_u_m=-900.0,
        approach_end_u_m=-400.0,
        transition_start_u_m=-400.0,
        transition_end_u_m=-250.0,
        core_start_u_m=-250.0,
        core_end_u_m=250.0,
        origin="simulated",
        source="fixtures/case.json",
        licence="synthetic-demo",
        crs="LOCAL_CHAINAGE_M",
        revision=1,
        created_at=now,
        updated_at=now,
    )
    session.add(cor)
    session.flush()

    site_id_by_code: dict[str, str] = {}
    for s in case["sites"]:
        sid = f"{pid[:8]}_{s['id']}"
        site_id_by_code[s["id"]] = sid
        session.add(
            Site(
                id=sid,
                project_id=pid,
                corridor_id=cor.id,
                code=s["id"],
                name=s["name"],
                centre_m=float(s["centre_m"]),
                feature_type=s["feature"],
                users_json=json.dumps(s["users"]),
                lat=None,
                lon=None,
                local_x=float(s["centre_m"]),
                local_y=0.0,
                crs="LOCAL_CHAINAGE_M",
                accuracy_m=None,
                origin="simulated",
                source="fixtures/case.json",
                licence="synthetic-demo",
                contributor_role="demo_seed",
                notes="Synthetic fictional site for demonstration only.",
                revision=1,
                created_at=now,
                updated_at=now,
            )
        )
    session.flush()

    # Concerns (confirmed demo findings)
    for c in case["concerns"]:
        fid = f"{pid[:8]}_{c['id']}"
        sid = site_id_by_code[c["site"]]
        session.add(
            Finding(
                id=fid,
                project_id=pid,
                site_id=sid,
                audit_id=None,
                subject=c["subject"],
                category="visibility" if c["id"] == "F01" else ("walking_access" if c["id"] == "F02" else "lighting"),
                state=c["state"],
                origin=c["origin"],
                source="fixtures/case.json",
                severity_rationale="Illustrative demo concern for planning walkthrough.",
                uncertainty="Synthetic scenario — not a field observation.",
                night_status=c["night"],
                reviewer_role="demo_committee",
                owner_role="district_engineer",
                evidence_ids_json="[]",
                revision=1,
                created_at=now,
                updated_at=now,
            )
        )
        session.add(
            FindingHistory(
                id=f"fh_{fid}",
                project_id=pid,
                finding_id=fid,
                from_state=None,
                to_state=c["state"],
                actor_role="demo_seed",
                reason="Seeded fictional demo concern.",
                created_at=now,
            )
        )

    # ClearCorner V01 baseline & moved-bus scenario comparison
    vis = case["visibility"]
    v01_id = site_id_by_code[vis["site"]]
    pickup_obs = [
        {"id": "bus", "side": "right", "bounds": [9, 19, 2, 4.5], "label": "Stopped bus", "source": "fixtures/case.json", "origin": "simulated"},
        {"id": "hedge", "side": "right", "bounds": [5, 8, 0.3, 1.4], "label": "Roadside hedge", "source": "fixtures/case.json", "origin": "simulated"},
    ]
    moved_obs = [
        {"id": "bus", "side": "right", "bounds": [22, 32, 2, 4.5], "label": "Bus moved (22 m)", "source": "fixtures/case.json", "origin": "assumed"},
        {"id": "hedge", "side": "right", "bounds": [5, 8, 0.3, 1.4], "label": "Roadside hedge", "source": "fixtures/case.json", "origin": "simulated"},
    ]
    base_lay = VisibilityLayout(
        id=f"{pid[:8]}_lay_pickup",
        project_id=pid,
        site_id=v01_id,
        name="School pickup (baseline)",
        is_baseline=True,
        near_edge_m=float(vis["near_edge_m"]),
        right_lane_m=float(vis["right_lane_m"]),
        left_lane_m=float(vis["left_lane_m"]),
        window_m=float(vis["window_m"]),
        setback_m=0.0,
        obstacles_json=json.dumps(pickup_obs),
        origin="simulated",
        source="fixtures/case.json",
        notes="Baseline demo layout: bus at 9 m and hedge.",
        revision=1,
        created_at=now,
        updated_at=now,
    )
    prop_lay = VisibilityLayout(
        id=f"{pid[:8]}_lay_moved",
        project_id=pid,
        site_id=v01_id,
        name="Bus moved (22 m, with hedge)",
        is_baseline=False,
        parent_layout_id=base_lay.id,
        near_edge_m=float(vis["near_edge_m"]),
        right_lane_m=float(vis["right_lane_m"]),
        left_lane_m=float(vis["left_lane_m"]),
        window_m=float(vis["window_m"]),
        setback_m=0.0,
        obstacles_json=json.dumps(moved_obs),
        origin="assumed",
        source="fixtures/case.json",
        notes="Hypothetical relocation keeping hedge in place.",
        revision=1,
        created_at=now,
        updated_at=now,
    )
    session.add_all([base_lay, prop_lay])
    session.flush()

    b_scene = SceneGeometry(obstacles=tuple(Obstacle(id=o["id"], side=o["side"], x_min=o["bounds"][0], x_max=o["bounds"][1], y_min=o["bounds"][2], y_max=o["bounds"][3]) for o in pickup_obs))
    p_scene = SceneGeometry(obstacles=tuple(Obstacle(id=o["id"], side=o["side"], x_min=o["bounds"][0], x_max=o["bounds"][1], y_min=o["bounds"][2], y_max=o["bounds"][3]) for o in moved_obs))
    comp_diff = compare_scenes(b_scene, p_scene)
    session.add(
        VisibilityComparison(
            id=f"{pid[:8]}_cmp_bus",
            project_id=pid,
            site_id=v01_id,
            name="Bus moved 9 m -> 22 m (with hedge)",
            baseline_layout_id=base_lay.id,
            proposed_layout_id=prop_lay.id,
            delta_left_m=float(comp_diff["delta_left_m"]),
            delta_right_m=float(comp_diff["delta_right_m"]),
            snapshot_json=json.dumps(comp_diff),
            actor_role="demo_seed",
            created_at=now,
        )
    )

    # Demo timing-only video job
    tm = case["timing"]
    tm_res = evaluate_timing_events(
        d_m=float(tm["d_m"]),
        distance_error_m=float(tm["distance_error_m"]),
        combined_time_error_s=float(tm["combined_time_error_s"]),
        events=tm["events"],
        target_kmh=float(cor_cfg["target_kmh"]),
    )
    session.add(
        VideoJob(
            id=f"{pid[:8]}_vid_demo",
            project_id=pid,
            site_id=v01_id,
            label="Demo synthetic timing events (T1–T5)",
            source_mode="timing_only",
            status="completed",
            condition="day",
            direction="inbound",
            target_kmh=float(cor_cfg["target_kmh"]),
            events_json=json.dumps(tm["events"]),
            result_json=json.dumps(tm_res),
            origin="simulated",
            source="fixtures/case.json",
            created_at=now,
            updated_at=now,
            revision=1,
        )
    )

    # Demo fleet CSV import (leaves raw pings visible for V01 check)
    fleet_path = fixtures_dir / "fleet.csv"
    if fleet_path.is_file():
        csv_text = fleet_path.read_text(encoding="utf-8")
        parsed = parse_fleet_csv(csv_text, speed_unit="km/h", corridor_length_m=float(cor_cfg["length_m"]))
        fimp = FleetImport(
            id=f"{pid[:8]}_fimp_demo",
            project_id=pid,
            source="fixtures/fleet.csv",
            format="normalized_csv",
            speed_unit="km/h",
            accepted_count=len(parsed["pings"]),
            excluded_count=len(parsed["excluded"]),
            exclusion_counts_json=json.dumps(parsed["exclusion_counts"]),
            payload_hash=parsed["payload_hash"],
            retention_days=30,
            created_at=now,
        )
        session.add(fimp)
        session.flush()
        spec = ZoneSpec()
        for p in parsed["pings"]:
            matched_sid = None
            for s in case["sites"]:
                u = signed_distance_u(p["chainage_m"], float(s["centre_m"]), p["direction"], cor_cfg["direction_increasing"])
                if classify_zone(u, spec) != "outside":
                    matched_sid = site_id_by_code[s["id"]]
                    break
            session.add(
                FleetPing(
                    id=f"{pid[:8]}_fp_{p['ping_id']}",
                    project_id=pid,
                    import_id=fimp.id,
                    ping_id=p["ping_id"],
                    trip_token=p["trip_token"],
                    time_utc=p["time_utc"],
                    direction=p["direction"],
                    chainage_m=p["chainage_m"],
                    speed_kmh=p["speed_kmh"],
                    stop_distance_m=p["stop_distance_m"],
                    quality=p["quality"],
                    matched_site_id=matched_sid,
                )
            )

    # Planner options A-E
    pl = case["planner"]
    for o in pl["options"]:
        session.add(
            PlannerOption(
                id=f"{pid[:8]}_opt_{o['id']}",
                project_id=pid,
                code=o["id"],
                site_id=site_id_by_code[o["site"]],
                name=o["name"],
                scope="Illustrative planning review package.",
                beneficiary_group="vulnerable road users",
                prerequisites_json="[]",
                upfront_inr=int(o["upfront"]),
                annual_inr=int(o["annual"]),
                price_source="fixtures/case.json (hypothetical)",
                price_date="2026-12-19",
                price_confirmed=True,
                confidence="illustrative",
                low_points=int(o["low"]),
                high_points=int(o["high"]),
                point_rubric=pl["point_rubric"],
                review_owner="district_engineer",
                followup_measure="Re-inspect sight distance / crossings",
                origin="assumed",
                revision=1,
                created_at=now,
                updated_at=now,
            )
        )

    # Separate synthetic teaching follow-up comparison
    fu = case["follow_up"]
    evc_res = compute_binary_adjusted_change(
        treated_before=tuple(fu["treated"]["before"]),
        treated_after=tuple(fu["treated"]["after"]),
        comparison_before=tuple(fu["comparison"]["before"]),
        comparison_after=tuple(fu["comparison"]["after"]),
    )
    session.add(
        EvaluationComparison(
            id=f"{pid[:8]}_evc_demo",
            project_id=pid,
            name="Synthetic teaching count example",
            label=fu["label"],
            origin="simulated",
            result_json=json.dumps(evc_res),
            created_at=now,
        )
    )

    record_evidence(
        session,
        project_id=pid,
        module="geography",
        origin="simulated",
        method="manual",
        source="fixtures/case.json",
        reviewer_role="demo_seed",
        units="m",
        quality="illustrative",
        sample_size=len(case["sites"]),
        limitations="Fictional corridor; all numbers are illustrative teaching inputs.",
        evidence_id=f"{pid[:8]}_ev_seed",
    )

    project.seed_version = SEED_VERSION
    session.flush()
    return True


def reset_demo_data(session: Session, project: Project, fixtures_dir: Path) -> None:
    """Clear ONLY the selected DEMO project's child rows and re-seed from fixtures."""
    pid = project.id
    for model in (
        EvaluationComparison,
        FollowUp,
        WorkOrder,
        PlannerPlan,
        PlannerOption,
        FleetPing,
        FleetSummaryImport,
        FleetImport,
        VideoJob,
        VisibilityComparison,
        VisibilityLayout,
        FindingHistory,
        Finding,
        AuditMedia,
        AuditPacket,
        Audit,
        ImportPreview,
        CorridorFeature,
        Site,
        Corridor,
        EvidenceRecord,
        RevisionLog,
        EventLog,
        JobRecord,
    ):
        session.execute(delete(model).where(model.project_id == pid))
    project.seed_version = None
    session.flush()
    seed_demo_data(session, project, fixtures_dir)
