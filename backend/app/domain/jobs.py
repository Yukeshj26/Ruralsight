"""Idempotency, revision log, event log, evidence helper, and local job runner."""

from __future__ import annotations

import json
import logging
import threading
import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import Database, utc_now
from app.domain.envelope import canonical_fingerprint, sanitize_json_numbers
from app.domain.errors import ConflictError, NotFoundError
from app.domain.types import EvidenceMethod, EvidenceOrigin, JobStatus
from app.modules.projects.models import (
    EventLog,
    EvidenceRecord,
    IdempotencyRecord,
    JobRecord,
    Project,
    RevisionLog,
)

logger = logging.getLogger(__name__)


def check_idempotency(
    session: Session,
    scope: str,
    request_id: str | None,
    method: str,
    path: str,
    payload: Any,
) -> tuple[str | None, int | None, Any | None]:
    """Return (fingerprint, cached_status, cached_body) when request_id matches.

    Raises ConflictError(409) when the same request_id is reused with a different body.
    """
    if not request_id:
        return None, None, None
    req_id = request_id.strip()
    if not req_id:
        return None, None, None
    if len(req_id) > 128:
        raise ConflictError("Request ID exceeds 128 characters.", code="invalid_request_id")

    fp = canonical_fingerprint(method, path, payload)
    existing = session.get(IdempotencyRecord, (scope, req_id))
    if existing is None:
        return fp, None, None
    if existing.payload_fingerprint != fp:
        raise ConflictError(
            "Request ID was already used with a different payload. "
            "Generate a new X-Request-Id to submit a modified request.",
            code="idempotency_conflict",
        )
    return fp, existing.status_code, json.loads(existing.response_json)


def store_idempotency(
    session: Session,
    scope: str,
    request_id: str | None,
    fingerprint: str | None,
    method: str,
    path: str,
    status_code: int,
    response_body: Any,
) -> None:
    if not request_id or not fingerprint:
        return
    req_id = request_id.strip()
    if session.get(IdempotencyRecord, (scope, req_id)) is not None:
        return
    session.add(
        IdempotencyRecord(
            scope=scope,
            request_id=req_id,
            method=method.upper(),
            path=path,
            payload_fingerprint=fingerprint,
            status_code=status_code,
            response_json=json.dumps(sanitize_json_numbers(response_body), default=str, allow_nan=False),
            created_at=utc_now(),
        )
    )


def bump_project_revision(session: Session, project: Project) -> int:
    project.revision = int(project.revision) + 1
    session.flush()
    return project.revision


def record_evidence(
    session: Session,
    *,
    project_id: str,
    module: str,
    origin: EvidenceOrigin | str,
    method: EvidenceMethod | str,
    source: str,
    reviewer_role: str = "unreviewed",
    units: str = "none",
    quality: str = "illustrative",
    sample_size: int | None = None,
    limitations: str = "",
    site_id: str | None = None,
    formula: str | None = None,
    formula_version: str | None = None,
    input_ids: list[str] | None = None,
    mixed_origins: bool = False,
    payload: dict[str, Any] | None = None,
    evidence_id: str | None = None,
) -> EvidenceRecord:
    ev = EvidenceRecord(
        id=evidence_id or f"ev_{uuid.uuid4().hex[:16]}",
        project_id=project_id,
        site_id=site_id,
        module=module,
        origin=str(origin),
        method=str(method),
        source=source[:200],
        reviewer_role=reviewer_role[:100],
        recorded_at=utc_now(),
        units=units[:80],
        quality=quality[:80],
        sample_size=sample_size,
        limitations=limitations,
        formula=formula,
        formula_version=formula_version,
        input_ids_json=json.dumps(input_ids or []),
        derived_from_mixed_origins=mixed_origins,
        payload_json=json.dumps(sanitize_json_numbers(payload or {}), default=str, allow_nan=False),
    )
    session.add(ev)
    session.flush()
    return ev


def record_revision(
    session: Session,
    *,
    project_id: str,
    entity_type: str,
    entity_id: str,
    revision_num: int,
    actor_role: str,
    summary: str,
    snapshot: dict[str, Any],
) -> RevisionLog:
    row = RevisionLog(
        id=f"rev_{uuid.uuid4().hex[:16]}",
        project_id=project_id,
        entity_type=entity_type,
        entity_id=entity_id,
        revision_num=revision_num,
        actor_role=actor_role[:100],
        summary=summary[:300],
        snapshot_json=json.dumps(sanitize_json_numbers(snapshot), default=str, allow_nan=False),
        created_at=utc_now(),
    )
    session.add(row)
    session.flush()
    return row


