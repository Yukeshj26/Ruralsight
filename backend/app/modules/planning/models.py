"""ORM models for planner options and saved/reviewed budget plans (migration 0008)."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import Boolean, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base, UTCDateTime


class PlannerOption(Base):
    __tablename__ = "planner_options"
    __table_args__ = (Index("ix_planner_options_project_site", "project_id", "site_id"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    code: Mapped[str] = mapped_column(String(32), nullable=False)
    site_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("sites.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    scope: Mapped[str] = mapped_column(Text, nullable=False, default="")
    beneficiary_group: Mapped[str] = mapped_column(String(120), nullable=False, default="all road users")
    conflict_group: Mapped[str | None] = mapped_column(String(64), nullable=True)
    prerequisites_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    linked_finding_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    upfront_inr: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    annual_inr: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    price_source: Mapped[str] = mapped_column(String(200), nullable=False, default="assumed demo rate")
    price_date: Mapped[str] = mapped_column(String(32), nullable=False, default="2026-12-19")
    price_confirmed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    confidence: Mapped[str] = mapped_column(String(32), nullable=False, default="illustrative")
    low_points: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    high_points: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    point_rubric: Mapped[str] = mapped_column(Text, nullable=False, default="")
    review_owner: Mapped[str] = mapped_column(String(100), nullable=False, default="district_engineer")
    followup_measure: Mapped[str] = mapped_column(String(200), nullable=False, default="Site sight-line re-check")
    origin: Mapped[str] = mapped_column(String(16), nullable=False, default="assumed")
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)


class PlannerPlan(Base):
    __tablename__ = "planner_plans"
    __table_args__ = (Index("ix_planner_plans_project", "project_id"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    state: Mapped[str] = mapped_column(String(24), nullable=False, default="proposed")
    budget_inr: Mapped[int] = mapped_column(Integer, nullable=False)
    reserve_inr: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    horizon_years: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    mandatory_sites_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    selected_codes_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    result_json: Mapped[str] = mapped_column(Text, nullable=False)
    reviewer_role: Mapped[str | None] = mapped_column(String(100), nullable=True)
    review_notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
