"""Persistence for projects, evidence, revisions, events and jobs."""

from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.projects.models import EventLog, EvidenceRecord, JobRecord, Project, RevisionLog


class ProjectRepository:
    def __init__(self, session: Session) -> None:
        self.session = session

    def list(self) -> list[Project]:
        stmt = select(Project).order_by(Project.created_at.asc(), Project.id.asc())
        return list(self.session.scalars(stmt))

    def get(self, project_id: str) -> Project | None:
        return self.session.get(Project, project_id)

    def find_by_name_and_mode(self, name: str, mode: str) -> Project | None:
        stmt = select(Project).where(Project.name == name, Project.mode == mode).limit(1)
        return self.session.scalars(stmt).first()

    def add(self, project: Project) -> Project:
        self.session.add(project)
        self.session.flush()
        return project

    def list_evidence(
        self,
        project_id: str,
        *,
        site_id: str | None = None,
        module: str | None = None,
        origin: str | None = None,
        method: str | None = None,
    ) -> list[EvidenceRecord]:
        stmt = select(EvidenceRecord).where(EvidenceRecord.project_id == project_id)
        if site_id:
            stmt = stmt.where(EvidenceRecord.site_id == site_id)
        if module:
            stmt = stmt.where(EvidenceRecord.module == module)
        if origin:
            stmt = stmt.where(EvidenceRecord.origin == origin)
        if method:
            stmt = stmt.where(EvidenceRecord.method == method)
        stmt = stmt.order_by(EvidenceRecord.recorded_at.desc(), EvidenceRecord.id.asc())
        return list(self.session.scalars(stmt))

    def list_revisions(
        self, project_id: str, *, entity_type: str | None = None, entity_id: str | None = None
    ) -> list[RevisionLog]:
        stmt = select(RevisionLog).where(RevisionLog.project_id == project_id)
        if entity_type:
            stmt = stmt.where(RevisionLog.entity_type == entity_type)
        if entity_id:
            stmt = stmt.where(RevisionLog.entity_id == entity_id)
        stmt = stmt.order_by(RevisionLog.created_at.desc(), RevisionLog.id.asc())
        return list(self.session.scalars(stmt))

    def list_events(self, project_id: str, *, limit: int = 200) -> list[EventLog]:
        stmt = (
            select(EventLog)
            .where(EventLog.project_id == project_id)
            .order_by(EventLog.created_at.desc(), EventLog.id.asc())
            .limit(max(1, min(500, limit)))
        )
        return list(self.session.scalars(stmt))

    def list_jobs(self, project_id: str) -> list[JobRecord]:
        stmt = (
            select(JobRecord)
            .where(JobRecord.project_id == project_id)
            .order_by(JobRecord.created_at.desc(), JobRecord.id.asc())
        )
        return list(self.session.scalars(stmt))
