"""HTTP routes and service logic for ClearCorner junction visibility."""

from __future__ import annotations

import json
import uuid
from typing import Any

from fastapi import APIRouter, Depends, Header, Request, status
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_session, utc_now
from app.domain.envelope import ResultEnvelope
from app.domain.errors import ConflictError, NotFoundError, ValidationDomainError
from app.domain.jobs import (
    bump_project_revision,
    check_idempotency,
    record_evidence,
    record_revision,
    store_idempotency,
)
from app.modules.geography.service import GeographyService
from app.modules.projects.service import ProjectService
from app.modules.visibility.models import VisibilityComparison, VisibilityLayout
from app.modules.visibility.projection import LIMITATIONS_NOTICE, Obstacle, SceneGeometry, solve_visibility
from app.modules.visibility.scenarios import compare_scenes, rank_single_object_toggles
from app.modules.visibility.schemas import (
    LayoutCloneRequest,
    LayoutCompareRequest,
    LayoutCreate,
    LayoutPatch,
    LayoutRead,
    VisibilitySolveRequest,
)

router = APIRouter(prefix="/projects/{project_id}", tags=["visibility"])

# In-memory cache keyed by full input hash (deterministic pure geometry).
_SOLVE_CACHE: dict[str, dict[str, Any]] = {}


def _scene_from_row(row: VisibilityLayout) -> SceneGeometry:
    obs_list = json.loads(row.obstacles_json or "[]")
    return SceneGeometry(
        near_edge_m=row.near_edge_m,
        right_lane_m=row.right_lane_m,
        left_lane_m=row.left_lane_m,
        window_m=row.window_m,
        setback_m=row.setback_m,
        obstacles=tuple(
            Obstacle(
                id=o["id"],
                side=o["side"],
                x_min=float(o["bounds"][0]),
                x_max=float(o["bounds"][1]),
                y_min=float(o["bounds"][2]),
                y_max=float(o["bounds"][3]),
                label=o.get("label", o["id"]),
                source=o.get("source", row.source),
                origin=o.get("origin", row.origin),
            )
            for o in obs_list
        ),
    )


def _cached_solve(scene: SceneGeometry) -> dict[str, Any]:
    key = scene.input_revision_hash()
    if key not in _SOLVE_CACHE:
        if len(_SOLVE_CACHE) > 512:
            _SOLVE_CACHE.clear()
        _SOLVE_CACHE[key] = solve_visibility(scene)
    return _SOLVE_CACHE[key]


def _get_layout_scoped(session: Session, project_id: str, site_id: str, layout_id: str) -> VisibilityLayout:
    stmt = select(VisibilityLayout).where(
        VisibilityLayout.id == layout_id,
        VisibilityLayout.project_id == project_id,
        VisibilityLayout.site_id == site_id,
    )
    row = session.scalars(stmt).first()
    if row is None:
        raise NotFoundError("Visibility layout not found for this site/project.")
    return row


@router.post("/visibility/solve", response_model=ResultEnvelope[dict])
def solve_stateless(
    project_id: str, payload: VisibilitySolveRequest, session: Session = Depends(get_session)
) -> ResultEnvelope[dict]:
    project = ProjectService(session).get_project(project_id)
    scene = payload.to_scene()
    try:
        solved = dict(_cached_solve(scene))
        ablation = rank_single_object_toggles(scene) if payload.include_ablation else []
    except ValueError as exc:
        raise ValidationDomainError(str(exc)) from exc
    solved["ablation"] = ablation
    if payload.client_seq is not None:
        solved["client_seq"] = payload.client_seq
    return ResultEnvelope(
        data=solved,
        units={"distance": "m"},
        sample_count=len(payload.obstacles),
        source_status="simulated" if project.mode == "DEMO" else "assumed",
        warnings=[LIMITATIONS_NOTICE],
        revision=project.revision,
    )


@router.get("/sites/{site_id}/layouts", response_model=ResultEnvelope[list[LayoutRead]])
def list_layouts(
    project_id: str, site_id: str, session: Session = Depends(get_session)
) -> ResultEnvelope[list[LayoutRead]]:
    project = ProjectService(session).get_project(project_id)
    site = GeographyService(session).get_site(project_id, site_id)
    stmt = (
        select(VisibilityLayout)
        .where(VisibilityLayout.project_id == project_id, VisibilityLayout.site_id == site.id)
        .order_by(VisibilityLayout.is_baseline.desc(), VisibilityLayout.created_at.asc())
    )
    rows = list(session.scalars(stmt))
    items = [LayoutRead.from_orm_row(r, _cached_solve(_scene_from_row(r))) for r in rows]
    return ResultEnvelope(
        data=items,
        units={"distance": "m"},
        sample_count=len(items),
        source_status="simulated" if project.mode == "DEMO" else ("ok" if items else "unknown"),
        warnings=[LIMITATIONS_NOTICE],
        revision=project.revision,
    )


