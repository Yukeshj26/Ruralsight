"""Database-driven dashboard aggregates and Server-Sent Events (SSE) stream."""

from __future__ import annotations

import asyncio
import json
import statistics
from typing import Any

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_session
from app.domain.envelope import ResultEnvelope
from app.modules.audits.models import Audit, Finding
from app.modules.evaluation.models import FollowUp, WorkOrder
from app.modules.fleet.journeys import PhoneJourney
from app.modules.fleet.models import FleetPing
from app.modules.geography.models import Corridor, Site
from app.modules.planning.models import PlannerOption, PlannerPlan
from app.modules.projects.service import ProjectService
from app.modules.video.models import VideoJob
from app.modules.visibility.models import VisibilityLayout

router = APIRouter(prefix="/projects/{project_id}", tags=["dashboard"])


def _dist(vals: list[float]) -> dict[str, Any]:
    if not vals:
        return {"count": 0, "min_kmh": None, "median_kmh": None, "p85_kmh": None, "max_kmh": None, "units": "km/h"}
    sv = sorted(vals)
    p85_idx = min(len(sv) - 1, max(0, int(0.85 * len(sv) + 0.999999) - 1))
    return {
        "count": len(sv),
        "min_kmh": round(sv[0], 2),
        "median_kmh": round(statistics.median(sv), 2),
        "p85_kmh": round(sv[p85_idx], 2),
        "max_kmh": round(sv[-1], 2),
        "units": "km/h",
    }


def compute_dashboard(session: Session, project_id: str) -> dict[str, Any]:
    """Compute every dashboard statistic directly from SQLite rows (zero hardcoded values)."""
    project = ProjectService(session).get_project(project_id)
    corridors = session.scalars(select(Corridor).where(Corridor.project_id == project_id)).all()
    sites = session.scalars(select(Site).where(Site.project_id == project_id)).all()
    audits = session.scalars(select(Audit).where(Audit.project_id == project_id)).all()
    findings = session.scalars(select(Finding).where(Finding.project_id == project_id)).all()
    layouts = session.scalars(select(VisibilityLayout).where(VisibilityLayout.project_id == project_id)).all()
    video_jobs = session.scalars(select(VideoJob).where(VideoJob.project_id == project_id)).all()
    pings = session.scalars(select(FleetPing).where(FleetPing.project_id == project_id)).all()
    journeys = session.scalars(select(PhoneJourney).where(PhoneJourney.project_id == project_id)).all()
    options = session.scalars(select(PlannerOption).where(PlannerOption.project_id == project_id)).all()
    plans = session.scalars(select(PlannerPlan).where(PlannerPlan.project_id == project_id)).all()
    work_orders = session.scalars(select(WorkOrder).where(WorkOrder.project_id == project_id)).all()
    follow_ups = session.scalars(select(FollowUp).where(FollowUp.project_id == project_id)).all()

    surveyed_site_ids = {a.site_id for a in audits}
    gps_sites = sum(1 for s in sites if s.lat is not None and s.lon is not None)
    verified_hazards = sum(1 for f in findings if f.state in {"confirmed", "proposed", "approved"})
    findings_awaiting_review = sum(1 for f in findings if f.state in {"reported", "reopened"})
    visibility_issues = sum(
        1 for f in findings if f.category == "visibility" and f.state != "rejected"
    )
    sites_without_audit = sum(1 for s in sites if s.id not in surveyed_site_ids)

    # Strictly separate observation types — NEVER add raw GPS pings to a vehicle passage count.
    timed_speeds: list[float] = []
    tracked_speeds: list[float] = []
    legacy_speeds: list[float] = []
    for vj in video_jobs:
        if not vj.result_json:
            continue
        prov = vj.result_provenance or ("unverified_legacy" if vj.source_mode == "video_file" else "manual_timing")
        try:
            res = json.loads(vj.result_json)
            bucket = (
                tracked_speeds
                if prov == "ai_pixel_inference"
                else timed_speeds
                if prov == "manual_timing"
                else legacy_speeds
            )
            for a in res.get("accepted") or []:
                val = a.get("v_central_kmh")
                if isinstance(val, (int, float)):
                    bucket.append(float(val))
        except Exception:
            pass

    good_pings = [p for p in pings if p.quality == "good"]
    fleet_speeds = [float(p.speed_kmh) for p in good_pings]
    unique_trips = len({p.trip_token for p in good_pings if p.trip_token})
    journey_speed_samples = sum(int(j.speed_known_count) for j in journeys)

    # Budget totals from latest saved plan (or null if none saved — never invented!).
    latest_plan = max(plans, key=lambda p: p.created_at, default=None)
    available_budget_inr: int | None = None
    allocated_budget_inr: int | None = None
    if latest_plan is not None:
        try:
            pres = json.loads(latest_plan.result_json)
            available_budget_inr = int(pres.get("remaining_inr", 0))
            allocated_budget_inr = int(pres.get("total_cost_inr", 0))
        except Exception:
            pass

    completed_follow_ups = sum(1 for fu in follow_ups if fu.status != "reopened")

    return {
        "project_id": project.id,
        "mode": project.mode,
        "revision": project.revision,
        "total_corridors": len(corridors),
        "total_sites": len(sites),
        "sites_with_gps": gps_sites,
        "total_surveyed_locations": len(surveyed_site_ids),
        "total_audits": len(audits),
        "verified_hazards": verified_hazards,
        "findings_awaiting_review": findings_awaiting_review,
        "pending_inspections": findings_awaiting_review,  # legacy alias — UI displays "Findings awaiting review"
        "sites_without_audit": sites_without_audit,
        "visibility_issues": visibility_issues,
        "visibility_layouts_saved": len(layouts),
        # Vehicle passage counts exclude raw fleet GPS pings and consented single phone journeys.
        "valid_vehicle_observations": len(timed_speeds) + len(tracked_speeds),
        "timed_vehicle_passages": {
            "count": len(timed_speeds),
            "source": "manual crossing timestamps (timing calculation only)",
            "units": "km/h",
            "distribution": _dist(timed_speeds),
        },
        "tracked_video_passages": {
            "count": len(tracked_speeds),
            "source": "local YOLO+ByteTrack pixel inference",
            "units": "km/h",
            "distribution": _dist(tracked_speeds),
        },
        "unverified_legacy_video_passages": {
            "count": len(legacy_speeds),
            "source": "unverified legacy video_file result",
            "units": "km/h",
            "distribution": _dist(legacy_speeds),
        },
        "consented_journey_summaries": {
            "journey_count": len(journeys),
            "speed_known_sample_count": journey_speed_samples,
            "source": "consented foreground phone journeys (not traffic census)",
            "units": "km/h",
        },
        "fleet_gps_pings": {
            "good_ping_count": len(good_pings),
            "unique_trip_count": unique_trips,
            "source": "imported bus GPS CSV pings (not vehicle passages)",
            "units": "km/h",
            "distribution": _dist(fleet_speeds),
        },
        "speed_distributions": {
            "video_timing_only": _dist(timed_speeds),
            "tracked_video_ai": _dist(tracked_speeds),
            "bus_gps_only": _dist(fleet_speeds),
        },
        "proposed_interventions": len(options),
        "saved_plans": len(plans),
        "work_orders_total": len(work_orders),
        "work_orders_implemented": sum(1 for w in work_orders if w.state == "implemented"),
        "available_budget_inr": available_budget_inr,
        "allocated_budget_inr": allocated_budget_inr,
        "latest_plan_budget_inr": latest_plan.budget_inr if latest_plan else None,
        "completed_follow_ups": completed_follow_ups,
        "reopened_follow_ups": sum(1 for fu in follow_ups if fu.status == "reopened"),
    }


