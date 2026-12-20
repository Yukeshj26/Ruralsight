"""ORM models for work orders, follow-ups and before/after comparisons (migration 0009)."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import Float, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base, UTCDateTime


class WorkOrder(Base):
    __tablename__ = "work_orders"
    __table_args__ = (Index("ix_work_orders_project_site", "project_id", "site_id"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    site_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("sites.id", ondelete="CASCADE"), nullable=False
    )
    plan_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    option_code: Mapped[str | None] = mapped_column(String(32), nullable=True)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    state: Mapped[str] = mapped_column(String(24), nullable=False, default="draft")
    estimated_cost_inr: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    actual_cost_inr: Mapped[int | None] = mapped_column(Integer, nullable=True)
    implementation_date: Mapped[str | None] = mapped_column(String(32), nullable=True)
    scheduled_check_date: Mapped[str | None] = mapped_column(String(32), nullable=True)
    responsible_role: Mapped[str] = mapped_column(String(100), nullable=False, default="district_engineer")
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)


class FollowUp(Base):
    __tablename__ = "follow_ups"
    __table_args__ = (Index("ix_follow_ups_project_site", "project_id", "site_id"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    site_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("sites.id", ondelete="CASCADE"), nullable=False
    )
    work_order_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("work_orders.id", ondelete="SET NULL"), nullable=True
    )
    outcome_kind: Mapped[str] = mapped_column(String(32), nullable=False, default="visibility_measured")
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="open")
    observed_at: Mapped[str] = mapped_column(String(64), nullable=False)
    time_of_day: Mapped[str] = mapped_column(String(32), nullable=False, default="day")
    method: Mapped[str] = mapped_column(String(32), nullable=False, default="manual")
    measured_value: Mapped[float | None] = mapped_column(Float, nullable=True)
    units: Mapped[str] = mapped_column(String(32), nullable=False, default="m")
    observer_role: Mapped[str] = mapped_column(String(100), nullable=False)
    reopen_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    origin: Mapped[str] = mapped_column(String(16), nullable=False, default="measured")
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)


class EvaluationComparison(Base):
    __tablename__ = "evaluation_comparisons"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    label: Mapped[str] = mapped_column(String(240), nullable=False)
    origin: Mapped[str] = mapped_column(String(16), nullable=False, default="simulated")
    result_json: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
