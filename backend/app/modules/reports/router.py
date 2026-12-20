"""Reports, redacted JSON/CSV export and DEMO-only live acceptance checks endpoint."""

from __future__ import annotations

import csv
import io
import json
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, PlainTextResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_session, utc_now
from app.domain.envelope import ResultEnvelope, csv_safe_cell
from app.domain.errors import ForbiddenError, NotFoundError
from app.domain.types import APP_REVISION, SEED_VERSION, to_ist_iso
from app.modules.audits.models import Finding
from app.modules.evaluation.comparisons import compute_binary_adjusted_change
from app.modules.evaluation.models import EvaluationComparison, FollowUp, WorkOrder
from app.modules.fleet.ingest import parse_fleet_csv
from app.modules.fleet.metrics import compute_fleet_summary
from app.modules.fleet.models import FleetImport, FleetPing
from app.modules.geography.service import GeographyService
from app.modules.planning.models import PlannerOption, PlannerPlan
from app.modules.planning.optimizer import PlanOption, solve_budget_plan, solve_camera_extension
from app.modules.projects.service import ProjectService
from app.modules.video.models import VideoJob
from app.modules.video.speed import evaluate_timing_events
from app.modules.visibility.models import VisibilityComparison, VisibilityLayout
from app.modules.visibility.projection import Obstacle, SceneGeometry, solve_visibility
from app.modules.visibility.scenarios import demo_scene_preset

router = APIRouter(prefix="/projects/{project_id}", tags=["reports"])

_FORBIDDEN_EXPORT_KEYS = {
    "raw_filename",
    "preview_filename",
    "trip_token",
    "ping_id",
    "exif",
    "password",
    "secret",
    "token",
    "database_path",
    "runtime_dir",
}


def redact_dict(obj: Any) -> Any:
    """Recursively strip private filenames, trip tokens, secrets and internal paths."""
    if isinstance(obj, dict):
        return {k: redact_dict(v) for k, v in obj.items() if k not in _FORBIDDEN_EXPORT_KEYS}
    if isinstance(obj, list):
        return [redact_dict(x) for x in obj]
    if isinstance(obj, str):
        # Never leak Windows/Unix absolute filesystem paths
        if (len(obj) > 2 and obj[1] == ":" and obj[2] in ("\\", "/")) or obj.startswith("/home/") or obj.startswith("/app/"):
            return "[redacted_path]"
    return obj