@router.get("/dashboard", response_model=ResultEnvelope[dict])
def get_dashboard(project_id: str, session: Session = Depends(get_session)) -> ResultEnvelope[dict]:
    data = compute_dashboard(session, project_id)
    warnings = []
    if data["mode"] == "DEMO":
        warnings.append("Synthetic DEMO data — not real field measurements.")
    elif data["total_sites"] == 0:
        warnings.append("FIELD project is empty. Add a corridor and capture a GPS site or field audit to begin.")
    return ResultEnvelope(
        data=data,
        sample_count=data["total_sites"],
        source_status="simulated" if data["mode"] == "DEMO" else ("ok" if data["total_sites"] > 0 else "unknown"),
        warnings=warnings,
        revision=data["revision"],
    )


@router.get("/stream")
async def project_events_stream(project_id: str, request: Request) -> StreamingResponse:
    """Server-Sent Events stream pushing project revision changes in near real time."""
    db = request.app.state.db
    with db.session_scope() as session:
        ProjectService(session).get_project(project_id)

    async def event_gen():
        last_rev: int | None = None
        for _ in range(120):
            if await request.is_disconnected():
                break
            try:
                with db.session_scope() as session:
                    proj = ProjectService(session).get_project(project_id)
                    rev = int(proj.revision)
            except Exception:
                break
            if last_rev is None or rev != last_rev:
                last_rev = rev
                payload = json.dumps({"project_id": project_id, "revision": rev})
                yield f"event: revision\ndata: {payload}\n\n"
            else:
                yield ": keepalive\n\n"
            await asyncio.sleep(2.0)

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
