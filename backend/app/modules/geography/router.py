"""HTTP routes for corridors, sites, zones, imports and screening worklist."""

from __future__ import annotations

import json

from fastapi import APIRouter, Depends, Header, Query, Request, status
from fastapi.responses import JSONResponse, PlainTextResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_session
from app.domain.envelope import ResultEnvelope
from app.domain.errors import NotFoundError
from app.domain.jobs import check_idempotency, store_idempotency
from app.modules.geography.calculations import build_screening_worklist
from app.modules.geography.importers import CSV_TEMPLATE_HEADER, CSV_TEMPLATE_SAMPLE, error_rows_to_csv
from app.modules.geography.schemas import (
    CorridorCreate,
    CorridorFeatureCreate,
    CorridorFeatureRead,
    CorridorPatch,
    CorridorRead,
    ImportCommitRequest,
    ImportPreviewRequest,
    SiteCreate,
    SitePatch,
    SiteRead,
)
from app.modules.geography.service import GeographyService
from app.modules.projects.service import ProjectService

router = APIRouter(prefix="/projects/{project_id}", tags=["geography"])


@router.get("/corridors", response_model=ResultEnvelope[list[CorridorRead]])
def list_corridors(project_id: str, session: Session = Depends(get_session)) -> ResultEnvelope[list[CorridorRead]]:
    project = ProjectService(session).get_project(project_id)
    rows = GeographyService(session).list_corridors(project_id)
    items = [CorridorRead.from_orm_row(r) for r in rows]
    return ResultEnvelope(
        data=items,
        units={"length_m": "m", "target_kmh": "km/h"},
        sample_count=len(items),
        source_status="simulated" if project.mode == "DEMO" else ("ok" if items else "unknown"),
        revision=project.revision,
    )


@router.post("/corridors", response_model=CorridorRead, status_code=status.HTTP_201_CREATED)
def create_corridor(
    project_id: str,
    payload: CorridorCreate,
    request: Request,
    x_request_id: str | None = Header(default=None, alias="X-Request-Id"),
    session: Session = Depends(get_session),
) -> CorridorRead | JSONResponse:
    fp, cached_status, cached_body = check_idempotency(
        session, project_id, x_request_id, "POST", request.url.path, payload.model_dump(mode="json")
    )
    if cached_body is not None:
        return JSONResponse(status_code=cached_status or 201, content=cached_body, headers={"X-Idempotent-Replay": "true"})
    row = GeographyService(session).create_corridor(project_id, payload)
    body = CorridorRead.from_orm_row(row).model_dump(mode="json")
    store_idempotency(session, project_id, x_request_id, fp, "POST", request.url.path, 201, body)
    session.commit()
    return CorridorRead.from_orm_row(row)


@router.patch("/corridors/{corridor_id}", response_model=CorridorRead)
def patch_corridor(
    project_id: str, corridor_id: str, payload: CorridorPatch, session: Session = Depends(get_session)
) -> CorridorRead:
    return CorridorRead.from_orm_row(GeographyService(session).patch_corridor(project_id, corridor_id, payload))


@router.get("/corridors/{corridor_id}/zones", response_model=ResultEnvelope[dict])
def get_corridor_zones(
    project_id: str,
    corridor_id: str,
    direction: str = Query(default="inbound", pattern="^(inbound|outbound)$"),
    session: Session = Depends(get_session),
) -> ResultEnvelope[dict]:
    project = ProjectService(session).get_project(project_id)
    data = GeographyService(session).get_zones(project_id, corridor_id, direction=direction)
    warnings = []
    if data["overlaps"]:
        warnings.append(f"{len(data['overlaps'])} overlapping zone pair(s) require officer review.")
    return ResultEnvelope(
        data=data,
        units={"chainage_m": "m", "u_m": "m"},
        sample_count=len(data["site_zones"]),
        source_status="simulated" if project.mode == "DEMO" else "ok",
        warnings=warnings,
        revision=project.revision,
    )