def _build_snapshot(session: Session, project_id: str) -> dict[str, Any]:
    project = ProjectService(session).get_project(project_id)
    geo = GeographyService(session)
    corridors = geo.list_corridors(project_id)
    sites = geo.list_sites(project_id)
    findings = session.scalars(select(Finding).where(Finding.project_id == project_id)).all()
    layouts = session.scalars(select(VisibilityLayout).where(VisibilityLayout.project_id == project_id)).all()
    vis_comps = session.scalars(select(VisibilityComparison).where(VisibilityComparison.project_id == project_id)).all()
    video_jobs = session.scalars(select(VideoJob).where(VideoJob.project_id == project_id)).all()
    fleet_imports = session.scalars(select(FleetImport).where(FleetImport.project_id == project_id)).all()
    fleet_ping_count = len(session.scalars(select(FleetPing.id).where(FleetPing.project_id == project_id)).all())
    options = session.scalars(select(PlannerOption).where(PlannerOption.project_id == project_id)).all()
    plans = session.scalars(select(PlannerPlan).where(PlannerPlan.project_id == project_id)).all()
    work_orders = session.scalars(select(WorkOrder).where(WorkOrder.project_id == project_id)).all()
    follow_ups = session.scalars(select(FollowUp).where(FollowUp.project_id == project_id)).all()
    eval_comps = session.scalars(select(EvaluationComparison).where(EvaluationComparison.project_id == project_id)).all()
    now = utc_now()

    known_gaps: list[str] = []
    if not any(c.verified_speed_limit_kmh is not None for c in corridors):
        known_gaps.append("No verified legal speed limit recorded; planning target comparisons only.")
    if any(f.night_status == "unknown" for f in findings):
        known_gaps.append("Night visibility remains unknown for one or more findings.")
    if fleet_ping_count == 0:
        known_gaps.append("No optional bus GPS pings imported.")
    if not any(v.source_mode == "video_file" and v.status == "completed" for v in video_jobs):
        known_gaps.append("No pixel-level AI video inference completed; manual/timing results only.")

    return redact_dict(
        {
            "app_revision": APP_REVISION,
            "seed_version": SEED_VERSION,
            "generated_at_utc": now.isoformat(),
            "generated_at_ist": to_ist_iso(now),
            "project": {
                "id": project.id,
                "name": project.name,
                "mode": project.mode,
                "revision": project.revision,
                "synthetic_notice": (
                    "SYNTHETIC EXAMPLE — All dates, prices, priorities, dimensions and observations are illustrative."
                    if project.mode == "DEMO"
                    else None
                ),
            },
            "units": {"distance": "m", "speed": "km/h", "time": "s", "currency": "INR"},
            "responsible_role": "district_engineer (final approval required by qualified road authority)",
            "counts": {
                "corridors": len(corridors),
                "sites": len(sites),
                "findings": len(findings),
                "findings_confirmed": sum(1 for f in findings if f.state in {"confirmed", "proposed", "approved"}),
                "findings_rejected": sum(1 for f in findings if f.state == "rejected"),
                "visibility_layouts": len(layouts),
                "visibility_comparisons": len(vis_comps),
                "video_jobs": len(video_jobs),
                "fleet_imports": len(fleet_imports),
                "fleet_pings_stored": fleet_ping_count,
                "planner_options": len(options),
                "saved_plans": len(plans),
                "work_orders": len(work_orders),
                "follow_ups": len(follow_ups),
                "evaluation_comparisons": len(eval_comps),
            },
            "sites": [
                {"code": s.code, "name": s.name, "centre_m": s.centre_m, "feature_type": s.feature_type, "origin": s.origin}
                for s in sites
            ],
            "findings": [
                {"subject": f.subject, "state": f.state, "category": f.category, "origin": f.origin, "night_status": f.night_status}
                for f in findings
            ],
            "visibility_comparisons": [
                {"name": vc.name, "delta_left_m": vc.delta_left_m, "delta_right_m": vc.delta_right_m}
                for vc in vis_comps
            ],
            "plans": [
                {
                    "name": p.name,
                    "state": p.state,
                    "budget_inr": p.budget_inr,
                    "selected_codes": json.loads(p.selected_codes_json),
                    "reviewer_role": p.reviewer_role,
                }
                for p in plans
            ],
            "known_gaps": known_gaps,
            "exclusions": [
                "No raw photos, blurred previews, EXIF metadata, trip tokens, precise vehicle traces, secrets or internal file paths are exported."
            ],
            "disclaimer": (
                "Planning and evaluation tool only. No crash probabilities, 'safe to cross' verdicts, "
                "number plate reading, driver identification or lives-saved claims."
            ),
        }
    )


@router.get("/reports/summary", response_model=ResultEnvelope[dict])
def report_summary(project_id: str, session: Session = Depends(get_session)) -> ResultEnvelope[dict]:
    snap = _build_snapshot(session, project_id)
    return ResultEnvelope(
        data=snap,
        units=snap["units"],
        sample_count=snap["counts"]["sites"],
        source_status="simulated" if snap["project"]["mode"] == "DEMO" else "ok",
        warnings=snap["known_gaps"],
        revision=snap["project"]["revision"],
    )


@router.get("/reports/export.json")
def export_json(project_id: str, session: Session = Depends(get_session)) -> JSONResponse:
    snap = _build_snapshot(session, project_id)
    return JSONResponse(
        content=snap,
        headers={"Content-Disposition": f'attachment; filename="rural-sight-report-{project_id[:8]}.json"'},
    )


