"""HTTP routes for planner options, budget solving, plan review and ABCDE camera extension."""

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
from app.domain.errors import ConflictError, NotFoundError, ValidationDomainError
from app.domain.jobs import bump_project_revision, record_event, record_evidence, record_revision
from app.modules.audits.models import Finding
from app.modules.geography.service import GeographyService
from app.modules.planning.models import PlannerOption, PlannerPlan
from app.modules.planning.optimizer import PlanOption, solve_budget_plan, solve_camera_extension
from app.modules.projects.service import ProjectService

router = APIRouter(prefix="/projects/{project_id}", tags=["planning"])


class OptionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str = Field(min_length=1, max_length=32)
    site_id: str
    name: str = Field(min_length=1, max_length=160)
    scope: str = ""
    beneficiary_group: str = "all road users"
    conflict_group: str | None = None
    prerequisites: list[str] = Field(default_factory=list)
    linked_finding_id: str | None = None
    upfront_inr: int = Field(ge=0)
    annual_inr: int = Field(ge=0)
    price_source: str = "manual quote"
    price_date: str = "2026-12-19"
    price_confirmed: bool = True
    confidence: str = "assumed"
    low_points: int = Field(ge=0)
    high_points: int = Field(ge=0)
    point_rubric: str = ""
    review_owner: str = "district_engineer"
    followup_measure: str = "Post-work field check"
    origin: str = "assumed"


class OptionPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    upfront_inr: int | None = Field(default=None, ge=0)
    annual_inr: int | None = Field(default=None, ge=0)
    price_confirmed: bool | None = None
    price_source: str | None = None
    low_points: int | None = Field(default=None, ge=0)
    high_points: int | None = Field(default=None, ge=0)
    expected_revision: int | None = None


class PlanSolveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    budget_inr: int = Field(ge=0)
    horizon_years: int = Field(default=1, ge=1)
    reserve_inr: int = Field(default=0, ge=0)
    mandatory_sites: list[str] = Field(default_factory=list)
    save_as_name: str | None = None


class PlanReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    state: str = Field(pattern="^(proposed|approved|deferred|rejected)$")
    reviewer_role: str = Field(min_length=1, max_length=100)
    review_notes: str = ""
    expected_revision: int | None = None


class CameraExtensionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sites: str = "ABCDE"
    count: int = Field(default=3, ge=1)
    pair_weights: dict[str, str | float | int]
    dry: list[str | float]
    stress: list[str | float]
    required_pair: str | None = None


def _serialize_option(r: PlannerOption, site_code: str) -> dict[str, Any]:
    return {
        "id": r.id,
        "code": r.code,
        "site_id": r.site_id,
        "site_code": site_code,
        "name": r.name,
        "scope": r.scope,
        "beneficiary_group": r.beneficiary_group,
        "conflict_group": r.conflict_group,
        "prerequisites": json.loads(r.prerequisites_json or "[]"),
        "linked_finding_id": r.linked_finding_id,
        "upfront_inr": r.upfront_inr,
        "annual_inr": r.annual_inr,
        "price_source": r.price_source,
        "price_date": r.price_date,
        "price_confirmed": bool(r.price_confirmed),
        "confidence": r.confidence,
        "low_points": r.low_points,
        "high_points": r.high_points,
        "point_rubric": r.point_rubric,
        "review_owner": r.review_owner,
        "followup_measure": r.followup_measure,
        "origin": r.origin,
        "revision": r.revision,
    }


def _serialize_plan(r: PlannerPlan) -> dict[str, Any]:
    return {
        "id": r.id,
        "project_id": r.project_id,
        "name": r.name,
        "state": r.state,
        "budget_inr": r.budget_inr,
        "reserve_inr": r.reserve_inr,
        "horizon_years": r.horizon_years,
        "mandatory_sites": json.loads(r.mandatory_sites_json or "[]"),
        "selected_codes": json.loads(r.selected_codes_json or "[]"),
        "result": json.loads(r.result_json),
        "reviewer_role": r.reviewer_role,
        "review_notes": r.review_notes,
        "revision": r.revision,
        "created_at": r.created_at.isoformat(),
        "updated_at": r.updated_at.isoformat(),
    }


