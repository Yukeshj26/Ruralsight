"""ORM models for video speed jobs, calibrations and passages (migration 0006)."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, Float, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base, UTCDateTime


class VideoJob(Base):
    __tablename__ = "video_jobs"
    __table_args__ = (Index("ix_video_jobs_project_site", "project_id", "site_id"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    site_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("sites.id", ondelete="CASCADE"), nullable=False
    )
    label: Mapped[str] = mapped_column(String(160), nullable=False)
    source_mode: Mapped[str] = mapped_column(String(32), nullable=False, default="timing_only")
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="awaiting_calibration")
    condition: Mapped[str] = mapped_column(String(32), nullable=False, default="day")
    direction: Mapped[str] = mapped_column(String(32), nullable=False, default="inbound")
    target_kmh: Mapped[float | None] = mapped_column(Float, nullable=True)
    stored_filename: Mapped[str | None] = mapped_column(String(128), nullable=True)
    video_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    video_duration_s: Mapped[float | None] = mapped_column(Float, nullable=True)
    video_width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    video_height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    video_fps: Mapped[float | None] = mapped_column(Float, nullable=True)
    video_validated: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    video_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    active_worker_job_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    calibration_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    calibration_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    events_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    result_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    result_provenance: Mapped[str | None] = mapped_column(String(32), nullable=True)
    result_calibration_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    result_video_sha256: Mapped[str | None] = mapped_column(String(64), nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    origin: Mapped[str] = mapped_column(String(16), nullable=False, default="simulated")
    source: Mapped[str] = mapped_column(String(200), nullable=False, default="manual timing events")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
