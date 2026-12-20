"""HTTP routes for work orders, follow-ups, comparisons and evaluation summary."""

from __future__ import annotations

import json
import uuid
from typing import Any

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_session, utc_now
from app.domain.envelope import ResultEnvelope
from app.domain.errors import NotFoundError, ValidationDomainError
from app.domain.jobs import bump_project_revision, record_event, record_evidence, record_revision
from app.modules.evaluation.comparisons import (
    compute_binary_adjusted_change,
    compute_distance_adjusted_change,
)
from app.modules.evaluation.models import EvaluationComparison, FollowUp, WorkOrder
from app.modules.geography.service import GeographyService
from app.modules.projects.service import ProjectService
from app.modules.visibility.models import VisibilityComparison

router = APIRouter(prefix="/projects/{project_id}", tags=["evaluation"])


class WorkOrderCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    site_id: str
    plan_id: str | None = None
    option_code: str | None = None
    title: str = Field(min_length=1, max_length=160)
    estimated_cost_inr: int = Field(ge=0)
    actual_cost_inr: int | None = Field(default=None, ge=0)
    implementation_date: str | None = None
    scheduled_check_date: str | None = None
    responsible_role: str = "district_engineer"
    notes: str = ""


class WorkOrderPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    state: str | None = None
    actual_cost_inr: int | None = Field(default=None, ge=0)
    implementation_date: str | None = None
    scheduled_check_date: str | None = None
    responsible_role: str | None = None
    notes: str | None = None


class FollowUpCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    site_id: str
    work_order_id: str | None = None
    outcome_kind: str = "visibility_measured"
    observed_at: str
    time_of_day: str = "day"
    method: str = "manual"
    measured_value: float | None = None
    units: str = "m"
    observer_role: str = Field(min_length=1, max_length=100)
    notes: str = ""
    origin: str = "measured"


class ReopenRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    actor_role: str = Field(min_length=1, max_length=100)
    reason: str = Field(min_length=1, max_length=400)


class BinaryComparisonRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(default="Synthetic count comparison", min_length=1, max_length=160)
    label: str = "Unrelated synthetic teaching example, not outcomes of proposed work orders"
    treated_site: str = "treated"
    comparison_site: str | None = "comparison"
    treated_before: list[int] | None = None
    treated_after: list[int] | None = None
    comparison_before: list[int] | None = None
    comparison_after: list[int] | None = None
    method_treated: str = "video"
    method_comparison: str = "video"
    direction_treated: str = "inbound"
    direction_comparison: str = "inbound"
    target_before: float | None = 40.0
    target_after: float | None = 40.0
    time_band_treated: str = "day"
    time_band_comparison: str = "day"
    class_scope_treated: str = "all"
    class_scope_comparison: str = "all"
    blocks: list[dict[str, float]] | None = None
    save: bool = False


def _ser_wo(r: WorkOrder) -> dict[str, Any]:
    return {
        "id": r.id,
        "site_id": r.site_id,
        "plan_id": r.plan_id,
        "option_code": r.option_code,
        "title": r.title,
        "state": r.state,
        "estimated_cost_inr": r.estimated_cost_inr,
        "actual_cost_inr": r.actual_cost_inr,
        "implementation_date": r.implementation_date,
        "scheduled_check_date": r.scheduled_check_date,
        "responsible_role": r.responsible_role,
        "notes": r.notes,
        "revision": r.revision,
        "created_at": r.created_at.isoformat(),
        "updated_at": r.updated_at.isoformat(),
    }


def _ser_fu(r: FollowUp) -> dict[str, Any]:
    return {
        "id": r.id,
        "site_id": r.site_id,
        "work_order_id": r.work_order_id,
        "outcome_kind": r.outcome_kind,
        "status": r.status,
        "observed_at": r.observed_at,
        "time_of_day": r.time_of_day,
        "method": r.method,
        "measured_value": r.measured_value,
        "units": r.units,
        "observer_role": r.observer_role,
        "reopen_reason": r.reopen_reason,
        "notes": r.notes,
        "origin": r.origin,
        "revision": r.revision,
        "created_at": r.created_at.isoformat(),
        "updated_at": r.updated_at.isoformat(),
    }


@router.get("/work-orders", response_model=ResultEnvelope[list[dict]])
def list_work_orders(project_id: str, session: Session = Depends(get_session)) -> ResultEnvelope[list[dict]]:
    project = ProjectService(session).get_project(project_id)
    rows = session.scalars(
        select(WorkOrder).where(WorkOrder.project_id == project_id).order_by(WorkOrder.created_at.desc())
    ).all()
    return ResultEnvelope(data=[_ser_wo(r) for r in rows], sample_count=len(rows), revision=project.revision)