def _build_domain_options(session: Session, project_id: str) -> tuple[list[PlanOption], dict[str, str]]:
    sites = GeographyService(session).list_sites(project_id)
    site_code_by_id = {s.id: s.code for s in sites}
    findings = {
        f.id: f for f in session.scalars(select(Finding).where(Finding.project_id == project_id)).all()
    }
    confirmed_site_ids = {
        f.site_id for f in findings.values() if f.state in {"confirmed", "proposed", "approved"}
    }
    opt_rows = session.scalars(
        select(PlannerOption).where(PlannerOption.project_id == project_id).order_by(PlannerOption.code.asc())
    ).all()
    out: list[PlanOption] = []
    for r in opt_rows:
        linked_ok = r.site_id in confirmed_site_ids
        if r.linked_finding_id and r.linked_finding_id in findings:
            linked_ok = findings[r.linked_finding_id].state in {"confirmed", "proposed", "approved"}
        out.append(
            PlanOption(
                id=r.code,
                site=site_code_by_id.get(r.site_id, r.site_id),
                name=r.name,
                upfront_inr=r.upfront_inr,
                annual_inr=r.annual_inr,
                low_points=r.low_points,
                high_points=r.high_points,
                conflict_group=r.conflict_group,
                prerequisites=tuple(json.loads(r.prerequisites_json or "[]")),
                confirmed_concern=linked_ok,
                price_confirmed=bool(r.price_confirmed),
                origin=r.origin,
            )
        )
    return out, site_code_by_id


@router.get("/options", response_model=ResultEnvelope[list[dict]])
def list_options(project_id: str, session: Session = Depends(get_session)) -> ResultEnvelope[list[dict]]:
    project = ProjectService(session).get_project(project_id)
    sites = {s.id: s.code for s in GeographyService(session).list_sites(project_id)}
    rows = session.scalars(
        select(PlannerOption).where(PlannerOption.project_id == project_id).order_by(PlannerOption.code.asc())
    ).all()
    return ResultEnvelope(
        data=[_serialize_option(r, sites.get(r.site_id, r.site_id)) for r in rows],
        units={"cost": "INR", "points": "planning_points"},
        sample_count=len(rows),
        source_status="simulated" if project.mode == "DEMO" else ("ok" if rows else "unknown"),
        warnings=["Planning points reflect committee review priority, never crash probability."],
        revision=project.revision,
    )


@router.post("/options", status_code=status.HTTP_201_CREATED)
def create_option(
    project_id: str, payload: OptionCreate, session: Session = Depends(get_session)
) -> dict[str, Any]:
    project = ProjectService(session).get_project(project_id)
    site = GeographyService(session).get_site(project_id, payload.site_id)
    if payload.high_points < payload.low_points:
        raise ValidationDomainError("high_points must be >= low_points.")
    if payload.linked_finding_id:
        f = session.scalars(
            select(Finding).where(Finding.id == payload.linked_finding_id, Finding.project_id == project_id)
        ).first()
        if f is None:
            raise NotFoundError("Linked finding not found in this project.")
        if f.state == "rejected":
            raise ValidationDomainError("Rejected findings cannot enter the budget planner.")
    now = utc_now()
    row = PlannerOption(
        id=f"opt_{uuid.uuid4().hex[:12]}",
        project_id=project_id,
        code=payload.code.strip(),
        site_id=site.id,
        name=payload.name.strip(),
        scope=payload.scope,
        beneficiary_group=payload.beneficiary_group,
        conflict_group=payload.conflict_group,
        prerequisites_json=json.dumps(payload.prerequisites),
        linked_finding_id=payload.linked_finding_id,
        upfront_inr=payload.upfront_inr,
        annual_inr=payload.annual_inr,
        price_source=payload.price_source,
        price_date=payload.price_date,
        price_confirmed=payload.price_confirmed,
        confidence=payload.confidence,
        low_points=payload.low_points,
        high_points=payload.high_points,
        point_rubric=payload.point_rubric,
        review_owner=payload.review_owner,
        followup_measure=payload.followup_measure,
        origin=payload.origin,
        revision=1,
        created_at=now,
        updated_at=now,
    )
    session.add(row)
    bump_project_revision(session, project)
    session.commit()
    return _serialize_option(row, site.code)


