"""HTTP routes for audits, offline JSON packets, media redaction and findings review."""

from __future__ import annotations

import hashlib
import json
import uuid
from typing import Any

from fastapi import APIRouter, Depends, File, Form, Header, Query, Request, UploadFile, status
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_session, utc_now
from app.domain.envelope import ResultEnvelope
from app.domain.errors import ConflictError, ForbiddenError, NotFoundError, ValidationDomainError
from app.domain.jobs import (
    bump_project_revision,
    check_idempotency,
    record_event,
    record_evidence,
    store_idempotency,
)
from app.modules.audits.media import validate_and_store_image
from app.modules.audits.models import Audit, AuditMedia, AuditPacket, Finding, FindingHistory
from app.modules.audits.review import (
    ALLOWED_CHECKLIST_VALUES,
    resolve_night_visibility,
    validate_transition,
)
from app.modules.geography.service import GeographyService
from app.modules.projects.service import ProjectService

router = APIRouter(tags=["audits"])


class AuditCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    direction: str = "inbound"
    observer_role: str = Field(min_length=1, max_length=100)
    observed_at: str = Field(min_length=1, max_length=64)
    observation_point: str = Field(min_length=1, max_length=200)
    conditions: str = "day"
    people_exposed: list[str] = Field(default_factory=list)
    checklist: dict[str, str] = Field(default_factory=dict)
    night_visibility: str | None = "unknown"
    lat: float | None = Field(default=None, ge=-90, le=90)
    lon: float | None = Field(default=None, ge=-180, le=180)
    gps_accuracy_m: float | None = Field(default=None, ge=0)
    location_source: str | None = Field(default=None, max_length=32)
    hazard_type: str | None = Field(default=None, max_length=64)
    base_revision: int | None = None
    category: str = Field(default="visibility", max_length=64)
    notes: str = ""
    origin: str = "measured"
    source: str = "field inspection"
    survey_id: str | None = None
    create_finding_subject: str | None = None


class PacketPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    packet: dict[str, Any]


class FindingCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    site_id: str
    audit_id: str | None = None
    subject: str = Field(min_length=1, max_length=200)
    category: str = "visibility"
    origin: str = "measured"
    source: str = "field inspection"
    severity_rationale: str = ""
    uncertainty: str = ""
    night_status: str = "unknown"
    owner_role: str | None = None
    due_date: str | None = None
    linked_layout_id: str | None = None
    evidence_ids: list[str] = Field(default_factory=list)
    actor_role: str = "field_officer"


class FindingReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    to_state: str
    reviewer_role: str = Field(min_length=1, max_length=100)
    reason: str = ""
    owner_role: str | None = None
    due_date: str | None = None
    severity_rationale: str | None = None
    expected_revision: int | None = None


class AnnotationInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    media_id: str
    label: str = Field(min_length=1, max_length=80)
    bbox_norm: list[float] = Field(min_length=4, max_length=4)
    confirmed_by_role: str = "field_officer"
    measured_bounds_note: str = ""


def _serialize_audit(r: Audit) -> dict[str, Any]:
    return {
        "id": r.id,
        "project_id": r.project_id,
        "site_id": r.site_id,
        "survey_id": r.survey_id,
        "direction": r.direction,
        "observer_role": r.observer_role,
        "observed_at": r.observed_at,
        "observation_point": r.observation_point,
        "conditions": r.conditions,
        "people_exposed": json.loads(r.people_exposed_json or "[]"),
        "checklist": json.loads(r.checklist_json or "{}"),
        "night_visibility": r.night_visibility,
        "lat": r.lat,
        "lon": r.lon,
        "gps_accuracy_m": r.gps_accuracy_m,
        "location_source": r.location_source,
        "hazard_type": r.hazard_type,
        "base_revision": r.base_revision,
        "notes": r.notes,
        "origin": r.origin,
        "source": r.source,
        "created_at": r.created_at.isoformat(),
    }


