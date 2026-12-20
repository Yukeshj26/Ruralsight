"""Schemas for ClearCorner visibility solving, layouts and comparisons."""

from __future__ import annotations

import json
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.domain.types import require_finite
from app.modules.visibility.projection import Obstacle, SceneGeometry


class ObstacleInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=1, max_length=64)
    side: Literal["left", "right"]
    bounds: list[float] = Field(min_length=4, max_length=4)
    label: str = ""
    source: str = "manual"
    origin: str = "assumed"

    @field_validator("bounds")
    @classmethod
    def _bounds_finite(cls, v: list[float]) -> list[float]:
        return [require_finite(x, "bounds") for x in v]

    def to_domain(self) -> Obstacle:
        return Obstacle(
            id=self.id,
            side=self.side,
            x_min=self.bounds[0],
            x_max=self.bounds[1],
            y_min=self.bounds[2],
            y_max=self.bounds[3],
            label=self.label or self.id,
            source=self.source,
            origin=self.origin,
        )


class VisibilitySolveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    near_edge_m: float = 5.0
    right_lane_m: float = 7.0
    left_lane_m: float = 11.0
    window_m: float = 40.0
    setback_m: float = 0.0
    obstacles: list[ObstacleInput] = Field(default_factory=list)
    client_seq: int | None = None
    include_ablation: bool = True

    @field_validator("near_edge_m", "right_lane_m", "left_lane_m", "window_m", "setback_m")
    @classmethod
    def _finite(cls, v: float) -> float:
        return require_finite(v)

    def to_scene(self) -> SceneGeometry:
        return SceneGeometry(
            near_edge_m=self.near_edge_m,
            right_lane_m=self.right_lane_m,
            left_lane_m=self.left_lane_m,
            window_m=self.window_m,
            setback_m=self.setback_m,
            obstacles=tuple(o.to_domain() for o in self.obstacles),
        )


class LayoutCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=120)
    is_baseline: bool = False
    near_edge_m: float = 5.0
    right_lane_m: float = 7.0
    left_lane_m: float = 11.0
    window_m: float = 40.0
    setback_m: float = 0.0
    obstacles: list[ObstacleInput] = Field(default_factory=list)
    origin: str = "assumed"
    source: str = "manual entry"
    notes: str = ""


class LayoutPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=120)
    near_edge_m: float | None = None
    right_lane_m: float | None = None
    left_lane_m: float | None = None
    window_m: float | None = None
    setback_m: float | None = None
    obstacles: list[ObstacleInput] | None = None
    notes: str | None = None
    actor_role: str = "field_officer"
    expected_revision: int | None = None


class LayoutCloneRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=120)


class LayoutCompareRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=160)
    baseline_layout_id: str
    proposed_layout_id: str
    actor_role: str = "field_officer"


class LayoutRead(BaseModel):
    id: str
    project_id: str
    site_id: str
    name: str
    is_baseline: bool
    parent_layout_id: str | None
    near_edge_m: float
    right_lane_m: float
    left_lane_m: float
    window_m: float
    setback_m: float
    obstacles: list[dict[str, Any]]
    origin: str
    source: str
    notes: str
    revision: int
    solved: dict[str, Any]
    created_at: str
    updated_at: str

    @classmethod
    def from_orm_row(cls, row: Any, solved: dict[str, Any]) -> LayoutRead:
        return cls(
            id=row.id,
            project_id=row.project_id,
            site_id=row.site_id,
            name=row.name,
            is_baseline=bool(row.is_baseline),
            parent_layout_id=row.parent_layout_id,
            near_edge_m=row.near_edge_m,
            right_lane_m=row.right_lane_m,
            left_lane_m=row.left_lane_m,
            window_m=row.window_m,
            setback_m=row.setback_m,
            obstacles=json.loads(row.obstacles_json or "[]"),
            origin=row.origin,
            source=row.source,
            notes=row.notes,
            revision=row.revision,
            solved=solved,
            created_at=row.created_at.isoformat(),
            updated_at=row.updated_at.isoformat(),
        )
