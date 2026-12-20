"""ORM models for corridors, sites, corridor features and import previews (migration 0003)."""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import CheckConstraint, Float, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base, UTCDateTime


class Corridor(Base):
    __tablename__ = "corridors"
    __table_args__ = (
        CheckConstraint("length_m > 0", name="ck_corridors_length"),
        Index("ix_corridors_project", "project_id"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    code: Mapped[str] = mapped_column(String(32), nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    length_m: Mapped[float] = mapped_column(Float, nullable=False)
    time_zone: Mapped[str] = mapped_column(String(64), nullable=False, default="Asia/Kolkata")
    direction_increasing: Mapped[str] = mapped_column(String(32), nullable=False, default="inbound")
    target_kmh: Mapped[float | None] = mapped_column(Float, nullable=True)
    verified_speed_limit_kmh: Mapped[float | None] = mapped_column(Float, nullable=True)
    limit_source: Mapped[str | None] = mapped_column(String(200), nullable=True)
    limit_direction: Mapped[str | None] = mapped_column(String(32), nullable=True)
    limit_vehicle_class: Mapped[str | None] = mapped_column(String(64), nullable=True)
    limit_effective_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    approach_start_u_m: Mapped[float] = mapped_column(Float, nullable=False, default=-900.0)
    approach_end_u_m: Mapped[float] = mapped_column(Float, nullable=False, default=-400.0)
    transition_start_u_m: Mapped[float] = mapped_column(Float, nullable=False, default=-400.0)
    transition_end_u_m: Mapped[float] = mapped_column(Float, nullable=False, default=-250.0)
    core_start_u_m: Mapped[float] = mapped_column(Float, nullable=False, default=-250.0)
    core_end_u_m: Mapped[float] = mapped_column(Float, nullable=False, default=250.0)
    origin: Mapped[str] = mapped_column(String(16), nullable=False, default="assumed")
    source: Mapped[str] = mapped_column(String(200), nullable=False, default="manual entry")
    licence: Mapped[str] = mapped_column(String(120), nullable=False, default="internal")
    crs: Mapped[str] = mapped_column(String(64), nullable=False, default="LOCAL_CHAINAGE_M")
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)


class Site(Base):
    __tablename__ = "sites"
    __table_args__ = (
        CheckConstraint("centre_m >= 0", name="ck_sites_centre"),
        Index("ix_sites_project_corridor", "project_id", "corridor_id"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    corridor_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("corridors.id", ondelete="CASCADE"), nullable=False
    )
    code: Mapped[str] = mapped_column(String(32), nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    centre_m: Mapped[float] = mapped_column(Float, nullable=False)
    feature_type: Mapped[str] = mapped_column(String(64), nullable=False)
    users_json: Mapped[str] = mapped_column(Text, nullable=False, default="[]")
    lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    lon: Mapped[float | None] = mapped_column(Float, nullable=True)
    local_x: Mapped[float | None] = mapped_column(Float, nullable=True)
    local_y: Mapped[float | None] = mapped_column(Float, nullable=True)
    crs: Mapped[str] = mapped_column(String(64), nullable=False, default="LOCAL_CHAINAGE_M")
    accuracy_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    origin: Mapped[str] = mapped_column(String(16), nullable=False, default="assumed")
    source: Mapped[str] = mapped_column(String(200), nullable=False, default="manual entry")
    licence: Mapped[str] = mapped_column(String(120), nullable=False, default="internal")
    contributor_role: Mapped[str] = mapped_column(String(100), nullable=False, default="field_officer")
    village: Mapped[str | None] = mapped_column(String(120), nullable=True)
    district: Mapped[str | None] = mapped_column(String(120), nullable=True)
    road_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    location_status: Mapped[str] = mapped_column(String(32), nullable=False, default="confirmed", server_default="confirmed")
    location_source: Mapped[str | None] = mapped_column(String(48), nullable=True)
    phone_fix_lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    phone_fix_lon: Mapped[float | None] = mapped_column(Float, nullable=True)
    phone_fix_accuracy_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    phone_fix_at: Mapped[str | None] = mapped_column(String(64), nullable=True)
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)


class CorridorFeature(Base):
    __tablename__ = "corridor_features"
    __table_args__ = (Index("ix_corridor_features_project", "project_id", "corridor_id"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    corridor_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("corridors.id", ondelete="CASCADE"), nullable=False
    )
    site_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("sites.id", ondelete="SET NULL"), nullable=True
    )
    feature_type: Mapped[str] = mapped_column(String(48), nullable=False)
    label: Mapped[str] = mapped_column(String(160), nullable=False)
    chainage_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    lon: Mapped[float | None] = mapped_column(Float, nullable=True)
    crs: Mapped[str] = mapped_column(String(64), nullable=False, default="LOCAL_CHAINAGE_M")
    verified: Mapped[bool] = mapped_column(default=False, nullable=False)
    origin: Mapped[str] = mapped_column(String(16), nullable=False, default="assumed")
    source: Mapped[str] = mapped_column(String(200), nullable=False)
    licence: Mapped[str] = mapped_column(String(120), nullable=False, default="internal")
    accuracy_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    contributor_role: Mapped[str] = mapped_column(String(100), nullable=False, default="field_officer")
    observed_date: Mapped[str | None] = mapped_column(String(32), nullable=True)
    properties_json: Mapped[str] = mapped_column(Text, nullable=False, default="{}")
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)


class ImportPreview(Base):
    __tablename__ = "import_previews"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        String(32), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    corridor_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("corridors.id", ondelete="CASCADE"), nullable=False
    )
    format: Mapped[str] = mapped_column(String(16), nullable=False)
    valid_rows_json: Mapped[str] = mapped_column(Text, nullable=False)
    error_rows_json: Mapped[str] = mapped_column(Text, nullable=False)
    payload_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    committed: Mapped[bool] = mapped_column(default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), nullable=False)