@router.get("/reports/export.csv")
def export_csv(project_id: str, session: Session = Depends(get_session)) -> PlainTextResponse:
    snap = _build_snapshot(session, project_id)
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["section", "item", "value", "units", "mode", "revision", "note"])
    mode = snap["project"]["mode"]
    rev = snap["project"]["revision"]
    for k, v in snap["counts"].items():
        writer.writerow([csv_safe_cell(x) for x in ("summary", k, v, "count", mode, rev, snap["project"]["synthetic_notice"] or "")])
    for s in snap["sites"]:
        writer.writerow([csv_safe_cell(x) for x in ("site", s["code"], s["name"], f"centre={s['centre_m']}m", mode, rev, s["origin"])])
    for f in snap["findings"]:
        writer.writerow([csv_safe_cell(x) for x in ("finding", f["state"], f["subject"], f["category"], mode, rev, f"night={f['night_status']}")])
    for p in snap["plans"]:
        writer.writerow([csv_safe_cell(x) for x in ("plan", p["name"], ",".join(p["selected_codes"]), f"INR {p['budget_inr']}", mode, rev, p["state"])])
    for g in snap["known_gaps"]:
        writer.writerow([csv_safe_cell(x) for x in ("gap", "open_gap", g, "none", mode, rev, "requires review")])
    return PlainTextResponse(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="rural-sight-report-{project_id[:8]}.csv"'},
    )