def record_event(
    session: Session,
    *,
    project_id: str,
    event_type: str,
    entity_type: str,
    entity_id: str,
    actor_role: str,
    message: str,
    details: dict[str, Any] | None = None,
) -> EventLog:
    row = EventLog(
        id=f"evt_{uuid.uuid4().hex[:16]}",
        project_id=project_id,
        event_type=event_type,
        entity_type=entity_type,
        entity_id=entity_id,
        actor_role=actor_role[:100],
        message=message[:400],
        details_json=json.dumps(sanitize_json_numbers(details or {}), default=str, allow_nan=False),
        created_at=utc_now(),
    )
    session.add(row)
    session.flush()
    return row


def recover_interrupted_jobs(session: Session) -> int:
    """Any job left in RUNNING/QUEUED across a restart becomes INTERRUPTED, never COMPLETED."""
    stmt = select(JobRecord).where(JobRecord.status.in_([JobStatus.RUNNING.value, JobStatus.QUEUED.value]))
    stuck = list(session.scalars(stmt))
    now = utc_now()
    for job in stuck:
        job.status = JobStatus.INTERRUPTED.value
        job.error_message = "Server restarted before this job finished. Use Retry to re-run safely."
        job.finished_at = now
        job.updated_at = now
    if stuck:
        session.flush()
    return len(stuck)


class LocalJobRunner:
    """Bounded local worker for resumable media/analysis jobs."""

    def __init__(self, database: Database, max_workers: int = 2) -> None:
        self.database = database
        self._executor = ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="rs-job")
        self._lock = threading.Lock()
        self._closed = False

    def submit(
        self,
        job_id: str,
        fn: Callable[[Callable[[int], None], Callable[[], bool]], dict[str, Any]],
    ) -> None:
        with self._lock:
            if self._closed:
                return
            self._executor.submit(self._run_job, job_id, fn)

    def _run_job(
        self,
        job_id: str,
        fn: Callable[[Callable[[int], None], Callable[[], bool]], dict[str, Any]],
    ) -> None:
        with self.database.session_scope() as session:
            job = session.get(JobRecord, job_id)
            if job is None or job.cancel_requested or job.status == JobStatus.CANCELLED.value:
                return
            job.status = JobStatus.RUNNING.value
            job.attempts = int(job.attempts) + 1
            job.started_at = utc_now()
            job.updated_at = job.started_at
            job.progress_pct = 5

        def set_progress(pct: int) -> None:
            clamped = max(0, min(100, int(pct)))
            with self.database.session_scope() as s:
                j = s.get(JobRecord, job_id)
                if j is not None and j.status == JobStatus.RUNNING.value:
                    j.progress_pct = clamped
                    j.updated_at = utc_now()

        def is_cancelled() -> bool:
            with self.database.session_scope() as s:
                j = s.get(JobRecord, job_id)
                return j is None or bool(j.cancel_requested) or j.status == JobStatus.CANCELLED.value

        try:
            result = fn(set_progress, is_cancelled)
            with self.database.session_scope() as session:
                job = session.get(JobRecord, job_id)
                if job is None:
                    return
                if job.cancel_requested or job.status == JobStatus.CANCELLED.value:
                    job.status = JobStatus.CANCELLED.value
                    job.finished_at = utc_now()
                    job.updated_at = job.finished_at
                    return
                job.status = JobStatus.COMPLETED.value
                job.progress_pct = 100
                job.result_json = json.dumps(sanitize_json_numbers(result), default=str, allow_nan=False)
                job.error_message = None
                job.finished_at = utc_now()
                job.updated_at = job.finished_at
        except Exception as exc:
            logger.exception("Job %s failed: %s", job_id, type(exc).__name__)
            with self.database.session_scope() as session:
                job = session.get(JobRecord, job_id)
                if job is not None:
                    job.status = JobStatus.FAILED.value
                    job.error_message = f"{type(exc).__name__}: {str(exc)[:300]}"
                    job.finished_at = utc_now()
                    job.updated_at = job.finished_at

    def shutdown(self) -> None:
        with self._lock:
            self._closed = True
        self._executor.shutdown(wait=False, cancel_futures=True)


def get_scoped_job(session: Session, project_id: str, job_id: str) -> JobRecord:
    stmt = select(JobRecord).where(JobRecord.id == job_id, JobRecord.project_id == project_id)
    job = session.scalars(stmt).first()
    if job is None:
        raise NotFoundError("Job not found in this project.")
    return job
