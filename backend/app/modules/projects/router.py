"""HTTP routes for projects, reset-demo, evidence, revisions, events and jobs."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Header, Query, Request, status
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.db import get_session
from app.domain.envelope import ResultEnvelope
from app.domain.jobs import check_idempotency, store_idempotency
from app.modules.projects.schemas import (
    EventRead,
    EvidenceRead,
    JobRead,
    ProjectCreate,
    ProjectRead,
    ResetDemoRequest,
    RevisionRead,
)
from app.modules.projects.service import ProjectService

router = APIRouter(prefix="/projects", tags=["projects"])


@router.get("", response_model=list[ProjectRead])
def list_projects(request: Request, session: Session = Depends(get_session)) -> list[ProjectRead]:
    scoped_pid = getattr(request.state, "session_project_id", None)
    rows = ProjectService(session).list_projects()
    if scoped_pid:
        rows = [p for p in rows if p.id == scoped_pid]
    return [ProjectRead.model_validate(p) for p in rows]


@router.post("", response_model=ProjectRead, status_code=status.HTTP_201_CREATED)
def create_project(
    payload: ProjectCreate,
    request: Request,
    x_request_id: str | None = Header(default=None, alias="X-Request-Id"),
    session: Session = Depends(get_session),
) -> ProjectRead | JSONResponse:
    req_id = x_request_id or payload.request_id
    fp, cached_status, cached_body = check_idempotency(
        session, "_projects", req_id, "POST", request.url.path, payload.model_dump(mode="json")
    )
    if cached_body is not None:
        return JSONResponse(
            status_code=cached_status or 201,
            content=cached_body,
            headers={"X-Idempotent-Replay": "true"},
        )
    project = ProjectService(session).create_project(payload)
    body = ProjectRead.model_validate(project).model_dump(mode="json")
    store_idempotency(session, "_projects", req_id, fp, "POST", request.url.path, 201, body)
    session.commit()
    return ProjectRead.model_validate(project)


@router.get("/{project_id}", response_model=ProjectRead)
def get_project(project_id: str, session: Session = Depends(get_session)) -> ProjectRead:
    return ProjectRead.model_validate(ProjectService(session).get_project(project_id))


@router.post("/{project_id}/reset-demo", response_model=ResultEnvelope[ProjectRead])
def reset_demo(
    project_id: str,
    payload: ResetDemoRequest,
    request: Request,
    x_request_id: str | None = Header(default=None, alias="X-Request-Id"),
    session: Session = Depends(get_session),
) -> ResultEnvelope[ProjectRead] | JSONResponse:
    fp, cached_status, cached_body = check_idempotency(
        session, project_id, x_request_id, "POST", request.url.path, payload.model_dump(mode="json")
    )
    if cached_body is not None:
        return JSONResponse(
            status_code=cached_status or 200,
            content=cached_body,
            headers={"X-Idempotent-Replay": "true"},
        )
    settings = request.app.state.settings
    project = ProjectService(session).reset_demo(
        project_id,
        confirm=payload.confirm,
        actor_role=payload.actor_role,
        fixtures_dir=settings.fixtures_dir,
    )
    env = ResultEnvelope[ProjectRead](
        data=ProjectRead.model_validate(project),
        source_status="simulated",
        warnings=["Synthetic demo workspace reset. FIELD projects were not touched."],
        revision=project.revision,
    )
    store_idempotency(
        session, project_id, x_request_id, fp, "POST", request.url.path, 200, env.model_dump(mode="json")
    )
    session.commit()
    return env


@router.get("/{project_id}/evidence", response_model=ResultEnvelope[list[EvidenceRead]])
def list_evidence(
    project_id: str,
    site_id: str | None = Query(default=None),
    module: str | None = Query(default=None),
    origin: str | None = Query(default=None),
    method: str | None = Query(default=None),
    session: Session = Depends(get_session),
) -> ResultEnvelope[list[EvidenceRead]]:
    svc = ProjectService(session)
    project = svc.get_project(project_id)
    rows = svc.list_evidence(project_id, site_id=site_id, module=module, origin=origin, method=method)
    items = [EvidenceRead.from_orm_row(r) for r in rows]
    return ResultEnvelope(
        data=items,
        sample_count=len(items),
        source_status="simulated" if project.mode == "DEMO" else "ok",
        evidence_ids=[i.id for i in items],
        revision=project.revision,
    )


@router.get("/{project_id}/revisions", response_model=ResultEnvelope[list[RevisionRead]])
def list_revisions(
    project_id: str,
    entity_type: str | None = Query(default=None),
    entity_id: str | None = Query(default=None),
    session: Session = Depends(get_session),
) -> ResultEnvelope[list[RevisionRead]]:
    svc = ProjectService(session)
    project = svc.get_project(project_id)
    rows = svc.list_revisions(project_id, entity_type=entity_type, entity_id=entity_id)
    items = [RevisionRead.from_orm_row(r) for r in rows]
    return ResultEnvelope(
        data=items,
        sample_count=len(items),
        source_status="simulated" if project.mode == "DEMO" else "ok",
        revision=project.revision,
    )


@router.get("/{project_id}/events", response_model=ResultEnvelope[list[EventRead]])
def list_events(
    project_id: str,
    limit: int = Query(default=200, ge=1, le=500),
    session: Session = Depends(get_session),
) -> ResultEnvelope[list[EventRead]]:
    svc = ProjectService(session)
    project = svc.get_project(project_id)
    rows = svc.list_events(project_id, limit=limit)
    items = [EventRead.from_orm_row(r) for r in rows]
    return ResultEnvelope(
        data=items,
        sample_count=len(items),
        source_status="simulated" if project.mode == "DEMO" else "ok",
        revision=project.revision,
    )


@router.get("/{project_id}/jobs", response_model=ResultEnvelope[list[JobRead]])
def list_jobs(
    project_id: str, session: Session = Depends(get_session)
) -> ResultEnvelope[list[JobRead]]:
    svc = ProjectService(session)
    project = svc.get_project(project_id)
    rows = svc.list_jobs(project_id)
    return ResultEnvelope(
        data=[JobRead.from_orm_row(r) for r in rows],
        sample_count=len(rows),
        revision=project.revision,
    )


@router.get("/{project_id}/jobs/{job_id}", response_model=JobRead)
def get_job(project_id: str, job_id: str, session: Session = Depends(get_session)) -> JobRead:
    return JobRead.from_orm_row(ProjectService(session).get_job(project_id, job_id))


@router.post("/{project_id}/jobs/{job_id}/cancel", response_model=JobRead)
def cancel_job(project_id: str, job_id: str, session: Session = Depends(get_session)) -> JobRead:
    return JobRead.from_orm_row(ProjectService(session).cancel_job(project_id, job_id))
