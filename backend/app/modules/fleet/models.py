"""ORM models for optional bus GPS imports, pings and summary-only imports (migration 0007)."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import Float, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base, UTCDateTime


class FleetImport(Base):
    __tablename__ = "fleet_imports"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    source: Mapped[str] = mapped_column(String(200), nullable=False)
    format: Mapped[str] = mapped_column(String(32), nullable=False, default="normalized_csv")
    speed_unit: Mapped[str] = mapped_column(String(16), nullable=False, default="km/h")
    accepted_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    excluded_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    exclusion_counts_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    payload_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    retention_days: Mapped[int] = mapped_column(Integer, nullable=False, default=30)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)


class FleetPing(Base):
    __tablename__ = "fleet_pings"
    __table_args__ = (Index("ix_fleet_pings_project_site", "project_id", "matched_site_id"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    import_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("fleet_imports.id", ondelete="CASCADE"), nullable=False
    )
    ping_id: Mapped[str] = mapped_column(String(64), nullable=False)
    trip_token: Mapped[str] = mapped_column(String(64), nullable=False)
    time_utc: Mapped[str] = mapped_column(String(64), nullable=False)
    direction: Mapped[str] = mapped_column(String(32), nullable=False)
    chainage_m: Mapped[float] = mapped_column(Float, nullable=False)
    speed_kmh: Mapped[float] = mapped_column(Float, nullable=False)
    stop_distance_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    quality: Mapped[str] = mapped_column(String(32), nullable=False)
    matched_site_id: Mapped[str | None] = mapped_column(String(64), nullable=True)


class FleetSummaryImport(Base):
    """Preaggregated zone summaries when raw traces cannot be released."""

    __tablename__ = "fleet_summary_imports"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    site_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("sites.id", ondelete="CASCADE"), nullable=False
    )
    direction: Mapped[str] = mapped_column(String(32), nullable=False)
    source: Mapped[str] = mapped_column(String(200), nullable=False)
    trip_count: Mapped[int] = mapped_column(Integer, nullable=False)
    approach_median_kmh: Mapped[float | None] = mapped_column(Float, nullable=True)
    core_median_kmh: Mapped[float | None] = mapped_column(Float, nullable=True)
    raw_share_above_target: Mapped[float | None] = mapped_column(Float, nullable=True)
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="Preaggregated summary; distribution unavailable.")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
