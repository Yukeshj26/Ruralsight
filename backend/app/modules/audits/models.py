"""ORM models for audits, findings, history, redacted media, annotations and packets (migration 0005)."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import CheckConstraint, Float, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base, UTCDateTime


class Audit(Base):
    __tablename__ = "audits"
    __table_args__ = (Index("ix_audits_project_site", "project_id", "site_id"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    site_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("sites.id", ondelete="CASCADE"), nullable=False
    )
    survey_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    direction: Mapped[str] = mapped_column(String(32), nullable=False, default="inbound")
    observer_role: Mapped[str] = mapped_column(String(100), nullable=False)
    observed_at: Mapped[str] = mapped_column(String(64), nullable=False)
    observation_point: Mapped[str] = mapped_column(String(200), nullable=False)
    conditions: Mapped[str] = mapped_column(String(64), nullable=False, default="day")
    people_exposed_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    checklist_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    night_visibility: Mapped[str] = mapped_column(String(32), nullable=False, default="unknown")
    lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    lon: Mapped[float | None] = mapped_column(Float, nullable=True)
    gps_accuracy_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    location_source: Mapped[str | None] = mapped_column(String(32), nullable=True)
    hazard_type: Mapped[str | None] = mapped_column(String(64), nullable=True)
    base_revision: Mapped[int | None] = mapped_column(Integer, nullable=True)
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    origin: Mapped[str] = mapped_column(String(16), nullable=False, default="measured")
    source: Mapped[str] = mapped_column(String(200), nullable=False, default="field inspection")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)


class AuditPacket(Base):
    __tablename__ = "audit_packets"
    __table_args__ = (Index("ix_audit_packets_project_survey", "project_id", "survey_id"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    survey_id: Mapped[str] = mapped_column(String(64), nullable=False)
    payload_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    payload_json: Mapped[str] = mapped_column(Text, nullable=False)
    audit_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)


class AuditMedia(Base):
    __tablename__ = "audit_media"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    audit_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("audits.id", ondelete="CASCADE"), nullable=False
    )
    mime_type: Mapped[str] = mapped_column(String(64), nullable=False)
    byte_size: Mapped[int] = mapped_column(Integer, nullable=False)
    raw_filename: Mapped[str] = mapped_column(String(128), nullable=False)
    preview_filename: Mapped[str] = mapped_column(String(128), nullable=False)
    retention_days: Mapped[int] = mapped_column(Integer, nullable=False, default=30)
    annotations_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    deleted: Mapped[bool] = mapped_column(default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)


class Finding(Base):
    __tablename__ = "findings"
    __table_args__ = (
        CheckConstraint(
            "state IN ('reported', 'confirmed', 'proposed', 'approved', 'completed', 'checked', 'reopened', 'rejected')",
            name="ck_findings_state",
        ),
        Index("ix_findings_project_site", "project_id", "site_id"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    site_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("sites.id", ondelete="CASCADE"), nullable=False
    )
    audit_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("audits.id", ondelete="SET NULL"), nullable=True
    )
    subject: Mapped[str] = mapped_column(String(200), nullable=False)
    category: Mapped[str] = mapped_column(String(64), nullable=False, default="visibility")
    state: Mapped[str] = mapped_column(String(24), nullable=False, default="reported")
    origin: Mapped[str] = mapped_column(String(16), nullable=False, default="measured")
    source: Mapped[str] = mapped_column(String(200), nullable=False, default="field inspection")
    severity_rationale: Mapped[str] = mapped_column(Text, nullable=False, default="")
    uncertainty: Mapped[str] = mapped_column(Text, nullable=False, default="")
    night_status: Mapped[str] = mapped_column(String(32), nullable=False, default="unknown")
    reviewer_role: Mapped[str | None] = mapped_column(String(100), nullable=True)
    owner_role: Mapped[str | None] = mapped_column(String(100), nullable=True)
    due_date: Mapped[str | None] = mapped_column(String(32), nullable=True)
    rejection_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    evidence_ids_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    linked_layout_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)


class FindingHistory(Base):
    __tablename__ = "finding_history"
    __table_args__ = (Index("ix_finding_history_finding", "project_id", "finding_id"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    finding_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("findings.id", ondelete="CASCADE"), nullable=False
    )
    from_state: Mapped[str | None] = mapped_column(String(24), nullable=True)
    to_state: Mapped[str] = mapped_column(String(24), nullable=False)
    actor_role: Mapped[str] = mapped_column(String(100), nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