def _serialize_finding(r: Finding) -> dict[str, Any]:
    return {
        "id": r.id,
        "project_id": r.project_id,
        "site_id": r.site_id,
        "audit_id": r.audit_id,
        "subject": r.subject,
        "category": r.category,
        "state": r.state,
        "origin": r.origin,
        "source": r.source,
        "severity_rationale": r.severity_rationale,
        "uncertainty": r.uncertainty,
        "night_status": r.night_status,
        "reviewer_role": r.reviewer_role,
        "owner_role": r.owner_role,
        "due_date": r.due_date,
        "rejection_reason": r.rejection_reason,
        "evidence_ids": json.loads(r.evidence_ids_json or "[]"),
        "linked_layout_id": r.linked_layout_id,
        "revision": r.revision,
        "created_at": r.created_at.isoformat(),
        "updated_at": r.updated_at.isoformat(),
    }


def _validate_packet(packet: dict[str, Any]) -> tuple[str, str, dict[str, Any]]:
    """Return (survey_id, payload_hash, normalized_clean_packet). Rejects private media inside packet."""
    if packet.get("schema_version") != "rs2-field-packet-1":
        raise ValidationDomainError("Unsupported packet schema_version (expected 'rs2-field-packet-1').")
    survey_id = str(packet.get("survey_id") or "").strip()
    if not survey_id:
        raise ValidationDomainError("Packet requires an opaque non-empty survey_id.")
    site_code = str(packet.get("site_code") or "").strip()
    if not site_code:
        raise ValidationDomainError("Packet requires site_code (e.g. V01).")
    if packet.get("raw_media") or packet.get("images") or packet.get("exif"):
        raise ValidationDomainError(
            "Offline JSON packets must not contain raw media, base64 images, or EXIF data. Transfer media separately."
        )
    checklist = packet.get("checklist") or {}
    if not isinstance(checklist, dict):
        raise ValidationDomainError("checklist must be an object.")
    for k, v in checklist.items():
        if str(v) not in ALLOWED_CHECKLIST_VALUES:
            raise ValidationDomainError(f"Invalid checklist value '{v}' for '{k}'.")
    clean = dict(packet)
    clean["night_visibility"] = resolve_night_visibility(
        str(packet.get("conditions", "day")),
        str(packet.get("night_visibility", "unknown")),
    )
    payload_hash = hashlib.sha256(
        json.dumps(clean, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()
    return survey_id, payload_hash, clean


@router.get("/field-form/download", response_class=HTMLResponse)
def download_standalone_field_form(request: Request) -> HTMLResponse:
    html_path = request.app.state.settings.field_form_dir / "index.html"
    if not html_path.is_file():
        raise NotFoundError("Standalone offline field form is not present.")
    return HTMLResponse(
        content=html_path.read_text(encoding="utf-8"),
        headers={"Content-Disposition": 'attachment; filename="rural-sight-offline-field-form.html"'},
    )


@router.get("/projects/{project_id}/sites/{site_id}/audits", response_model=ResultEnvelope[list[dict]])
def list_site_audits(
    project_id: str, site_id: str, session: Session = Depends(get_session)
) -> ResultEnvelope[list[dict]]:
    project = ProjectService(session).get_project(project_id)
    site = GeographyService(session).get_site(project_id, site_id)
    rows = session.scalars(
        select(Audit)
        .where(Audit.project_id == project_id, Audit.site_id == site.id)
        .order_by(Audit.created_at.desc())
    ).all()
    return ResultEnvelope(
        data=[_serialize_audit(r) for r in rows],
        sample_count=len(rows),
        source_status="simulated" if project.mode == "DEMO" else ("ok" if rows else "unknown"),
        revision=project.revision,
    )


@router.post("/projects/{project_id}/sites/{site_id}/audits", status_code=status.HTTP_201_CREATED, response_model=None)
def create_site_audit(
    project_id: str,
    site_id: str,
    payload: AuditCreate,
    request: Request,
    x_request_id: str | None = Header(default=None, alias="X-Request-Id"),
    session: Session = Depends(get_session),
) -> JSONResponse | dict[str, Any]:
    fp, cached_status, cached_body = check_idempotency(
        session, project_id, x_request_id, "POST", request.url.path, payload.model_dump(mode="json")
    )
    if cached_body is not None:
        return JSONResponse(
            status_code=cached_status or 201,
            content=cached_body,
            headers={"X-Idempotent-Replay": "true"},
        )
    if (payload.lat is None) != (payload.lon is None):
        raise ValidationDomainError("lat and lon must be provided together.")
    project = ProjectService(session).get_project(project_id)
    site = GeographyService(session).get_site(project_id, site_id)
    for k, v in payload.checklist.items():
        if v not in ALLOWED_CHECKLIST_VALUES:
            raise ValidationDomainError(f"Invalid status '{v}' for checklist field '{k}'.")
    night = resolve_night_visibility(payload.conditions, payload.night_visibility)
    session_role = getattr(request.state, "session_role", None)
    effective_observer_role = str(session_role) if session_role else payload.observer_role
    now = utc_now()
    audit = Audit(
        id=f"aud_{uuid.uuid4().hex[:12]}",
        project_id=project_id,
        site_id=site.id,
        survey_id=payload.survey_id,
        direction=payload.direction,
        observer_role=effective_observer_role,
        observed_at=payload.observed_at,
        observation_point=payload.observation_point,
        conditions=payload.conditions,
        people_exposed_json=json.dumps(payload.people_exposed),
        checklist_json=json.dumps(payload.checklist),
        night_visibility=night,
        lat=payload.lat,
        lon=payload.lon,
        gps_accuracy_m=payload.gps_accuracy_m,
        location_source=payload.location_source,
        hazard_type=payload.hazard_type,
        base_revision=payload.base_revision,
        notes=payload.notes,
        origin=payload.origin,
        source=payload.source,
        created_at=now,
    )
    session.add(audit)
    ev = record_evidence(
        session,
        project_id=project_id,
        site_id=site.id,
        module="audits",
        origin=payload.origin,
        method="manual",
        source=payload.source,
        reviewer_role=effective_observer_role,
        quality="reported",
        limitations="Daylight inspections cannot establish night visibility." if night == "unknown" else "Manual inspection; verify standards before physical changes.",
        payload={"audit_id": audit.id, "conditions": payload.conditions, "night_visibility": night, "lat": payload.lat, "lon": payload.lon},
    )
    created_finding = None
    if payload.create_finding_subject:
        f = Finding(
            id=f"fnd_{uuid.uuid4().hex[:12]}",
            project_id=project_id,
            site_id=site.id,
            audit_id=audit.id,
            subject=payload.create_finding_subject.strip(),
            category=payload.category or "visibility",
            state="reported",
            origin=payload.origin,
            source=payload.source,
            severity_rationale=payload.notes[:300] or "Reported during field inspection.",
            uncertainty="Requires human review and confirmation.",
            night_status=night,
            evidence_ids_json=json.dumps([ev.id]),
            revision=1,
            created_at=now,
            updated_at=now,
        )
        session.add(f)
        session.add(
            FindingHistory(
                id=f"fh_{uuid.uuid4().hex[:12]}",
                project_id=project_id,
                finding_id=f.id,
                from_state=None,
                to_state="reported",
                actor_role=effective_observer_role,
                reason="Created from field audit.",
                created_at=now,
            )
        )
        created_finding = _serialize_finding(f)
    bump_project_revision(session, project)
    result_body = {"audit": _serialize_audit(audit), "finding": created_finding, "evidence_id": ev.id}
    store_idempotency(session, project_id, x_request_id, fp, "POST", request.url.path, 201, result_body)
    session.commit()
    return result_body


@router.get("/projects/{project_id}/audits/{audit_id}")
def get_audit(project_id: str, audit_id: str, session: Session = Depends(get_session)) -> dict[str, Any]:
    ProjectService(session).get_project(project_id)
    row = session.scalars(select(Audit).where(Audit.id == audit_id, Audit.project_id == project_id)).first()
    if row is None:
        raise NotFoundError("Audit not found in this project.")
    media_rows = session.scalars(
        select(AuditMedia).where(AuditMedia.audit_id == audit_id, AuditMedia.project_id == project_id, AuditMedia.deleted == False)  # noqa: E712
    ).all()
    data = _serialize_audit(row)
    data["media"] = [
        {
            "id": m.id,
            "mime_type": m.mime_type,
            "byte_size": m.byte_size,
            "retention_days": m.retention_days,
            "preview_url": f"/api/v1/projects/{project_id}/media/{m.id}/preview",
            "annotations": json.loads(m.annotations_json or "[]"),
            "detector_note": "manual review only — single uncalibrated photo cannot establish metres",
        }
        for m in media_rows
    ]
    return data


@router.post("/projects/{project_id}/audits/{audit_id}/media", status_code=status.HTTP_201_CREATED, response_model=None)
async def upload_audit_media(
    project_id: str,
    audit_id: str,
    request: Request,
    file: UploadFile = File(...),
    retention_days: int = Form(default=30),
    x_request_id: str | None = Header(default=None, alias="X-Request-Id"),
    session: Session = Depends(get_session),
) -> JSONResponse | dict[str, Any]:
    project = ProjectService(session).get_project(project_id)
    audit = session.scalars(select(Audit).where(Audit.id == audit_id, Audit.project_id == project_id)).first()
    if audit is None:
        raise NotFoundError("Audit not found in this project.")
    settings = request.app.state.settings
    raw_bytes = await file.read()
    content_sha = hashlib.sha256(raw_bytes).hexdigest()
    safe_retention = max(1, min(365, retention_days))
    fp, cached_status, cached_body = check_idempotency(
        session,
        project_id,
        x_request_id,
        "POST",
        request.url.path,
        {"audit_id": audit_id, "retention_days": safe_retention, "sha256": content_sha},
    )
    if cached_body is not None:
        return JSONResponse(
            status_code=cached_status or 201,
            content=cached_body,
            headers={"X-Idempotent-Replay": "true"},
        )
    try:
        raw_name, preview_name, mime, size = validate_and_store_image(
            raw_bytes,
            media_dir=settings.media_dir,
            project_id=project_id,
            max_bytes=settings.max_upload_bytes,
        )
    except ValueError as exc:
        raise ValidationDomainError(str(exc)) from exc

    media = AuditMedia(
        id=f"med_{uuid.uuid4().hex[:12]}",
        project_id=project_id,
        audit_id=audit.id,
        mime_type=mime,
        byte_size=size,
        raw_filename=raw_name,
        preview_filename=preview_name,
        retention_days=safe_retention,
        annotations_json="[]",
        deleted=False,
        created_at=utc_now(),
    )
    session.add(media)
    bump_project_revision(session, project)
    result_body = {
        "id": media.id,
        "audit_id": audit.id,
        "mime_type": mime,
        "byte_size": size,
        "sha256": content_sha,
        "retention_days": media.retention_days,
        "preview_url": f"/api/v1/projects/{project_id}/media/{media.id}/preview",
        "exif_stripped": True,
        "warning": "Redacted blurred preview only. Single uncalibrated photo cannot establish metres or blind spots.",
    }
    store_idempotency(session, project_id, x_request_id, fp, "POST", request.url.path, 201, result_body)
    session.commit()
    return result_body


@router.get("/projects/{project_id}/media/{media_id}/preview")
def get_media_preview(
    project_id: str, media_id: str, request: Request, session: Session = Depends(get_session)
) -> FileResponse:
    ProjectService(session).get_project(project_id)
    media = session.scalars(
        select(AuditMedia).where(AuditMedia.id == media_id, AuditMedia.project_id == project_id, AuditMedia.deleted == False)  # noqa: E712
    ).first()
    if media is None:
        raise NotFoundError("Media not found in this project.")
    path = (request.app.state.settings.media_dir / project_id / media.preview_filename).resolve()
    if not path.is_file():
        raise NotFoundError("Redacted preview file missing.")
    return FileResponse(path, media_type="image/jpeg")


@router.delete("/projects/{project_id}/media/{media_id}")
def delete_media(
    project_id: str, media_id: str, request: Request, session: Session = Depends(get_session)
) -> dict[str, Any]:
    ProjectService(session).get_project(project_id)
    media = session.scalars(
        select(AuditMedia).where(AuditMedia.id == media_id, AuditMedia.project_id == project_id)
    ).first()
    if media is None:
        raise NotFoundError("Media not found in this project.")
    base = (request.app.state.settings.media_dir / project_id).resolve()
    for fname in (media.raw_filename, media.preview_filename):
        fpath = (base / fname).resolve()
        if base in fpath.parents and fpath.is_file():
            fpath.unlink(missing_ok=True)
    media.deleted = True
    session.commit()
    return {"deleted": True, "media_id": media_id}


@router.post("/projects/{project_id}/audits/{audit_id}/annotations")
def add_annotation(
    project_id: str, audit_id: str, payload: AnnotationInput, session: Session = Depends(get_session)
) -> dict[str, Any]:
    ProjectService(session).get_project(project_id)
    media = session.scalars(
        select(AuditMedia).where(
            AuditMedia.id == payload.media_id,
            AuditMedia.audit_id == audit_id,
            AuditMedia.project_id == project_id,
            AuditMedia.deleted == False,  # noqa: E712
        )
    ).first()
    if media is None:
        raise NotFoundError("Media not found for this audit.")
    ann = json.loads(media.annotations_json or "[]")
    entry = {
        "id": f"ann_{uuid.uuid4().hex[:8]}",
        "label": payload.label,
        "bbox_norm": payload.bbox_norm,
        "origin": "manual",
        "confirmed_by_role": payload.confirmed_by_role,
        "measured_bounds_note": payload.measured_bounds_note,
        "warning": "Manual review only; supply surveyed metres before adding to ClearCorner.",
    }
    ann.append(entry)
    media.annotations_json = json.dumps(ann)
    session.commit()
    return {"annotation": entry, "total_annotations": len(ann)}


@router.post("/projects/{project_id}/audits/packets/preview", response_model=ResultEnvelope[dict])
def preview_packet(
    project_id: str, payload: PacketPayload, session: Session = Depends(get_session)
) -> ResultEnvelope[dict]:
    project = ProjectService(session).get_project(project_id)
    survey_id, p_hash, clean = _validate_packet(payload.packet)
    existing = session.scalars(
        select(AuditPacket).where(AuditPacket.project_id == project_id, AuditPacket.survey_id == survey_id)
    ).first()
    status_label = "new"
    if existing is not None:
        status_label = "duplicate_identical" if existing.payload_hash == p_hash else "conflict_changed_payload"
    site = GeographyService(session).repo.resolve_site(project_id, str(clean["site_code"]))
    return ResultEnvelope(
        data={
            "survey_id": survey_id,
            "payload_hash": p_hash,
            "packet_status": status_label,
            "site_matched": site is not None,
            "site_id": site.id if site else None,
            "night_visibility": clean["night_visibility"],
            "normalized_packet": clean,
        },
        source_status="ok" if status_label != "conflict_changed_payload" else "failed",
        warnings=["Packet contains no raw media or EXIF."] if site else ["Referenced site_code not found in project."],
        revision=project.revision,
    )


@router.post("/projects/{project_id}/audits/packets/commit", response_model=None)
def commit_packet(
    project_id: str, payload: PacketPayload, session: Session = Depends(get_session)
) -> JSONResponse | dict[str, Any]:
    project = ProjectService(session).get_project(project_id)
    survey_id, p_hash, clean = _validate_packet(payload.packet)
    existing = session.scalars(
        select(AuditPacket).where(AuditPacket.project_id == project_id, AuditPacket.survey_id == survey_id)
    ).first()
    if existing is not None:
        if existing.payload_hash != p_hash:
            raise ConflictError(
                f"Survey ID '{survey_id}' was already imported with different contents. "
                "Generate a new survey ID or inspect the existing audit record.",
                code="packet_conflict",
            )
        return JSONResponse(
            status_code=200,
            content={"idempotent_replay": True, "survey_id": survey_id, "audit_id": existing.audit_id},
            headers={"X-Idempotent-Replay": "true"},
        )
    site = GeographyService(session).get_site(project_id, str(clean["site_code"]))
    now = utc_now()
    audit = Audit(
        id=f"aud_{uuid.uuid4().hex[:12]}",
        project_id=project_id,
        site_id=site.id,
        survey_id=survey_id,
        direction=str(clean.get("direction", "inbound")),
        observer_role=str(clean.get("observer_role", "field_worker")),
        observed_at=str(clean.get("observed_at", now.isoformat())),
        observation_point=str(clean.get("observation_point", "field entry")),
        conditions=str(clean.get("conditions", "day")),
        people_exposed_json=json.dumps(clean.get("people_exposed") or []),
        checklist_json=json.dumps(clean.get("checklist") or {}),
        night_visibility=clean["night_visibility"],
        notes=str(clean.get("notes", "")),
        origin="measured",
        source=f"offline packet {survey_id}",
        created_at=now,
    )
    session.add(audit)
    ev = record_evidence(
        session,
        project_id=project_id,
        site_id=site.id,
        module="audits",
        origin="measured",
        method="manual",
        source=f"offline packet {survey_id}",
        reviewer_role=audit.observer_role,
        quality="reported",
        limitations="Offline field form import; daylight visits do not establish night visibility.",
        payload={"survey_id": survey_id, "audit_id": audit.id},
    )
    finding_out = None
    subject = str(clean.get("subject") or "").strip()
    if subject:
        f = Finding(
            id=f"fnd_{uuid.uuid4().hex[:12]}",
            project_id=project_id,
            site_id=site.id,
            audit_id=audit.id,
            subject=subject[:200],
            category=str(clean.get("category", "visibility")),
            state="reported",
            origin="measured",
            source=f"offline packet {survey_id}",
            severity_rationale=audit.notes[:300],
            uncertainty="Imported from offline form; awaiting human confirmation.",
            night_status=clean["night_visibility"],
            evidence_ids_json=json.dumps([ev.id]),
            revision=1,
            created_at=now,
            updated_at=now,
        )
        session.add(f)
        session.add(
            FindingHistory(
                id=f"fh_{uuid.uuid4().hex[:12]}",
                project_id=project_id,
                finding_id=f.id,
                from_state=None,
                to_state="reported",
                actor_role=audit.observer_role,
                reason="Imported from offline field packet.",
                created_at=now,
            )
        )
        finding_out = _serialize_finding(f)

    session.add(
        AuditPacket(
            id=f"pkt_{uuid.uuid4().hex[:12]}",
            project_id=project_id,
            survey_id=survey_id,
            payload_hash=p_hash,
            payload_json=json.dumps(clean),
            audit_id=audit.id,
            created_at=now,
        )
    )
    bump_project_revision(session, project)
    session.commit()
    return {
        "idempotent_replay": False,
        "survey_id": survey_id,
        "audit": _serialize_audit(audit),
        "finding": finding_out,
    }


@router.get("/projects/{project_id}/findings", response_model=ResultEnvelope[list[dict]])
def list_findings(
    project_id: str,
    site_id: str | None = Query(default=None),
    state: str | None = Query(default=None),
    session: Session = Depends(get_session),
) -> ResultEnvelope[list[dict]]:
    project = ProjectService(session).get_project(project_id)
    stmt = select(Finding).where(Finding.project_id == project_id)
    if site_id:
        site = GeographyService(session).repo.resolve_site(project_id, site_id)
        stmt = stmt.where(Finding.site_id == (site.id if site else "__missing__"))
    if state:
        stmt = stmt.where(Finding.state == state)
    stmt = stmt.order_by(Finding.created_at.asc(), Finding.id.asc())
    rows = list(session.scalars(stmt))
    return ResultEnvelope(
        data=[_serialize_finding(r) for r in rows],
        sample_count=len(rows),
        source_status="simulated" if project.mode == "DEMO" else ("ok" if rows else "unknown"),
        revision=project.revision,
    )


@router.post("/projects/{project_id}/findings", status_code=status.HTTP_201_CREATED)
def create_finding(
    project_id: str, payload: FindingCreate, session: Session = Depends(get_session)
) -> dict[str, Any]:
    project = ProjectService(session).get_project(project_id)
    site = GeographyService(session).get_site(project_id, payload.site_id)
    now = utc_now()
    f = Finding(
        id=f"fnd_{uuid.uuid4().hex[:12]}",
        project_id=project_id,
        site_id=site.id,
        audit_id=payload.audit_id,
        subject=payload.subject.strip(),
        category=payload.category,
        state="reported",
        origin=payload.origin,
        source=payload.source,
        severity_rationale=payload.severity_rationale,
        uncertainty=payload.uncertainty,
        night_status=payload.night_status,
        owner_role=payload.owner_role,
        due_date=payload.due_date,
        linked_layout_id=payload.linked_layout_id,
        evidence_ids_json=json.dumps(payload.evidence_ids),
        revision=1,
        created_at=now,
        updated_at=now,
    )
    session.add(f)
    session.add(
        FindingHistory(
            id=f"fh_{uuid.uuid4().hex[:12]}",
            project_id=project_id,
            finding_id=f.id,
            from_state=None,
            to_state="reported",
            actor_role=payload.actor_role,
            reason="Initial report created.",
            created_at=now,
        )
    )
    bump_project_revision(session, project)
    session.commit()
    return _serialize_finding(f)


@router.get("/projects/{project_id}/findings/{finding_id}")
def get_finding(project_id: str, finding_id: str, session: Session = Depends(get_session)) -> dict[str, Any]:
    ProjectService(session).get_project(project_id)
    row = session.scalars(select(Finding).where(Finding.id == finding_id, Finding.project_id == project_id)).first()
    if row is None:
        raise NotFoundError("Finding not found in this project.")
    return _serialize_finding(row)


_REVIEWER_ROLES = {"reviewer", "district_engineer", "panchayat_reviewer", "admin"}


@router.post("/projects/{project_id}/findings/{finding_id}/review")
def review_finding(
    project_id: str,
    finding_id: str,
    payload: FindingReviewRequest,
    request: Request,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    session_role = getattr(request.state, "session_role", None)
    if session_role and str(session_role).lower() not in _REVIEWER_ROLES:
        raise ForbiddenError(
            "Field officers can submit reports, but only a reviewer or district engineer can confirm, approve, or reject findings.",
            code="reviewer_role_required",
        )
    effective_reviewer_role = str(session_role) if session_role else payload.reviewer_role
    project = ProjectService(session).get_project(project_id)
    f = session.scalars(select(Finding).where(Finding.id == finding_id, Finding.project_id == project_id)).first()
    if f is None:
        raise NotFoundError("Finding not found in this project.")
    if payload.expected_revision is not None and payload.expected_revision != f.revision:
        raise ConflictError(
            f"Stale revision (expected {payload.expected_revision}, current {f.revision}).",
            code="stale_revision",
        )
    try:
        validate_transition(f.state, payload.to_state, effective_reviewer_role, payload.reason)
    except ValueError as exc:
        raise ValidationDomainError(str(exc)) from exc
    prev = f.state
    f.state = payload.to_state
    f.reviewer_role = effective_reviewer_role
    if payload.owner_role is not None:
        f.owner_role = payload.owner_role
    if payload.due_date is not None:
        f.due_date = payload.due_date
    if payload.severity_rationale is not None:
        f.severity_rationale = payload.severity_rationale
    if payload.to_state == "rejected":
        f.rejection_reason = payload.reason.strip()
    f.revision += 1
    f.updated_at = utc_now()
    session.add(
        FindingHistory(
            id=f"fh_{uuid.uuid4().hex[:12]}",
            project_id=project_id,
            finding_id=f.id,
            from_state=prev,
            to_state=payload.to_state,
            actor_role=effective_reviewer_role,
            reason=payload.reason.strip() or f"Moved from {prev} to {payload.to_state}.",
            created_at=utc_now(),
        )
    )
    record_event(
        session,
        project_id=project_id,
        event_type="finding_reviewed",
        entity_type="finding",
        entity_id=f.id,
        actor_role=effective_reviewer_role,
        message=f"Finding '{f.subject}' moved {prev} -> {payload.to_state}.",
    )
    bump_project_revision(session, project)
    session.commit()
    return _serialize_finding(f)


@router.get("/projects/{project_id}/findings/{finding_id}/history", response_model=ResultEnvelope[list[dict]])
def finding_history(
    project_id: str, finding_id: str, session: Session = Depends(get_session)
) -> ResultEnvelope[list[dict]]:
    project = ProjectService(session).get_project(project_id)
    f = session.scalars(select(Finding).where(Finding.id == finding_id, Finding.project_id == project_id)).first()
    if f is None:
        raise NotFoundError("Finding not found in this project.")
    rows = session.scalars(
        select(FindingHistory)
        .where(FindingHistory.project_id == project_id, FindingHistory.finding_id == f.id)
        .order_by(FindingHistory.created_at.asc(), FindingHistory.id.asc())
    ).all()
    items = [
        {
            "id": r.id,
            "finding_id": r.finding_id,
            "from_state": r.from_state,
            "to_state": r.to_state,
            "actor_role": r.actor_role,
            "reason": r.reason,
            "created_at": r.created_at.isoformat(),
        }
        for r in rows
    ]
    return ResultEnvelope(data=items, sample_count=len(items), revision=project.revision)