@router.patch("/options/{option_id}")
def patch_option(
    project_id: str, option_id: str, payload: OptionPatch, session: Session = Depends(get_session)
) -> dict[str, Any]:
    ProjectService(session).get_project(project_id)
    row = session.scalars(
        select(PlannerOption).where(
            PlannerOption.project_id == project_id,
            (PlannerOption.id == option_id) | (PlannerOption.code == option_id),
        )
    ).first()
    if row is None:
        raise NotFoundError("Option not found in this project.")
    if payload.expected_revision is not None and payload.expected_revision != row.revision:
        raise ConflictError(f"Stale revision (expected {payload.expected_revision}, current {row.revision}).", code="stale_revision")
    for k, v in payload.model_dump(exclude_unset=True, exclude={"expected_revision"}).items():
        setattr(row, k, v)
    if row.high_points < row.low_points:
        session.rollback()
        raise ValidationDomainError("high_points must be >= low_points.")
    row.revision += 1
    row.updated_at = utc_now()
    session.commit()
    site = GeographyService(session).repo.get_site(project_id, row.site_id)
    return _serialize_option(row, site.code if site else row.site_id)


@router.post("/plans/solve", response_model=ResultEnvelope[dict])
def solve_plan_route(
    project_id: str, payload: PlanSolveRequest, session: Session = Depends(get_session)
) -> ResultEnvelope[dict]:
    project = ProjectService(session).get_project(project_id)
    domain_opts, _site_codes = _build_domain_options(session, project_id)
    try:
        res = solve_budget_plan(
            options=domain_opts,
            budget_inr=payload.budget_inr,
            horizon_years=payload.horizon_years,
            reserve_inr=payload.reserve_inr,
            mandatory_sites=payload.mandatory_sites,
        )
    except ValueError as exc:
        raise ValidationDomainError(str(exc)) from exc

    saved_plan_id = None
    if payload.save_as_name:
        now = utc_now()
        plan = PlannerPlan(
            id=f"pln_{uuid.uuid4().hex[:12]}",
            project_id=project_id,
            name=payload.save_as_name.strip(),
            state="proposed",
            budget_inr=payload.budget_inr,
            reserve_inr=payload.reserve_inr,
            horizon_years=payload.horizon_years,
            mandatory_sites_json=json.dumps(payload.mandatory_sites),
            selected_codes_json=json.dumps(res["selected_ids"]),
            result_json=json.dumps(res),
            revision=1,
            created_at=now,
            updated_at=now,
        )
        session.add(plan)
        saved_plan_id = plan.id
        # Create draft work orders (stage 08) without completing any finding!
        if res["selected_options"]:
            from app.modules.evaluation.models import WorkOrder

            for opt in res["selected_options"]:
                site_obj = GeographyService(session).repo.resolve_site(project_id, opt["site"])
                if site_obj:
                    session.add(
                        WorkOrder(
                            id=f"wo_{uuid.uuid4().hex[:12]}",
                            project_id=project_id,
                            site_id=site_obj.id,
                            plan_id=plan.id,
                            option_code=opt["id"],
                            title=opt["name"],
                            state="draft",
                            estimated_cost_inr=opt["horizon_cost_inr"],
                            actual_cost_inr=None,
                            responsible_role="district_engineer",
                            notes="Draft created from proposed plan; requires authority approval before execution.",
                            revision=1,
                            created_at=now,
                            updated_at=now,
                        )
                    )
        record_evidence(
            session,
            project_id=project_id,
            module="planning",
            origin="assumed",
            method="budget",
            source=f"budget solver ({res['solver']})",
            units="INR",
            quality="illustrative" if project.mode == "DEMO" else "scenario",
            sample_size=len(domain_opts),
            limitations="Planning points are committee preferences, not crash probabilities.",
            formula="max(sum(low_points), covered_sites, -cost, lex_ids) s.t. sum(cost)+reserve<=budget",
            formula_version="budget-v1",
            payload={"plan_id": plan.id, "selected": res["selected_ids"], "status": res["status"]},
        )
        bump_project_revision(session, project)
        session.commit()
    res["saved_plan_id"] = saved_plan_id
    return ResultEnvelope(
        data=res,
        units={"cost": "INR", "horizon": "years", "points": "planning_points"},
        sample_count=len(domain_opts),
        source_status="simulated" if project.mode == "DEMO" else ("ok" if res["status"] == "optimal" else res["status"]),
        warnings=["Software proposes review actions only. Qualified road authority approval is required."],
        revision=project.revision,
    )