@router.post("/sites/{site_id}/layouts", response_model=LayoutRead, status_code=status.HTTP_201_CREATED)
def create_layout(
    project_id: str,
    site_id: str,
    payload: LayoutCreate,
    request: Request,
    x_request_id: str | None = Header(default=None, alias="X-Request-Id"),
    session: Session = Depends(get_session),
) -> LayoutRead | JSONResponse:
    fp, cached_status, cached_body = check_idempotency(
        session, project_id, x_request_id, "POST", request.url.path, payload.model_dump(mode="json")
    )
    if cached_body is not None:
        return JSONResponse(status_code=cached_status or 201, content=cached_body, headers={"X-Idempotent-Replay": "true"})

    project = ProjectService(session).get_project(project_id)
    site = GeographyService(session).get_site(project_id, site_id)
    scene = SceneGeometry(
        near_edge_m=payload.near_edge_m,
        right_lane_m=payload.right_lane_m,
        left_lane_m=payload.left_lane_m,
        window_m=payload.window_m,
        setback_m=payload.setback_m,
        obstacles=tuple(o.to_domain() for o in payload.obstacles),
    )
    try:
        solved = _cached_solve(scene)
    except ValueError as exc:
        raise ValidationDomainError(str(exc)) from exc

    now = utc_now()
    row = VisibilityLayout(
        id=f"lay_{uuid.uuid4().hex[:12]}",
        project_id=project_id,
        site_id=site.id,
        name=payload.name.strip(),
        is_baseline=payload.is_baseline,
        parent_layout_id=None,
        near_edge_m=payload.near_edge_m,
        right_lane_m=payload.right_lane_m,
        left_lane_m=payload.left_lane_m,
        window_m=payload.window_m,
        setback_m=payload.setback_m,
        obstacles_json=json.dumps([o.model_dump() for o in payload.obstacles]),
        origin=payload.origin,
        source=payload.source,
        notes=payload.notes,
        revision=1,
        created_at=now,
        updated_at=now,
    )
    session.add(row)
    bump_project_revision(session, project)
    record_evidence(
        session,
        project_id=project_id,
        site_id=site.id,
        module="visibility",
        origin=payload.origin,
        method="geometry",
        source=payload.source,
        units="m",
        quality="scenario" if not payload.is_baseline else ("simulated" if project.mode == "DEMO" else "measured_input"),
        sample_size=len(payload.obstacles),
        limitations=LIMITATIONS_NOTICE,
        formula="d = abs(x) * L / y (corner projection intersected with [0, window])",
        formula_version="clearcorner-2d-v1",
        payload={"layout_id": row.id, "input_hash": solved["input_hash"], "left_m": solved["left"]["uninterrupted_m"], "right_m": solved["right"]["uninterrupted_m"]},
    )
    body = LayoutRead.from_orm_row(row, solved).model_dump(mode="json")
    store_idempotency(session, project_id, x_request_id, fp, "POST", request.url.path, 201, body)
    session.commit()
    return LayoutRead.from_orm_row(row, solved)


@router.get("/sites/{site_id}/layouts/{layout_id}", response_model=LayoutRead)
def get_layout(
    project_id: str, site_id: str, layout_id: str, session: Session = Depends(get_session)
) -> LayoutRead:
    site = GeographyService(session).get_site(project_id, site_id)
    row = _get_layout_scoped(session, project_id, site.id, layout_id)
    return LayoutRead.from_orm_row(row, _cached_solve(_scene_from_row(row)))


@router.patch("/sites/{site_id}/layouts/{layout_id}", response_model=LayoutRead)
def patch_layout(
    project_id: str,
    site_id: str,
    layout_id: str,
    payload: LayoutPatch,
    session: Session = Depends(get_session),
) -> LayoutRead:
    project = ProjectService(session).get_project(project_id)
    site = GeographyService(session).get_site(project_id, site_id)
    row = _get_layout_scoped(session, project_id, site.id, layout_id)
    if payload.expected_revision is not None and payload.expected_revision != row.revision:
        raise ConflictError(
            f"Stale revision (expected {payload.expected_revision}, current {row.revision}).",
            code="stale_revision",
        )
    if payload.name is not None:
        row.name = payload.name.strip()
    if payload.near_edge_m is not None:
        row.near_edge_m = payload.near_edge_m
    if payload.right_lane_m is not None:
        row.right_lane_m = payload.right_lane_m
    if payload.left_lane_m is not None:
        row.left_lane_m = payload.left_lane_m
    if payload.window_m is not None:
        row.window_m = payload.window_m
    if payload.setback_m is not None:
        row.setback_m = payload.setback_m
    if payload.obstacles is not None:
        row.obstacles_json = json.dumps([o.model_dump() for o in payload.obstacles])
    if payload.notes is not None:
        row.notes = payload.notes
    try:
        solved = _cached_solve(_scene_from_row(row))
    except ValueError as exc:
        session.rollback()
        raise ValidationDomainError(str(exc)) from exc
    row.revision += 1
    row.updated_at = utc_now()
    bump_project_revision(session, project)
    record_revision(
        session,
        project_id=project_id,
        entity_type="visibility_layout",
        entity_id=row.id,
        revision_num=row.revision,
        actor_role=payload.actor_role,
        summary="Updated visibility layout.",
        snapshot={"input_hash": solved["input_hash"], "name": row.name},
    )
    session.commit()
    return LayoutRead.from_orm_row(row, solved)


