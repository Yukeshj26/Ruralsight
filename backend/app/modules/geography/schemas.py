"""Schemas for corridors, sites, features and offline CSV/GeoJSON imports."""

from __future__ import annotations

import json
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.domain.types import require_finite


class CorridorCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str = Field(min_length=1, max_length=32)
    name: str = Field(min_length=1, max_length=120)
    length_m: float = Field(gt=0)
    time_zone: str = "Asia/Kolkata"
    direction_increasing: str = "inbound"
    target_kmh: float | None = Field(default=None, gt=0)
    verified_speed_limit_kmh: float | None = Field(default=None, gt=0)
    limit_source: str | None = None
    limit_direction: str | None = None
    limit_vehicle_class: str | None = None
    limit_effective_at: str | None = None
    approach_start_u_m: float = -900.0
    approach_end_u_m: float = -400.0
    transition_start_u_m: float = -400.0
    transition_end_u_m: float = -250.0
    core_start_u_m: float = -250.0
    core_end_u_m: float = 250.0
    origin: str = "assumed"
    source: str = "manual entry"
    licence: str = "internal"
    crs: str = "LOCAL_CHAINAGE_M"

    @field_validator("length_m", "approach_start_u_m", "approach_end_u_m", "transition_start_u_m", "transition_end_u_m", "core_start_u_m", "core_end_u_m")
    @classmethod
    def _finite(cls, v: float) -> float:
        return require_finite(v)


class CorridorPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=120)
    target_kmh: float | None = Field(default=None, gt=0)
    verified_speed_limit_kmh: float | None = Field(default=None, gt=0)
    limit_source: str | None = None
    limit_direction: str | None = None
    limit_vehicle_class: str | None = None
    limit_effective_at: str | None = None
    approach_start_u_m: float | None = None
    approach_end_u_m: float | None = None
    transition_start_u_m: float | None = None
    transition_end_u_m: float | None = None
    core_start_u_m: float | None = None
    core_end_u_m: float | None = None
    actor_role: str = "district_engineer"
    expected_revision: int | None = None


class CorridorRead(BaseModel):
    id: str
    project_id: str
    code: str
    name: str
    length_m: float
    time_zone: str
    direction_increasing: str
    target_kmh: float | None
    verified_speed_limit_kmh: float | None
    limit_source: str | None
    limit_direction: str | None
    limit_vehicle_class: str | None
    limit_effective_at: str | None
    approach_start_u_m: float
    approach_end_u_m: float
    transition_start_u_m: float
    transition_end_u_m: float
    core_start_u_m: float
    core_end_u_m: float
    origin: str
    source: str
    licence: str
    crs: str
    revision: int
    created_at: str
    updated_at: str

    @classmethod
    def from_orm_row(cls, r: Any) -> CorridorRead:
        return cls(
            id=r.id,
            project_id=r.project_id,
            code=r.code,
            name=r.name,
            length_m=r.length_m,
            time_zone=r.time_zone,
            direction_increasing=r.direction_increasing,
            target_kmh=r.target_kmh,
            verified_speed_limit_kmh=r.verified_speed_limit_kmh,
            limit_source=r.limit_source,
            limit_direction=r.limit_direction,
            limit_vehicle_class=r.limit_vehicle_class,
            limit_effective_at=r.limit_effective_at,
            approach_start_u_m=r.approach_start_u_m,
            approach_end_u_m=r.approach_end_u_m,
            transition_start_u_m=r.transition_start_u_m,
            transition_end_u_m=r.transition_end_u_m,
            core_start_u_m=r.core_start_u_m,
            core_end_u_m=r.core_end_u_m,
            origin=r.origin,
            source=r.source,
            licence=r.licence,
            crs=r.crs,
            revision=r.revision,
            created_at=r.created_at.isoformat(),
            updated_at=r.updated_at.isoformat(),
        )


class SiteCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    corridor_id: str | None = None
    code: str = Field(min_length=1, max_length=32)
    name: str = Field(min_length=1, max_length=120)
    centre_m: float = Field(ge=0)
    feature_type: str = Field(min_length=1, max_length=64)
    users: list[str] = Field(default_factory=list)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lon: float | None = Field(default=None, ge=-180, le=180)
    local_x: float | None = None
    local_y: float | None = None
    crs: str = "LOCAL_CHAINAGE_M"
    accuracy_m: float | None = Field(default=None, ge=0)
    origin: str = "assumed"
    source: str = "manual entry"
    licence: str = "internal"
    contributor_role: str = "field_officer"
    village: str | None = Field(default=None, max_length=120)
    district: str | None = Field(default=None, max_length=120)
    road_name: str | None = Field(default=None, max_length=160)
    location_status: str = Field(default="confirmed", pattern="^(confirmed|awaiting_confirmation|unlocated)$")
    location_source: str | None = Field(default=None, max_length=48)
    phone_fix_lat: float | None = Field(default=None, ge=-90, le=90)
    phone_fix_lon: float | None = Field(default=None, ge=-180, le=180)
    phone_fix_accuracy_m: float | None = Field(default=None, ge=0)
    phone_fix_at: str | None = Field(default=None, max_length=64)
    notes: str = ""

    @field_validator("centre_m")
    @classmethod
    def _finite_centre(cls, v: float) -> float:
        return require_finite(v, "centre_m")


class SitePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=120)
    centre_m: float | None = Field(default=None, ge=0)
    feature_type: str | None = None
    users: list[str] | None = None
    notes: str | None = None
    actor_role: str = "field_officer"
    expected_revision: int | None = None


class SiteRead(BaseModel):
    id: str
    project_id: str
    corridor_id: str
    code: str
    name: str
    centre_m: float
    feature_type: str
    users: list[str]
    lat: float | None
    lon: float | None
    local_x: float | None
    local_y: float | None
    crs: str
    accuracy_m: float | None
    origin: str
    source: str
    licence: str
    contributor_role: str
    village: str | None = None
    district: str | None = None
    road_name: str | None = None
    location_status: str = "confirmed"
    location_source: str | None = None
    phone_fix_lat: float | None = None
    phone_fix_lon: float | None = None
    phone_fix_accuracy_m: float | None = None
    phone_fix_at: str | None = None
    notes: str
    revision: int
    created_at: str
    updated_at: str

    @classmethod
    def from_orm_row(cls, r: Any) -> SiteRead:
        return cls(
            id=r.id,
            project_id=r.project_id,
            corridor_id=r.corridor_id,
            code=r.code,
            name=r.name,
            centre_m=r.centre_m,
            feature_type=r.feature_type,
            users=json.loads(r.users_json or "[]"),
            lat=r.lat,
            lon=r.lon,
            local_x=r.local_x,
            local_y=r.local_y,
            crs=r.crs,
            accuracy_m=r.accuracy_m,
            origin=r.origin,
            source=r.source,
            licence=r.licence,
            contributor_role=r.contributor_role,
            village=r.village,
            district=r.district,
            road_name=r.road_name,
            location_status=r.location_status,
            location_source=r.location_source,
            phone_fix_lat=r.phone_fix_lat,
            phone_fix_lon=r.phone_fix_lon,
            phone_fix_accuracy_m=r.phone_fix_accuracy_m,
            phone_fix_at=r.phone_fix_at,
            notes=r.notes,
            revision=r.revision,
            created_at=r.created_at.isoformat(),
            updated_at=r.updated_at.isoformat(),
        )


class CorridorFeatureCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    site_id: str | None = None
    feature_type: str
    label: str = Field(min_length=1, max_length=160)
    chainage_m: float | None = Field(default=None, ge=0)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lon: float | None = Field(default=None, ge=-180, le=180)
    crs: str = "LOCAL_CHAINAGE_M"
    origin: str = "assumed"
    source: str = Field(min_length=1, max_length=200)
    licence: str = "internal"
    accuracy_m: float | None = Field(default=None, ge=0)
    contributor_role: str = "field_officer"
    observed_date: str | None = None
    properties: dict[str, Any] = Field(default_factory=dict)


class CorridorFeatureRead(BaseModel):
    id: str
    project_id: str
    corridor_id: str
    site_id: str | None
    feature_type: str
    label: str
    chainage_m: float | None
    lat: float | None
    lon: float | None
    crs: str
    verified: bool
    origin: str
    source: str
    licence: str
    accuracy_m: float | None
    contributor_role: str
    observed_date: str | None
    properties: dict[str, Any]
    created_at: str

    @classmethod
    def from_orm_row(cls, r: Any) -> CorridorFeatureRead:
        return cls(
            id=r.id,
            project_id=r.project_id,
            corridor_id=r.corridor_id,
            site_id=r.site_id,
            feature_type=r.feature_type,
            label=r.label,
            chainage_m=r.chainage_m,
            lat=r.lat,
            lon=r.lon,
            crs=r.crs,
            verified=bool(r.verified),
            origin=r.origin,
            source=r.source,
            licence=r.licence,
            accuracy_m=r.accuracy_m,
            contributor_role=r.contributor_role,
            observed_date=r.observed_date,
            properties=json.loads(r.properties_json or "{}"),
            created_at=r.created_at.isoformat(),
        )


class ImportPreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    corridor_id: str
    format: str = Field(pattern="^(csv|geojson)$")
    content: str = Field(min_length=1)


class ImportCommitRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    preview_id: str
    actor_role: str = "field_officer"
    allow_partial: bool = False