@router.get("/plans", response_model=ResultEnvelope[list[dict]])
def list_plans(project_id: str, session: Session = Depends(get_session)) -> ResultEnvelope[list[dict]]:
    project = ProjectService(session).get_project(project_id)
    rows = session.scalars(
        select(PlannerPlan).where(PlannerPlan.project_id == project_id).order_by(PlannerPlan.created_at.desc())
    ).all()
    return ResultEnvelope(data=[_serialize_plan(r) for r in rows], sample_count=len(rows), revision=project.revision)


@router.get("/plans/{plan_id}")
def get_plan(project_id: str, plan_id: str, session: Session = Depends(get_session)) -> dict[str, Any]:
    ProjectService(session).get_project(project_id)
    row = session.scalars(
        select(PlannerPlan).where(PlannerPlan.id == plan_id, PlannerPlan.project_id == project_id)
    ).first()
    if row is None:
        raise NotFoundError("Plan not found in this project.")
    return _serialize_plan(row)


@router.post("/plans/{plan_id}/review")
def review_plan(
    project_id: str, plan_id: str, payload: PlanReviewRequest, session: Session = Depends(get_session)
) -> dict[str, Any]:
    project = ProjectService(session).get_project(project_id)
    row = session.scalars(
        select(PlannerPlan).where(PlannerPlan.id == plan_id, PlannerPlan.project_id == project_id)
    ).first()
    if row is None:
        raise NotFoundError("Plan not found in this project.")
    if payload.expected_revision is not None and payload.expected_revision != row.revision:
        raise ConflictError(
            f"Stale plan approval rejected (expected revision {payload.expected_revision}, current {row.revision}). Reload the latest plan first.",
            code="stale_revision",
        )
    row.state = payload.state
    row.reviewer_role = payload.reviewer_role
    row.review_notes = payload.review_notes
    row.revision += 1
    row.updated_at = utc_now()
    record_revision(
        session,
        project_id=project_id,
        entity_type="planner_plan",
        entity_id=row.id,
        revision_num=row.revision,
        actor_role=payload.reviewer_role,
        summary=f"Plan review state set to '{payload.state}'.",
        snapshot={"state": row.state, "reviewer_role": row.reviewer_role, "selected": json.loads(row.selected_codes_json)},
    )
    record_event(
        session,
        project_id=project_id,
        event_type="plan_reviewed",
        entity_type="planner_plan",
        entity_id=row.id,
        actor_role=payload.reviewer_role,
        message=f"Plan '{row.name}' marked {payload.state} by {payload.reviewer_role}.",
    )
    bump_project_revision(session, project)
    session.commit()
    return _serialize_plan(row)


@router.post("/plans/camera-extension", response_model=ResultEnvelope[dict])
def camera_extension_route(
    project_id: str, payload: CameraExtensionRequest, session: Session = Depends(get_session)
) -> ResultEnvelope[dict]:
    project = ProjectService(session).get_project(project_id)
    try:
        res = solve_camera_extension(
            sites=payload.sites,
            count=payload.count,
            pair_weights=payload.pair_weights,
            dry=payload.dry,
            stress=payload.stress,
            required_pair=payload.required_pair,
        )
    except (ValueError, Exception) as exc:
        raise ValidationDomainError(str(exc)) from exc
    return ResultEnvelope(
        data=res,
        units={"score": "weighted_endpoint_coverage"},
        sample_count=len(res["all_candidates"]),
        source_status="assumed",
        warnings=[res["disclaimer"]],
        revision=project.revision,
    )