@router.get("/corridors/{corridor_id}/features", response_model=ResultEnvelope[list[CorridorFeatureRead]])
def list_features(
    project_id: str, corridor_id: str, session: Session = Depends(get_session)
) -> ResultEnvelope[list[CorridorFeatureRead]]:
    project = ProjectService(session).get_project(project_id)
    rows = GeographyService(session).list_features(project_id, corridor_id)
    items = [CorridorFeatureRead.from_orm_row(r) for r in rows]
    return ResultEnvelope(
        data=items,
        sample_count=len(items),
        source_status="simulated" if project.mode == "DEMO" else "ok",
        revision=project.revision,
    )


@router.post("/corridors/{corridor_id}/features", response_model=CorridorFeatureRead, status_code=status.HTTP_201_CREATED)
def add_feature(
    project_id: str,
    corridor_id: str,
    payload: CorridorFeatureCreate,
    session: Session = Depends(get_session),
) -> CorridorFeatureRead:
    return CorridorFeatureRead.from_orm_row(GeographyService(session).add_feature(project_id, corridor_id, payload))


@router.get("/sites", response_model=ResultEnvelope[list[SiteRead]])
def list_sites(
    project_id: str,
    corridor_id: str | None = Query(default=None),
    session: Session = Depends(get_session),
) -> ResultEnvelope[list[SiteRead]]:
    project = ProjectService(session).get_project(project_id)
    rows = GeographyService(session).list_sites(project_id, corridor_id=corridor_id)
    items = [SiteRead.from_orm_row(r) for r in rows]
    return ResultEnvelope(
        data=items,
        units={"centre_m": "m", "accuracy_m": "m"},
        sample_count=len(items),
        source_status="simulated" if project.mode == "DEMO" else ("ok" if items else "unknown"),
        revision=project.revision,
    )


@router.post("/sites", response_model=SiteRead, status_code=status.HTTP_201_CREATED)
def create_site(
    project_id: str,
    payload: SiteCreate,
    request: Request,
    x_request_id: str | None = Header(default=None, alias="X-Request-Id"),
    session: Session = Depends(get_session),
) -> SiteRead | JSONResponse:
    fp, cached_status, cached_body = check_idempotency(
        session, project_id, x_request_id, "POST", request.url.path, payload.model_dump(mode="json")
    )
    if cached_body is not None:
        return JSONResponse(status_code=cached_status or 201, content=cached_body, headers={"X-Idempotent-Replay": "true"})
    row = GeographyService(session).create_site(project_id, payload)
    body = SiteRead.from_orm_row(row).model_dump(mode="json")
    store_idempotency(session, project_id, x_request_id, fp, "POST", request.url.path, 201, body)
    session.commit()
    return SiteRead.from_orm_row(row)


@router.get("/sites/{site_id}", response_model=SiteRead)
def get_site(project_id: str, site_id: str, session: Session = Depends(get_session)) -> SiteRead:
    return SiteRead.from_orm_row(GeographyService(session).get_site(project_id, site_id))


@router.patch("/sites/{site_id}", response_model=SiteRead)
def patch_site(
    project_id: str, site_id: str, payload: SitePatch, session: Session = Depends(get_session)
) -> SiteRead:
    return SiteRead.from_orm_row(GeographyService(session).patch_site(project_id, site_id, payload))


@router.get("/imports/template")
def download_import_template(project_id: str, session: Session = Depends(get_session)) -> PlainTextResponse:
    ProjectService(session).get_project(project_id)
    body = f"{CSV_TEMPLATE_HEADER}\n{CSV_TEMPLATE_SAMPLE}\n"
    return PlainTextResponse(content=body, media_type="text/csv; charset=utf-8")


@router.post("/imports/preview", response_model=ResultEnvelope[dict])
def preview_import_route(
    project_id: str, payload: ImportPreviewRequest, session: Session = Depends(get_session)
) -> ResultEnvelope[dict]:
    project = ProjectService(session).get_project(project_id)
    res = GeographyService(session).preview_feature_import(
        project_id, payload.corridor_id, payload.format, payload.content
    )
    warnings = ["Imports are treated as data only and remain unverified until officer review."]
    if res["error_count"] > 0:
        warnings.append(f"{res['error_count']} invalid row(s) detected; review error file before commit.")
    return ResultEnvelope(
        data=res,
        sample_count=res["valid_count"],
        source_status="ok" if res["error_count"] == 0 else "partial",
        warnings=warnings,
        revision=project.revision,
    )


