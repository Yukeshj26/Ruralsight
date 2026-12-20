"""HTTP routes for optional bus GPS preview, commit, summary-only import and metrics."""

from __future__ import annotations

import json
import random
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.db import get_session, utc_now
from app.domain.envelope import ResultEnvelope
from app.domain.errors import ValidationDomainError
from app.domain.jobs import bump_project_revision, record_evidence
from app.modules.fleet.ingest import parse_fleet_csv
from app.modules.fleet.metrics import compute_fleet_summary
from app.modules.fleet.models import FleetImport, FleetPing, FleetSummaryImport
from app.modules.geography.service import GeographyService
from app.modules.geography.zones import ZoneSpec, classify_zone, signed_distance_u
from app.modules.projects.service import ProjectService

router = APIRouter(prefix="/projects/{project_id}/fleet", tags=["fleet"])


class FleetImportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    csv_content: str = Field(min_length=1)
    source: str = "authorized fleet CSV"
    speed_unit: str = Field(default="km/h", pattern="^(km/h|m/s)$")
    retention_days: int = Field(default=30, ge=1, le=365)


class FleetSummaryOnlyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    site_id: str
    direction: str = Field(default="inbound", pattern="^(inbound|outbound)$")
    source: str = Field(min_length=1, max_length=200)
    trip_count: int = Field(ge=0)
    approach_median_kmh: float | None = Field(default=None, ge=0)
    core_median_kmh: float | None = Field(default=None, ge=0)
    raw_share_above_target: float | None = Field(default=None, ge=0, le=1)
    notes: str = "Preaggregated summary only; distributions cannot be reconstructed from averages."


@router.post("/imports/preview", response_model=ResultEnvelope[dict])
def preview_fleet(
    project_id: str, payload: FleetImportRequest, session: Session = Depends(get_session)
) -> ResultEnvelope[dict]:
    project = ProjectService(session).get_project(project_id)
    corridors = GeographyService(session).list_corridors(project_id)
    length_m = corridors[0].length_m if corridors else 12000.0
    parsed = parse_fleet_csv(payload.csv_content, speed_unit=payload.speed_unit, corridor_length_m=length_m)
    return ResultEnvelope(
        data={
            "accepted_count": len(parsed["pings"]),
            "excluded_count": len(parsed["excluded"]),
            "exclusion_counts": parsed["exclusion_counts"],
            "excluded_sample": parsed["excluded"][:20],
            "pings_preview": parsed["pings"][:20],
            "payload_hash": parsed["payload_hash"],
        },
        sample_count=len(parsed["pings"]),
        source_status="ok" if parsed["pings"] else "insufficient",
        warnings=["Temporary trip tokens only; no persistent bus or driver IDs are stored."],
        revision=project.revision,
    )


@router.post("/imports/commit", status_code=status.HTTP_201_CREATED)
def commit_fleet(
    project_id: str, payload: FleetImportRequest, session: Session = Depends(get_session)
) -> dict[str, Any]:
    project = ProjectService(session).get_project(project_id)
    geo = GeographyService(session)
    corridors = geo.list_corridors(project_id)
    sites = geo.list_sites(project_id)
    length_m = corridors[0].length_m if corridors else 12000.0
    spec = (
        ZoneSpec(
            approach=(corridors[0].approach_start_u_m, corridors[0].approach_end_u_m),
            transition=(corridors[0].transition_start_u_m, corridors[0].transition_end_u_m),
            core=(corridors[0].core_start_u_m, corridors[0].core_end_u_m),
        )
        if corridors
        else ZoneSpec()
    )
    dir_inc = corridors[0].direction_increasing if corridors else "inbound"
    parsed = parse_fleet_csv(payload.csv_content, speed_unit=payload.speed_unit, corridor_length_m=length_m)

    existing_imp = session.scalars(
        select(FleetImport).where(
            FleetImport.project_id == project_id, FleetImport.payload_hash == parsed["payload_hash"]
        )
    ).first()
    if existing_imp is not None:
        return {
            "idempotent_replay": True,
            "import_id": existing_imp.id,
            "accepted_count": existing_imp.accepted_count,
            "excluded_count": existing_imp.excluded_count,
        }

    imp = FleetImport(
        id=f"fimp_{uuid.uuid4().hex[:12]}",
        project_id=project_id,
        source=payload.source,
        format="normalized_csv",
        speed_unit=payload.speed_unit,
        accepted_count=len(parsed["pings"]),
        excluded_count=len(parsed["excluded"]),
        exclusion_counts_json=json.dumps(parsed["exclusion_counts"]),
        payload_hash=parsed["payload_hash"],
        retention_days=payload.retention_days,
        created_at=utc_now(),
    )
    session.add(imp)
    for p in parsed["pings"]:
        matched_site_id = None
        for s in sites:
            u = signed_distance_u(p["chainage_m"], s.centre_m, p["direction"], dir_inc)
            if classify_zone(u, spec) != "outside":
                matched_site_id = s.id
                break
        session.add(
            FleetPing(
                id=f"fp_{uuid.uuid4().hex[:14]}",
                project_id=project_id,
                import_id=imp.id,
                ping_id=p["ping_id"],
                trip_token=p["trip_token"],
                time_utc=p["time_utc"],
                direction=p["direction"],
                chainage_m=p["chainage_m"],
                speed_kmh=p["speed_kmh"],
                stop_distance_m=p["stop_distance_m"],
                quality=p["quality"],
                matched_site_id=matched_site_id,
            )
        )
    record_evidence(
        session,
        project_id=project_id,
        module="fleet",
        origin="simulated" if project.mode == "DEMO" else "measured",
        method="gps",
        source=payload.source,
        units="km/h",
        quality="diagnostic_fleet_only",
        sample_size=len(parsed["pings"]),
        limitations="Bus GPS represents instrumented buses only, not a census of all road users.",
        payload={"import_id": imp.id, "excluded": parsed["exclusion_counts"]},
    )
    bump_project_revision(session, project)
    session.commit()
    return {
        "idempotent_replay": False,
        "import_id": imp.id,
        "accepted_count": imp.accepted_count,
        "excluded_count": imp.excluded_count,
        "exclusion_counts": parsed["exclusion_counts"],
    }


