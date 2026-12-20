"""Consented phone journey recording storage & unit conversion (Stage 4)."""

from __future__ import annotations

import json
import math
import statistics
import uuid
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, Header, Request, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import ForeignKey, Index, Integer, String, Text, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from app.db import Base, UTCDateTime, get_session, utc_now
from app.domain.envelope import ResultEnvelope
from app.domain.errors import NotFoundError, ValidationDomainError
from app.domain.jobs import bump_project_revision, check_idempotency, record_evidence, store_idempotency
from app.modules.projects.service import ProjectService

router = APIRouter(prefix="/projects/{project_id}/journeys", tags=["journeys"])


class PhoneJourney(Base):
    __tablename__ = "phone_journeys"
    __table_args__ = (Index("ix_phone_journeys_project", "project_id"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False)
    trip_token: Mapped[str] = mapped_column(String(64), nullable=False)
    consent_purpose: Mapped[str] = mapped_column(String(200), nullable=False)
    consent_version: Mapped[str] = mapped_column(String(32), nullable=False)
    consented_at: Mapped[str] = mapped_column(String(64), nullable=False)
    sample_count: Mapped[int] = mapped_column(Integer, nullable=False)
    gap_count: Mapped[int] = mapped_column(Integer, nullable=False)
    speed_known_count: Mapped[int] = mapped_column(Integer, nullable=False)
    summary_json: Mapped[str] = mapped_column(Text, nullable=False)
    retention_days: Mapped[int] = mapped_column(Integer, nullable=False, default=14)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)


class JourneySample(BaseModel):
    model_config = ConfigDict(extra="forbid")

    time_utc: str
    lat: float | None = Field(default=None, ge=-90, le=90)
    lon: float | None = Field(default=None, ge=-180, le=180)
    accuracy_m: float | None = Field(default=None, ge=0)
    speed_ms: float | None = Field(default=None, ge=0)
    segment_index: int = Field(default=0, ge=0)
    paused: bool = False
    gap_before: bool = False


class JourneyCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    trip_token: str = Field(min_length=4, max_length=64)
    consent_accepted: bool
    consent_purpose: str = Field(min_length=4, max_length=200)
    consent_version: str = Field(default="rs2-consent-v1", max_length=32)
    consented_at: str
    retention_days: int = Field(default=14, ge=1, le=90)
    summary_only: bool = True
    samples: list[JourneySample] = Field(default_factory=list)


def summarize_journey_samples(samples: list[JourneySample], *, summary_only: bool = True) -> dict[str, Any]:
    """Convert m/s -> km/h EXACTLY ONCE. Keep null speeds unknown. Exclude paused samples."""
    seen_ts: set[str] = set()
    prev_ts: datetime | None = None
    speeds_kmh: list[float] = []
    coords_present = any(s.lat is not None or s.lon is not None for s in samples)
    flags = {"paused_excluded": 0, "duplicate": 0, "out_of_order": 0, "poor_accuracy": 0, "missing_speed": 0, "gap_breaks": 0}

    for s in samples:
        if s.paused:
            flags["paused_excluded"] += 1
            continue
        if s.gap_before:
            flags["gap_breaks"] += 1
        if s.time_utc in seen_ts:
            flags["duplicate"] += 1
            continue
        seen_ts.add(s.time_utc)
        try:
            dt = datetime.fromisoformat(s.time_utc.replace("Z", "+00:00"))
        except ValueError:
            continue
        if prev_ts is not None and dt < prev_ts:
            flags["out_of_order"] += 1
            continue
        prev_ts = dt
        if s.accuracy_m is not None and s.accuracy_m > 50.0:
            flags["poor_accuracy"] += 1
            continue
        if s.speed_ms is None:
            flags["missing_speed"] += 1
            continue
        if not math.isfinite(s.speed_ms):
            flags["missing_speed"] += 1
            continue
        # Convert m/s -> km/h exactly once here at the analysis boundary.
        speeds_kmh.append(s.speed_ms * 3.6)

    return {
        "source": "consented_phone_journey",
        "disclaimer": (
            "Single phone journey is NOT a traffic census and NOT assumed to be a bus. "
            "Exact coordinate traces are omitted from public exports and reports."
        ),
        "speed_known_count": len(speeds_kmh),
        "median_kmh": round(statistics.median(speeds_kmh), 3) if speeds_kmh else None,
        "min_kmh": round(min(speeds_kmh), 3) if speeds_kmh else None,
        "max_kmh": round(max(speeds_kmh), 3) if speeds_kmh else None,
        "speeds_kmh": [round(v, 3) for v in speeds_kmh],
        "quality_flags": flags,
        "coordinates_transferred": bool(coords_present and not summary_only),
        "summary_only": bool(summary_only),
        "insufficient_for_ranking": True,
    }