@router.post("/work-orders", status_code=status.HTTP_201_CREATED)
def create_work_order(
    project_id: str, payload: WorkOrderCreate, session: Session = Depends(get_session)
) -> dict[str, Any]:
    project = ProjectService(session).get_project(project_id)
    site = GeographyService(session).get_site(project_id, payload.site_id)
    now = utc_now()
    row = WorkOrder(
        id=f"wo_{uuid.uuid4().hex[:12]}",
        project_id=project_id,
        site_id=site.id,
        plan_id=payload.plan_id,
        option_code=payload.option_code,
        title=payload.title.strip(),
        state="draft",
        estimated_cost_inr=payload.estimated_cost_inr,
        actual_cost_inr=payload.actual_cost_inr,
        implementation_date=payload.implementation_date,
        scheduled_check_date=payload.scheduled_check_date,
        responsible_role=payload.responsible_role,
        notes=payload.notes,
        revision=1,
        created_at=now,
        updated_at=now,
    )
    session.add(row)
    bump_project_revision(session, project)
    session.commit()
    return _ser_wo(row)


@router.patch("/work-orders/{wo_id}")
def patch_work_order(
    project_id: str, wo_id: str, payload: WorkOrderPatch, session: Session = Depends(get_session)
) -> dict[str, Any]:
    ProjectService(session).get_project(project_id)
    row = session.scalars(
        select(WorkOrder).where(WorkOrder.id == wo_id, WorkOrder.project_id == project_id)
    ).first()
    if row is None:
        raise NotFoundError("Work order not found in this project.")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(row, k, v)
    row.revision += 1
    row.updated_at = utc_now()
    session.commit()
    return _ser_wo(row)


@router.get("/follow-ups", response_model=ResultEnvelope[list[dict]])
def list_follow_ups(project_id: str, session: Session = Depends(get_session)) -> ResultEnvelope[list[dict]]:
    project = ProjectService(session).get_project(project_id)
    rows = session.scalars(
        select(FollowUp).where(FollowUp.project_id == project_id).order_by(FollowUp.created_at.desc())
    ).all()
    return ResultEnvelope(data=[_ser_fu(r) for r in rows], sample_count=len(rows), revision=project.revision)


@router.post("/follow-ups", status_code=status.HTTP_201_CREATED)
def create_follow_up(
    project_id: str, payload: FollowUpCreate, session: Session = Depends(get_session)
) -> dict[str, Any]:
    project = ProjectService(session).get_project(project_id)
    site = GeographyService(session).get_site(project_id, payload.site_id)
    now = utc_now()
    row = FollowUp(
        id=f"fu_{uuid.uuid4().hex[:12]}",
        project_id=project_id,
        site_id=site.id,
        work_order_id=payload.work_order_id,
        outcome_kind=payload.outcome_kind,
        status="recorded",
        observed_at=payload.observed_at,
        time_of_day=payload.time_of_day,
        method=payload.method,
        measured_value=payload.measured_value,
        units=payload.units,
        observer_role=payload.observer_role,
        notes=payload.notes,
        origin=payload.origin,
        revision=1,
        created_at=now,
        updated_at=now,
    )
    session.add(row)
    record_evidence(
        session,
        project_id=project_id,
        site_id=site.id,
        module="evaluation",
        origin=payload.origin,
        method="comparison" if payload.method == "comparison" else "manual",
        source=f"follow-up check ({payload.observer_role})",
        reviewer_role=payload.observer_role,
        units=payload.units,
        quality="fresh_observation",
        limitations="Independent check required; diagram edits alone do not realize improvements.",
        payload={"follow_up_id": row.id, "outcome_kind": row.outcome_kind, "value": row.measured_value},
    )
    bump_project_revision(session, project)
    session.commit()
    return _ser_fu(row)


@router.post("/follow-ups/{fu_id}/reopen")
def reopen_follow_up(
    project_id: str, fu_id: str, payload: ReopenRequest, session: Session = Depends(get_session)
) -> dict[str, Any]:
    project = ProjectService(session).get_project(project_id)
    row = session.scalars(
        select(FollowUp).where(FollowUp.id == fu_id, FollowUp.project_id == project_id)
    ).first()
    if row is None:
        raise NotFoundError("Follow-up not found in this project.")
    row.status = "reopened"
    row.reopen_reason = payload.reason.strip()
    row.revision += 1
    row.updated_at = utc_now()
    record_revision(
        session,
        project_id=project_id,
        entity_type="follow_up",
        entity_id=row.id,
        revision_num=row.revision,
        actor_role=payload.actor_role,
        summary=f"Follow-up reopened: {payload.reason[:120]}",
        snapshot=_ser_fu(row),
    )
    record_event(
        session,
        project_id=project_id,
        event_type="follow_up_reopened",
        entity_type="follow_up",
        entity_id=row.id,
        actor_role=payload.actor_role,
        message=f"Follow-up {row.id} reopened: {payload.reason[:200]}",
    )
    bump_project_revision(session, project)
    session.commit()
    return _ser_fu(row)