@router.post("/imports/summary-only", status_code=status.HTTP_201_CREATED)
def import_summary_only(
    project_id: str, payload: FleetSummaryOnlyRequest, session: Session = Depends(get_session)
) -> dict[str, Any]:
    ProjectService(session).get_project(project_id)
    site = GeographyService(session).get_site(project_id, payload.site_id)
    row = FleetSummaryImport(
        id=f"fsum_{uuid.uuid4().hex[:12]}",
        project_id=project_id,
        site_id=site.id,
        direction=payload.direction,
        source=payload.source,
        trip_count=payload.trip_count,
        approach_median_kmh=payload.approach_median_kmh,
        core_median_kmh=payload.core_median_kmh,
        raw_share_above_target=payload.raw_share_above_target,
        notes=payload.notes,
        created_at=utc_now(),
    )
    session.add(row)
    session.commit()
    return {
        "id": row.id,
        "site_id": site.id,
        "trip_count": row.trip_count,
        "notes": row.notes,
    }


@router.get("/summary", response_model=ResultEnvelope[dict])
def get_fleet_summary(
    project_id: str,
    site_id: str | None = Query(default=None),
    direction: str = Query(default="inbound", pattern="^(inbound|outbound)$"),
    target_kmh: float = Query(default=40.0, gt=0),
    trip_minimum: int = Query(default=20, ge=1),
    band_start_ist: int | None = Query(default=None, ge=0, le=23),
    band_end_ist: int | None = Query(default=None, ge=0, le=23),
    session: Session = Depends(get_session),
) -> ResultEnvelope[dict]:
    project = ProjectService(session).get_project(project_id)
    geo = GeographyService(session)
    sites = geo.list_sites(project_id)
    if not sites:
        return ResultEnvelope(
            data={"status": "no_sites", "message": "No corridor sites configured yet."},
            sample_count=0,
            source_status="unknown",
            warnings=["Bus GPS is optional; add a corridor and site first."],
            revision=project.revision,
        )
    site = geo.get_site(project_id, site_id) if site_id else sites[0]
    corridor = geo.repo.get_corridor(project_id, site.corridor_id)
    spec = (
        ZoneSpec(
            approach=(corridor.approach_start_u_m, corridor.approach_end_u_m),
            transition=(corridor.transition_start_u_m, corridor.transition_end_u_m),
            core=(corridor.core_start_u_m, corridor.core_end_u_m),
        )
        if corridor
        else ZoneSpec()
    )
    ping_rows = session.scalars(select(FleetPing).where(FleetPing.project_id == project_id)).all()
    if not ping_rows:
        summary_imports = session.scalars(
            select(FleetSummaryImport).where(
                FleetSummaryImport.project_id == project_id, FleetSummaryImport.site_id == site.id
            )
        ).all()
        return ResultEnvelope(
            data={
                "site_id": site.id,
                "site_code": site.code,
                "no_gps_data": True,
                "filtered": {"matched_trips": 0, "insufficient": True, "status_label": "insufficient_evidence"},
                "summary_only_imports": [
                    {
                        "id": si.id,
                        "source": si.source,
                        "trip_count": si.trip_count,
                        "approach_median_kmh": si.approach_median_kmh,
                        "core_median_kmh": si.core_median_kmh,
                        "raw_share_above_target": si.raw_share_above_target,
                        "notes": si.notes,
                    }
                    for si in summary_imports
                ],
            },
            sample_count=0,
            source_status="insufficient",
            warnings=["No bus GPS pings uploaded. Site remains fully available for inspections and visibility review."],
            revision=project.revision,
        )
    pings = [
        {
            "ping_id": r.ping_id,
            "trip_token": r.trip_token,
            "time_utc": r.time_utc,
            "direction": r.direction,
            "chainage_m": r.chainage_m,
            "speed_kmh": r.speed_kmh,
            "stop_distance_m": r.stop_distance_m,
            "quality": r.quality,
        }
        for r in ping_rows
    ]
    try:
        summary = compute_fleet_summary(
            pings,
            site_centre_m=site.centre_m,
            direction=direction,
            direction_increasing=corridor.direction_increasing if corridor else "inbound",
            target_kmh=target_kmh,
            trip_minimum=trip_minimum,
            zone_spec=spec,
            band_start_ist=band_start_ist,
            band_end_ist=band_end_ist,
        )
    except ValueError as exc:
        raise ValidationDomainError(str(exc)) from exc

    imports = session.scalars(select(FleetImport).where(FleetImport.project_id == project_id)).all()
    excl_totals: dict[str, int] = {}
    for im in imports:
        for k, v in json.loads(im.exclusion_counts_json or "{}").items():
            excl_totals[k] = excl_totals.get(k, 0) + int(v)

    summary["site_id"] = site.id
    summary["site_code"] = site.code
    summary["import_exclusions"] = excl_totals
    summary["no_gps_data"] = False
    warnings = [summary["limitations"]]
    if summary["filtered"]["insufficient"]:
        warnings.append(
            f"Insufficient evidence ({summary['filtered']['matched_trips']} matched trips < minimum {trip_minimum}). "
            "Diagnostic arithmetic only; ranking and intervals withheld."
        )
    return ResultEnvelope(
        data=summary,
        units={"speed": "km/h", "distance": "m"},
        sample_count=summary["filtered"]["matched_trips"],
        source_status="insufficient" if summary["filtered"]["insufficient"] else ("simulated" if project.mode == "DEMO" else "ok"),
        warnings=warnings,
        revision=project.revision,
    )


