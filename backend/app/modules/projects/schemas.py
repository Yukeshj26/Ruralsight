"""Request / response schemas for projects, evidence, events, revisions and jobs."""

from __future__ import annotations

import json
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_serializer, field_validator

from app.domain.types import ProjectMode, normalise_project_name, to_ist_iso


class ProjectCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    mode: ProjectMode
    request_id: str | None = None

    @field_validator("name")
    @classmethod
    def _name(cls, value: str) -> str:
        return normalise_project_name(value)


class ProjectRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    mode: ProjectMode
    revision: int = 1
    seed_version: str | None = None
    created_at: datetime

    @field_serializer("created_at")
    def _iso(self, value: datetime) -> str:
        return value.isoformat()


class ResetDemoRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    confirm: bool = Field(default=False, description="Must be true to reset the selected DEMO project.")
    actor_role: str = "district_operator"


class EvidenceRead(BaseModel):
    id: str
    project_id: str
    site_id: str | None
    module: str
    origin: str
    method: str
    source: str
    reviewer_role: str
    recorded_at: str
    recorded_at_ist: str
    units: str
    quality: str
    sample_size: int | None
    limitations: str
    formula: str | None
    formula_version: str | None
    input_ids: list[str]
    derived_from_mixed_origins: bool
    payload: dict[str, Any]

    @classmethod
    def from_orm_row(cls, row: Any) -> EvidenceRead:
        return cls(
            id=row.id,
            project_id=row.project_id,
            site_id=row.site_id,
            module=row.module,
            origin=row.origin,
            method=row.method,
            source=row.source,
            reviewer_role=row.reviewer_role,
            recorded_at=row.recorded_at.isoformat(),
            recorded_at_ist=to_ist_iso(row.recorded_at),
            units=row.units,
            quality=row.quality,
            sample_size=row.sample_size,
            limitations=row.limitations,
            formula=row.formula,
            formula_version=row.formula_version,
            input_ids=json.loads(row.input_ids_json or "[]"),
            derived_from_mixed_origins=bool(row.derived_from_mixed_origins),
            payload=json.loads(row.payload_json or "{}"),
        )


class RevisionRead(BaseModel):
    id: str
    project_id: str
    entity_type: str
    entity_id: str
    revision_num: int
    actor_role: str
    summary: str
    snapshot: dict[str, Any]
    created_at: str
    created_at_ist: str

    @classmethod
    def from_orm_row(cls, row: Any) -> RevisionRead:
        return cls(
            id=row.id,
            project_id=row.project_id,
            entity_type=row.entity_type,
            entity_id=row.entity_id,
            revision_num=row.revision_num,
            actor_role=row.actor_role,
            summary=row.summary,
            snapshot=json.loads(row.snapshot_json or "{}"),
            created_at=row.created_at.isoformat(),
            created_at_ist=to_ist_iso(row.created_at),
        )


class EventRead(BaseModel):
    id: str
    project_id: str
    event_type: str
    entity_type: str
    entity_id: str
    actor_role: str
    message: str
    details: dict[str, Any]
    created_at: str
    created_at_ist: str

    @classmethod
    def from_orm_row(cls, row: Any) -> EventRead:
        return cls(
            id=row.id,
            project_id=row.project_id,
            event_type=row.event_type,
            entity_type=row.entity_type,
            entity_id=row.entity_id,
            actor_role=row.actor_role,
            message=row.message,
            details=json.loads(row.details_json or "{}"),
            created_at=row.created_at.isoformat(),
            created_at_ist=to_ist_iso(row.created_at),
        )


class JobRead(BaseModel):
    id: str
    project_id: str
    job_type: str
    status: str
    progress_pct: int
    attempts: int
    cancel_requested: bool
    result: dict[str, Any] | None
    error_message: str | None
    created_at: str
    started_at: str | None
    finished_at: str | None
    updated_at: str

    @classmethod
    def from_orm_row(cls, row: Any) -> JobRead:
        return cls(
            id=row.id,
            project_id=row.project_id,
            job_type=row.job_type,
            status=row.status,
            progress_pct=row.progress_pct,
            attempts=row.attempts,
            cancel_requested=bool(row.cancel_requested),
            result=json.loads(row.result_json) if row.result_json else None,
            error_message=row.error_message,
            created_at=row.created_at.isoformat(),
            started_at=row.started_at.isoformat() if row.started_at else None,
            finished_at=row.finished_at.isoformat() if row.finished_at else None,
            updated_at=row.updated_at.isoformat(),
        )