@router.get("/comparisons", response_model=ResultEnvelope[list[dict]])
def list_comparisons(project_id: str, session: Session = Depends(get_session)) -> ResultEnvelope[list[dict]]:
    project = ProjectService(session).get_project(project_id)
    rows = session.scalars(
        select(EvaluationComparison)
        .where(EvaluationComparison.project_id == project_id)
        .order_by(EvaluationComparison.created_at.desc())
    ).all()
    items = [
        {
            "id": r.id,
            "name": r.name,
            "label": r.label,
            "origin": r.origin,
            "result": json.loads(r.result_json),
            "created_at": r.created_at.isoformat(),
        }
        for r in rows
    ]
    return ResultEnvelope(data=items, sample_count=len(items), revision=project.revision)


@router.post("/comparisons/compute", response_model=ResultEnvelope[dict])
def compute_comparison_route(
    project_id: str, payload: BinaryComparisonRequest, session: Session = Depends(get_session)
) -> ResultEnvelope[dict]:
    project = ProjectService(session).get_project(project_id)

    def _pair(raw: list[int] | None) -> tuple[int, int] | None:
        if raw is None:
            return None
        if len(raw) != 2:
            raise ValidationDomainError("Count pairs must be [above_target, valid_observations].")
        return (int(raw[0]), int(raw[1]))

    res = compute_binary_adjusted_change(
        treated_before=_pair(payload.treated_before),
        treated_after=_pair(payload.treated_after),
        comparison_before=_pair(payload.comparison_before),
        comparison_after=_pair(payload.comparison_after),
        treated_site=payload.treated_site,
        comparison_site=payload.comparison_site,
        method_treated=payload.method_treated,
        method_comparison=payload.method_comparison,
        direction_treated=payload.direction_treated,
        direction_comparison=payload.direction_comparison,
        target_before=payload.target_before,
        target_after=payload.target_after,
        time_band_treated=payload.time_band_treated,
        time_band_comparison=payload.time_band_comparison,
        class_scope_treated=payload.class_scope_treated,
        class_scope_comparison=payload.class_scope_comparison,
        blocks=payload.blocks,
    )
    res["label"] = payload.label
    if payload.save:
        session.add(
            EvaluationComparison(
                id=f"evc_{uuid.uuid4().hex[:12]}",
                project_id=project_id,
                name=payload.name,
                label=payload.label,
                origin="simulated" if project.mode == "DEMO" else "measured",
                result_json=json.dumps(res),
                created_at=utc_now(),
            )
        )
        bump_project_revision(session, project)
        session.commit()
    return ResultEnvelope(
        data=res,
        units={"change": "percentage_points"},
        source_status="simulated" if project.mode == "DEMO" else ("ok" if not res["adjusted_suppressed"] else "insufficient"),
        warnings=[res["interpretation"]],
        revision=project.revision,
    )


@router.get("/evaluation/summary", response_model=ResultEnvelope[dict])
def evaluation_summary(project_id: str, session: Session = Depends(get_session)) -> ResultEnvelope[dict]:
    project = ProjectService(session).get_project(project_id)
    work_orders = session.scalars(select(WorkOrder).where(WorkOrder.project_id == project_id)).all()
    follow_ups = session.scalars(select(FollowUp).where(FollowUp.project_id == project_id)).all()
    eval_comps = session.scalars(
        select(EvaluationComparison).where(EvaluationComparison.project_id == project_id)
    ).all()
    vis_comps = session.scalars(
        select(VisibilityComparison).where(VisibilityComparison.project_id == project_id)
    ).all()

    model_gains = [
        {
            "id": vc.id,
            "name": vc.name,
            "site_id": vc.site_id,
            **compute_distance_adjusted_change(
                treated_before_m=float(json.loads(vc.snapshot_json)["baseline"]["right"]["uninterrupted_m"]),
                treated_after_m=float(json.loads(vc.snapshot_json)["proposed"]["right"]["uninterrupted_m"]),
                is_modelled=True,
                capped_at_window_m=float(json.loads(vc.snapshot_json)["baseline"]["window_m"]),
            ),
        }
        for vc in vis_comps
    ]

    return ResultEnvelope(
        data={
            "work_order_count": len(work_orders),
            "follow_up_count": len(follow_ups),
            "open_reopened_count": sum(1 for f in follow_ups if f.status == "reopened"),
            "separate_visibility_model_outcomes": model_gains,
            "separate_speed_count_comparisons": [
                {"id": c.id, "name": c.name, "label": c.label, "origin": c.origin, "result": json.loads(c.result_json)}
                for c in eval_comps
            ],
            "separation_notice": (
                "Modelled sight-line changes, measured field outcomes and synthetic teaching speed examples "
                "are kept strictly separate. Never combine them into a real-world effectiveness claim or lives saved."
            ),
        },
        sample_count=len(follow_ups) + len(eval_comps),
        source_status="simulated" if project.mode == "DEMO" else "ok",
        warnings=["No lives saved or injury reductions are claimed."],
        revision=project.revision,
    )