@router.post("/synthetic/generate")
def generate_synthetic_fleet(
    project_id: str,
    trips: int = Query(default=25, ge=1, le=200),
    seed: int = Query(default=7),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    ProjectService(session).require_demo_project(project_id)
    rng = random.Random(seed)
    lines = ["ping_id,trip_token,time_utc,direction,chainage_m,speed_kmh,stop_distance_m,quality"]
    base = datetime(2026, 2, 1, 2, 0, 0, tzinfo=UTC)
    pid = 1
    for i in range(trips):
        tok = f"syn{i + 1:03d}"
        t0 = base + timedelta(minutes=i * 25)
        app_spd = round(rng.uniform(48, 68), 1)
        core_spd = round(rng.uniform(32, 56), 1)
        lines.append(f"sp{pid:04d},{tok},{t0.isoformat().replace('+00:00', 'Z')},inbound,{rng.randint(1700, 2050)},{app_spd},650,good")
        pid += 1
        lines.append(f"sp{pid:04d},{tok},{(t0 + timedelta(seconds=30)).isoformat().replace('+00:00', 'Z')},inbound,{rng.randint(2300, 2650)},{core_spd},180,good")
        pid += 1
        if i % 5 == 0:
            lines.append(f"sp{pid:04d},{tok},{(t0 + timedelta(seconds=60)).isoformat().replace('+00:00', 'Z')},inbound,2700,1.5,2,good")
            pid += 1
    return {"origin": "simulated", "seed": seed, "trips": trips, "csv_content": "\n".join(lines) + "\n"}


@router.delete("/raw-traces")
def purge_raw_traces(project_id: str, session: Session = Depends(get_session)) -> dict[str, Any]:
    ProjectService(session).get_project(project_id)
    res = session.execute(delete(FleetPing).where(FleetPing.project_id == project_id))
    session.commit()
    return {"purged_pings": res.rowcount or 0, "note": "Raw ephemeral pings and trip tokens deleted."}
