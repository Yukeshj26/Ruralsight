"""Application service for projects, evidence, events, revisions and jobs."""

from __future__ import annotations

import logging
import uuid
from pathlib import Path

from sqlalchemy.orm import Session

from app.db import utc_now
from app.domain.errors import ConflictError, ForbiddenError, NotFoundError
from app.domain.jobs import bump_project_revision, get_scoped_job, record_event
from app.domain.types import DEMO_WORKSPACE_NAME, JobStatus, ProjectMode
from app.modules.projects.models import EventLog, EvidenceRecord, JobRecord, Project, RevisionLog
from app.modules.projects.repository import ProjectRepository
from app.modules.projects.schemas import ProjectCreate

logger = logging.getLogger(__name__)


class ProjectService:
    def __init__(self, session: Session) -> None:
        self.session = session
        self.repo = ProjectRepository(session)

    def list_projects(self) -> list[Project]:
        return self.repo.list()

    def get_project(self, project_id: str) -> Project:
        project = self.repo.get(project_id)
        if project is None:
            raise NotFoundError("Project not found.")
        return project

    def require_demo_project(self, project_id: str) -> Project:
        project = self.get_project(project_id)
        if project.mode != ProjectMode.DEMO.value:
            raise ForbiddenError(
                "This action is allowed on DEMO projects only; FIELD projects are protected.",
                code="demo_only",
            )
        return project

    def create_project(self, data: ProjectCreate) -> Project:
        project = Project(
            id=uuid.uuid4().hex,
            name=data.name,
            mode=data.mode.value,
            revision=1,
            seed_version=None,
            created_at=utc_now(),
        )
        try:
            self.repo.add(project)
            record_event(
                self.session,
                project_id=project.id,
                event_type="project_created",
                entity_type="project",
                entity_id=project.id,
                actor_role="district_operator",
                message=f"Created {project.mode} project '{project.name}'.",
            )
            self.session.commit()
        except Exception:
            self.session.rollback()
            raise
        logger.info("Created %s project %s", project.mode, project.id)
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
        self.get_project(project_id)
        return self.repo.list_evidence(
            project_id, site_id=site_id, module=module, origin=origin, method=method
        )

    def list_revisions(
        self, project_id: str, *, entity_type: str | None = None, entity_id: str | None = None
    ) -> list[RevisionLog]:
        self.get_project(project_id)
        return self.repo.list_revisions(project_id, entity_type=entity_type, entity_id=entity_id)

    def list_events(self, project_id: str, *, limit: int = 200) -> list[EventLog]:
        self.get_project(project_id)
        return self.repo.list_events(project_id, limit=limit)

    def list_jobs(self, project_id: str) -> list[JobRecord]:
        self.get_project(project_id)
        return self.repo.list_jobs(project_id)

    def get_job(self, project_id: str, job_id: str) -> JobRecord:
        self.get_project(project_id)
        return get_scoped_job(self.session, project_id, job_id)

    def cancel_job(self, project_id: str, job_id: str) -> JobRecord:
        self.get_project(project_id)
        job = get_scoped_job(self.session, project_id, job_id)
        if job.status in {JobStatus.COMPLETED.value, JobStatus.FAILED.value, JobStatus.CANCELLED.value}:
            raise ConflictError(f"Cannot cancel job in state '{job.status}'.")
        job.cancel_requested = True
        if job.status in {JobStatus.QUEUED.value, JobStatus.INTERRUPTED.value}:
            job.status = JobStatus.CANCELLED.value
            job.finished_at = utc_now()
        job.updated_at = utc_now()
        self.session.commit()
        return job

    def reset_demo(self, project_id: str, *, confirm: bool, actor_role: str, fixtures_dir: Path) -> Project:
        project = self.get_project(project_id)
        if project.mode != ProjectMode.DEMO.value:
            raise ForbiddenError(
                "FIELD projects cannot be reset. Create a separate DEMO project for synthetic examples.",
                code="field_reset_blocked",
            )
        if not confirm:
            raise ConflictError(
                "Resetting a DEMO project requires explicit confirmation (confirm=true).",
                code="confirmation_required",
            )
        from app.modules.projects.seed import reset_demo_data

        reset_demo_data(self.session, project, fixtures_dir)
        bump_project_revision(self.session, project)
        record_event(
            self.session,
            project_id=project.id,
            event_type="demo_reset",
            entity_type="project",
            entity_id=project.id,
            actor_role=actor_role,
            message="Reset DEMO project to baseline synthetic fixture.",
        )
        self.session.commit()
        return project


def ensure_demo_workspace(session: Session) -> Project:
    """Create the 'Rural India Demo' DEMO workspace once. Never touches FIELD projects."""
    repo = ProjectRepository(session)
    existing = repo.find_by_name_and_mode(DEMO_WORKSPACE_NAME, ProjectMode.DEMO.value)
    if existing is not None:
        return existing
    project = Project(
        id=uuid.uuid4().hex,
        name=DEMO_WORKSPACE_NAME,
        mode=ProjectMode.DEMO.value,
        revision=1,
        seed_version=None,
        created_at=utc_now(),
    )
    repo.add(project)
    logger.info("Created demo workspace %s", project.id)
    return project