@router.post("", status_code=status.HTTP_201_CREATED, response_model=None)
def save_journey(
    project_id: str,
    payload: JourneyCreate,
    request: Request,
    x_request_id: str | None = Header(default=None, alias="X-Request-Id"),
    session: Session = Depends(get_session),
) -> JSONResponse | dict[str, Any]:
    if not payload.consent_accepted:
        raise ValidationDomainError("Explicit opt-in consent is required before saving a journey.")
    if payload.summary_only and any(s.lat is not None or s.lon is not None for s in payload.samples):
        raise ValidationDomainError(
            "summary_only journeys must not transmit raw lat/lon coordinates. Strip coordinates before sending."
        )
    fp, cached_status, cached_body = check_idempotency(
        session, project_id, x_request_id, "POST", request.url.path, payload.model_dump(mode="json")
    )
    if cached_body is not None:
        return JSONResponse(
            status_code=cached_status or 201,
            content=cached_body,
            headers={"X-Idempotent-Replay": "true"},
        )
    project = ProjectService(session).get_project(project_id)
    summary = summarize_journey_samples(payload.samples, summary_only=payload.summary_only)
    row = PhoneJourney(
        id=f"jrn_{uuid.uuid4().hex[:12]}",
        project_id=project_id,
        trip_token=payload.trip_token,
        consent_purpose=payload.consent_purpose,
        consent_version=payload.consent_version,
        consented_at=payload.consented_at,
        sample_count=len(payload.samples),
        gap_count=summary["quality_flags"]["gap_breaks"],
        speed_known_count=summary["speed_known_count"],
        summary_json=json.dumps(summary),
        retention_days=payload.retention_days,
        created_at=utc_now(),
    )
    session.add(row)
    record_evidence(
        session,
        project_id=project_id,
        module="fleet",
        origin="measured" if project.mode == "FIELD" else "simulated",
        method="gps",
        source="consented phone journey (aggregated summary-only)" if payload.summary_only else "consented phone journey (with opt-in sample coords)",
        units="km/h",
        quality="single_journey_insufficient",
        sample_size=summary["speed_known_count"],
        limitations=summary["disclaimer"],
        payload={"journey_id": row.id, "consent_version": row.consent_version, "gap_count": row.gap_count, "summary_only": payload.summary_only},
    )
    bump_project_revision(session, project)
    body = {
        "id": row.id,
        "sample_count": row.sample_count,
        "gap_count": row.gap_count,
        "speed_known_count": row.speed_known_count,
        "summary": summary,
        "consent_version": row.consent_version,
    }
    store_idempotency(session, project_id, x_request_id, fp, "POST", request.url.path, 201, body)
    session.commit()
    return body


@router.get("", response_model=ResultEnvelope[list[dict]])
def list_journeys(project_id: str, session: Session = Depends(get_session)) -> ResultEnvelope[list[dict]]:
    project = ProjectService(session).get_project(project_id)
    rows = session.scalars(
        select(PhoneJourney).where(PhoneJourney.project_id == project_id).order_by(PhoneJourney.created_at.desc())
    ).all()
    items = [
        {
            "id": r.id,
            "sample_count": r.sample_count,
            "gap_count": r.gap_count,
            "speed_known_count": r.speed_known_count,
            "consent_purpose": r.consent_purpose,
            "consent_version": r.consent_version,
            "consented_at": r.consented_at,
            "retention_days": r.retention_days,
            "summary": json.loads(r.summary_json),
            "created_at": r.created_at.isoformat(),
        }
        for r in rows
    ]
    return ResultEnvelope(
        data=items,
        units={"speed": "km/h"},
        sample_count=len(items),
        source_status="simulated" if project.mode == "DEMO" else ("insufficient" if items else "unknown"),
        warnings=["Precise trip traces are omitted; phone journeys are never assumed to be buses."],
        revision=project.revision,
    )


@router.delete("/{journey_id}")
def delete_journey(project_id: str, journey_id: str, session: Session = Depends(get_session)) -> dict[str, Any]:
    ProjectService(session).get_project(project_id)
    row = session.scalars(
        select(PhoneJourney).where(PhoneJourney.id == journey_id, PhoneJourney.project_id == project_id)
    ).first()
    if row is None:
        raise NotFoundError("Journey not found in this project.")
    session.delete(row)
    session.commit()
    return {"deleted": True, "journey_id": journey_id}
