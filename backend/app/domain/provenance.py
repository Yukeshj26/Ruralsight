"""Provenance labels so DEMO data can never be mistaken for FIELD data."""

from dataclasses import dataclass
from datetime import datetime

from app.domain.types import ProjectMode


@dataclass(frozen=True)
class Provenance:
    project_id: str
    mode: ProjectMode
    recorded_at: datetime

    def __post_init__(self) -> None:
        if self.recorded_at.tzinfo is None:
            raise ValueError("recorded_at must be timezone-aware")

    @property
    def is_demo(self) -> bool:
        return self.mode is ProjectMode.DEMO

    @property
    def label(self) -> str:
        return "DEMO DATA - not for decisions" if self.is_demo else "FIELD DATA"