def compute_demo_checks(fixtures_dir: Path) -> dict[str, Any]:
    """Run production domain services on fixtures/case.json and fixtures/fleet.csv.

    Never reads precomputed oracle constants.
    """
    case = json.loads((fixtures_dir / "case.json").read_text(encoding="utf-8"))
    fleet_csv = (fixtures_dir / "fleet.csv").read_text(encoding="utf-8")

    # 1. ClearCorner visibility via production solve_visibility
    vis = case["visibility"]
    moved_offset = float(vis["moved_bus_offset_m"])
    market = solve_visibility(demo_scene_preset("market", moved_offset))
    pickup = solve_visibility(demo_scene_preset("pickup", moved_offset))
    moved = solve_visibility(demo_scene_preset("bus_moved", moved_offset))
    bus_only_moved = SceneGeometry(
        near_edge_m=float(vis["near_edge_m"]),
        right_lane_m=float(vis["right_lane_m"]),
        left_lane_m=float(vis["left_lane_m"]),
        window_m=float(vis["window_m"]),
        obstacles=(
            Obstacle(id="bus", side="right", x_min=moved_offset, x_max=moved_offset + 10.0, y_min=2.0, y_max=4.5),
        ),
    )
    moved_no_hedge = solve_visibility(bus_only_moved)

    # 2. Timing arithmetic via production evaluate_timing_events
    tm = case["timing"]
    target_kmh = float(case["corridor"]["target_kmh"])
    timing_res = evaluate_timing_events(
        d_m=float(tm["d_m"]),
        distance_error_m=float(tm["distance_error_m"]),
        combined_time_error_s=float(tm["combined_time_error_s"]),
        events=tm["events"],
        target_kmh=target_kmh,
    )

    # 3. Fleet CSV metrics via production parse_fleet_csv + compute_fleet_summary
    fl = case["fleet"]
    parsed = parse_fleet_csv(fleet_csv, speed_unit="km/h", corridor_length_m=float(case["corridor"]["length_m"]))
    v01_centre = next(float(s["centre_m"]) for s in case["sites"] if s["id"] == fl["site"])
    fleet_res = compute_fleet_summary(
        parsed["pings"],
        site_centre_m=v01_centre,
        direction="inbound",
        direction_increasing=str(case["corridor"]["direction_increasing"]),
        target_kmh=target_kmh,
        trip_minimum=int(fl["trip_minimum"]),
        dwell_below_kmh=float(fl["dwell_below_kmh"]),
        stop_radius_m=float(fl["stop_radius_m"]),
    )
    flt = fleet_res["filtered"]

    # 4. Budget planner via production solve_budget_plan
    pl = case["planner"]
    opts = [
        PlanOption(
            id=o["id"],
            site=o["site"],
            name=o["name"],
            upfront_inr=int(o["upfront"]),
            annual_inr=int(o["annual"]),
            low_points=int(o["low"]),
            high_points=int(o["high"]),
            confirmed_concern=True,
            price_confirmed=True,
            origin="assumed",
        )
        for o in pl["options"]
    ]
    res_50 = solve_budget_plan(options=opts, budget_inr=50000, horizon_years=int(pl["horizon_years"]), reserve_inr=int(pl["reserve_inr"]), mandatory_sites=pl["mandatory"])
    res_40 = solve_budget_plan(options=opts, budget_inr=40000, horizon_years=int(pl["horizon_years"]), reserve_inr=int(pl["reserve_inr"]), mandatory_sites=pl["mandatory"])
    res_14999 = solve_budget_plan(options=opts, budget_inr=14999, horizon_years=int(pl["horizon_years"]), reserve_inr=int(pl["reserve_inr"]), mandatory_sites=pl["mandatory"])

    # 5. Evaluation adjusted pp via production compute_binary_adjusted_change
    fu = case["follow_up"]
    ev_res = compute_binary_adjusted_change(
        treated_before=tuple(fu["treated"]["before"]),
        treated_after=tuple(fu["treated"]["after"]),
        comparison_before=tuple(fu["comparison"]["before"]),
        comparison_after=tuple(fu["comparison"]["after"]),
    )

    # 6. Camera extension via production solve_camera_extension
    cam = case["camera_extension"]
    cam_robust = solve_camera_extension(
        sites=cam["sites"], count=int(cam["count"]), pair_weights=cam["pair_weights"], dry=cam["dry"], stress=cam["stress"], required_pair=None
    )
    cam_req = solve_camera_extension(
        sites=cam["sites"], count=int(cam["count"]), pair_weights=cam["pair_weights"], dry=cam["dry"], stress=cam["stress"], required_pair="AB"
    )

    return {
        "market_left_m": market["left"]["uninterrupted_m"],
        "pickup_right_m": pickup["right"]["uninterrupted_m"],
        "moved_right_m": moved["right"]["uninterrupted_m"],
        "moved_without_hedge_right_m": moved_no_hedge["right"]["uninterrupted_m"],
        "timing_kmh": [a["v_central_kmh"] for a in timing_res["accepted"]],
        "timing_rejected": timing_res["rejected_count"],
        "fleet_trips": flt["matched_trips"],
        "gap_kmh": flt["gap_kmh"],
        "raw_share": flt["raw_share_above_target"],
        "weighted_share": flt["weighted_share_above_target"],
        "insufficient": bool(flt["insufficient"]),
        "plan_50000": res_50["selected_ids"],
        "plan_40000": res_40["selected_ids"],
        "minimum_extra_inr": res_14999["minimum_extra_inr"],
        "adjusted_pp": ev_res["adjusted_pp"],
        "robust_sites": cam_robust["selected"]["sites"],
        "required_sites": cam_req["selected"]["sites"],
    }


@router.get("/demo-checks")
def demo_checks(project_id: str, request: Request, session: Session = Depends(get_session)) -> dict[str, Any]:
    if not request.app.state.settings.enable_demo_checks:
        raise NotFoundError("demo-checks endpoint is disabled.")
    project = ProjectService(session).get_project(project_id)
    if project.mode != "DEMO":
        raise ForbiddenError(
            "demo-checks is allowed on DEMO projects only; FIELD projects reject synthetic checks.",
            code="demo_only",
        )
    fixtures_dir = request.app.state.settings.fixtures_dir
    if not (fixtures_dir / "case.json").is_file() or not (fixtures_dir / "fleet.csv").is_file():
        raise NotFoundError("Demo fixture files missing.")
    return compute_demo_checks(fixtures_dir)