@router.post("/imports/commit", response_model=ResultEnvelope[dict])
def commit_import_route(
    project_id: str,
    payload: ImportCommitRequest,
    request: Request,
    x_request_id: str | None = Header(default=None, alias="X-Request-Id"),
    session: Session = Depends(get_session),
) -> ResultEnvelope[dict] | JSONResponse:
    fp, cached_status, cached_body = check_idempotency(
        session, project_id, x_request_id, "POST", request.url.path, payload.model_dump(mode="json")
    )
    if cached_body is not None:
        return JSONResponse(status_code=cached_status or 200, content=cached_body, headers={"X-Idempotent-Replay": "true"})
    res = GeographyService(session).commit_feature_import(
        project_id, payload.preview_id, actor_role=payload.actor_role, allow_partial=payload.allow_partial
    )
    project = ProjectService(session).get_project(project_id)
    env = ResultEnvelope(data=res, sample_count=res["inserted_count"], revision=project.revision)
    store_idempotency(
        session, project_id, x_request_id, fp, "POST", request.url.path, 200, env.model_dump(mode="json")
    )
    session.commit()
    return env


@router.get("/imports/{preview_id}/errors")
def download_import_errors(
    project_id: str, preview_id: str, session: Session = Depends(get_session)
) -> PlainTextResponse:
    ProjectService(session).get_project(project_id)
    preview = GeographyService(session).repo.get_preview(project_id, preview_id)
    if preview is None:
        raise NotFoundError("Import preview not found in this project.")
    csv_text = error_rows_to_csv(json.loads(preview.error_rows_json))
    return PlainTextResponse(content=csv_text, media_type="text/csv; charset=utf-8")


@router.get("/screening", response_model=ResultEnvelope[dict])
def get_screening(project_id: str, session: Session = Depends(get_session)) -> ResultEnvelope[dict]:
    project = ProjectService(session).get_project(project_id)
    geo = GeographyService(session)
    corridors = geo.list_corridors(project_id)
    sites = [
        {
            "id": s.id,
            "code": s.code,
            "name": s.name,
            "centre_m": s.centre_m,
            "users": json.loads(s.users_json or "[]"),
        }
        for s in geo.list_sites(project_id)
    ]

    # Collect concerns, visibility layouts and fleet coverage without hard import cycles.
    concerns: list[dict] = []
    vis_ids: set[str] = set()
    gps_ids: set[str] = set()
    try:
        from app.modules.audits.models import Finding

        rows = session.scalars(select(Finding).where(Finding.project_id == project_id)).all()
        concerns = [
            {
                "id": f.id,
                "site_id": f.site_id,
                "state": f.state,
                "origin": f.origin,
                "subject": f.subject,
                "night": f.night_status,
                "created_at": f.created_at.isoformat(),
            }
            for f in rows
        ]
    except Exception:
        pass
    try:
        from app.modules.visibility.models import VisibilityLayout

        for lay in session.scalars(select(VisibilityLayout).where(VisibilityLayout.project_id == project_id)).all():
            vis_ids.add(lay.site_id)
    except Exception:
        pass
    try:
        from app.modules.fleet.models import FleetPing

        for ping in session.scalars(select(FleetPing).where(FleetPing.project_id == project_id)).all():
            if ping.matched_site_id:
                gps_ids.add(ping.matched_site_id)
    except Exception:
        pass

    has_verified_limit = any(c.verified_speed_limit_kmh is not None for c in corridors)
    data = build_screening_worklist(
        sites,
        concerns,
        has_visibility_site_ids=vis_ids,
        has_gps_site_ids=gps_ids,
        has_verified_limit=has_verified_limit,
    )
    warnings = ["Speed data is optional; worklist ordering uses confirmed defects and vulnerable users only."]
    if project.mode == "DEMO":
        warnings.append("Synthetic example corridor — not real Indian accident locations.")
    return ResultEnvelope(
        data=data,
        sample_count=len(sites),
        source_status="simulated" if project.mode == "DEMO" else ("ok" if sites else "unknown"),
        warnings=warnings,
        revision=project.revision,
    )
