"""ORM models for saved visibility layouts and comparisons (migration 0004)."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, Float, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base, UTCDateTime


class VisibilityLayout(Base):
    __tablename__ = "visibility_layouts"
    __table_args__ = (Index("ix_vis_layouts_project_site", "project_id", "site_id"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    site_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("sites.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    is_baseline: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    parent_layout_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    near_edge_m: Mapped[float] = mapped_column(Float, nullable=False, default=5.0)
    right_lane_m: Mapped[float] = mapped_column(Float, nullable=False, default=7.0)
    left_lane_m: Mapped[float] = mapped_column(Float, nullable=False, default=11.0)
    window_m: Mapped[float] = mapped_column(Float, nullable=False, default=40.0)
    setback_m: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    obstacles_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    origin: Mapped[str] = mapped_column(String(16), nullable=False, default="assumed")
    source: Mapped[str] = mapped_column(String(200), nullable=False, default="manual entry")
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)


class VisibilityComparison(Base):
    __tablename__ = "visibility_comparisons"
    __table_args__ = (Index("ix_vis_comparisons_project_site", "project_id", "site_id"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    site_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("sites.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    baseline_layout_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("visibility_layouts.id", ondelete="CASCADE"), nullable=False
    )
    proposed_layout_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("visibility_layouts.id", ondelete="CASCADE"), nullable=False
    )
    delta_left_m: Mapped[float] = mapped_column(Float, nullable=False)
    delta_right_m: Mapped[float] = mapped_column(Float, nullable=False)
    snapshot_json: Mapped[str] = mapped_column(Text, nullable=False)
    actor_role: Mapped[str] = mapped_column(String(100), nullable=False, default="field_officer")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