@router.post("/sites/{site_id}/layouts/{layout_id}/clone", response_model=LayoutRead, status_code=status.HTTP_201_CREATED)
def clone_layout(
    project_id: str,
    site_id: str,
    layout_id: str,
    payload: LayoutCloneRequest,
    session: Session = Depends(get_session),
) -> LayoutRead:
    project = ProjectService(session).get_project(project_id)
    site = GeographyService(session).get_site(project_id, site_id)
    src = _get_layout_scoped(session, project_id, site.id, layout_id)
    now = utc_now()
    cloned = VisibilityLayout(
        id=f"lay_{uuid.uuid4().hex[:12]}",
        project_id=project_id,
        site_id=site.id,
        name=payload.name.strip(),
        is_baseline=False,
        parent_layout_id=src.id,
        near_edge_m=src.near_edge_m,
        right_lane_m=src.right_lane_m,
        left_lane_m=src.left_lane_m,
        window_m=src.window_m,
        setback_m=src.setback_m,
        obstacles_json=src.obstacles_json,
        origin="assumed",
        source=f"cloned from {src.id}",
        notes=src.notes,
        revision=1,
        created_at=now,
        updated_at=now,
    )
    session.add(cloned)
    bump_project_revision(session, project)
    session.commit()
    return LayoutRead.from_orm_row(cloned, _cached_solve(_scene_from_row(cloned)))


@router.post("/sites/{site_id}/layouts/compare", response_model=ResultEnvelope[dict])
def compare_layouts(
    project_id: str,
    site_id: str,
    payload: LayoutCompareRequest,
    session: Session = Depends(get_session),
) -> ResultEnvelope[dict]:
    project = ProjectService(session).get_project(project_id)
    site = GeographyService(session).get_site(project_id, site_id)
    base_row = _get_layout_scoped(session, project_id, site.id, payload.baseline_layout_id)
    prop_row = _get_layout_scoped(session, project_id, site.id, payload.proposed_layout_id)
    diff = compare_scenes(_scene_from_row(base_row), _scene_from_row(prop_row))
    comp = VisibilityComparison(
        id=f"cmp_{uuid.uuid4().hex[:12]}",
        project_id=project_id,
        site_id=site.id,
        name=payload.name.strip(),
        baseline_layout_id=base_row.id,
        proposed_layout_id=prop_row.id,
        delta_left_m=float(diff["delta_left_m"]),
        delta_right_m=float(diff["delta_right_m"]),
        snapshot_json=json.dumps(diff),
        actor_role=payload.actor_role,
        created_at=utc_now(),
    )
    session.add(comp)
    bump_project_revision(session, project)
    session.commit()
    return ResultEnvelope(
        data={
            "comparison_id": comp.id,
            "name": comp.name,
            "site_id": site.id,
            "baseline_layout_id": base_row.id,
            "proposed_layout_id": prop_row.id,
            **diff,
        },
        units={"distance": "m"},
        source_status="simulated" if project.mode == "DEMO" else "assumed",
        warnings=[LIMITATIONS_NOTICE, "Modelled scenario difference only; does not alter observed site."],
        revision=project.revision,
    )


@router.get("/sites/{site_id}/layouts/comparisons", response_model=ResultEnvelope[list[dict]])
def list_comparisons(
    project_id: str, site_id: str, session: Session = Depends(get_session)
) -> ResultEnvelope[list[dict]]:
    project = ProjectService(session).get_project(project_id)
    site = GeographyService(session).get_site(project_id, site_id)
    stmt = (
        select(VisibilityComparison)
        .where(VisibilityComparison.project_id == project_id, VisibilityComparison.site_id == site.id)
        .order_by(VisibilityComparison.created_at.desc())
    )
    rows = list(session.scalars(stmt))
    items = [
        {
            "id": r.id,
            "name": r.name,
            "site_id": r.site_id,
            "baseline_layout_id": r.baseline_layout_id,
            "proposed_layout_id": r.proposed_layout_id,
            "delta_left_m": r.delta_left_m,
            "delta_right_m": r.delta_right_m,
            "actor_role": r.actor_role,
            "created_at": r.created_at.isoformat(),
            "snapshot": json.loads(r.snapshot_json),
        }
        for r in rows
    ]
    return ResultEnvelope(
        data=items,
        units={"distance": "m"},
        sample_count=len(items),
        source_status="simulated" if project.mode == "DEMO" else "ok",
        revision=project.revision,
    )
