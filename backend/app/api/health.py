"""System endpoints: database health, local resource availability and module capabilities."""

from __future__ import annotations

import importlib.util
import logging
from typing import Literal

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app import __version__
from app.db import get_session, utc_now
from app.domain.types import APP_REVISION, SEED_VERSION

logger = logging.getLogger(__name__)
router = APIRouter(tags=["system"])

MODULES: list[tuple[str, str, int]] = [
    ("geography", "Village map", 2),
    ("visibility", "Junction visibility", 3),
    ("audits", "Infrastructure audit", 4),
    ("video", "Video speed", 5),
    ("fleet", "Bus GPS", 6),
    ("planning", "Budget planner", 7),
    ("evaluation", "Follow-up", 8),
    ("reports", "Reports", 9),
]


class HealthResponse(BaseModel):
    status: Literal["ok", "unavailable"]
    database: Literal["ok", "unavailable"]
    version: str
    app_revision: str = APP_REVISION
    seed_version: str = SEED_VERSION
    checked_at: str
    interrupted_jobs_recovered: int = 0
    offline_only: bool = True
    message: str | None = None


class ModuleCapability(BaseModel):
    key: str
    label: str
    stage: int
    available: bool
    reason: str | None


class FoundationCapability(BaseModel):
    available: bool
    status: str
    version: str
    seed_version: str


class LocalResources(BaseModel):
    opencv_installed: bool
    pillow_installed: bool
    detector_weights_present: bool
    detector_status: str
    field_form_available: bool
    fixtures_present: bool
    demo_checks_enabled: bool
    extra_notes: list[str] = Field(default_factory=list)


class CapabilitiesResponse(BaseModel):
    foundation: FoundationCapability
    modules: list[ModuleCapability]
    resources: LocalResources


def _detect_local_resources(request: Request) -> LocalResources:
    settings = request.app.state.settings
    opencv_ok = importlib.util.find_spec("cv2") is not None
    pillow_ok = importlib.util.find_spec("PIL") is not None
    models_dir = settings.models_dir
    weights = []
    if models_dir.is_dir():
        weights = [
            p
            for p in models_dir.iterdir()
            if p.is_file() and p.suffix.lower() in {".pt", ".onnx", ".engine"}
        ]
    weights_ok = len(weights) > 0
    detector_status = (
        "local_weights_present"
        if (opencv_ok and weights_ok)
        else "weights_missing_manual_timing_available"
    )
    notes: list[str] = []
    if not opencv_ok:
        notes.append("OpenCV not installed in core venv; video pixel decoding disabled.")
    if not weights_ok:
        notes.append(
            "No trusted local vehicle detector weights found in models/; AI detection disabled, "
            "timing calculation and manual review remain fully available."
        )
    return LocalResources(
        opencv_installed=opencv_ok,
        pillow_installed=pillow_ok,
        detector_weights_present=weights_ok,
        detector_status=detector_status,
        field_form_available=(settings.field_form_dir / "index.html").is_file(),
        fixtures_present=(settings.fixtures_dir / "case.json").is_file(),
        demo_checks_enabled=bool(settings.enable_demo_checks),
        extra_notes=notes,
    )


@router.get(
    "/health",
    response_model=HealthResponse,
    responses={503: {"model": HealthResponse}},
)
def health(request: Request, session: Session = Depends(get_session)) -> HealthResponse | JSONResponse:
    checked_at = utc_now().isoformat()
    recovered = int(getattr(request.app.state, "interrupted_jobs_recovered", 0))
    try:
        session.execute(text("SELECT COUNT(*) FROM projects")).scalar_one()
    except SQLAlchemyError as exc:
        logger.warning("Health check failed: %s", type(exc).__name__)
        body = HealthResponse(
            status="unavailable",
            database="unavailable",
            version=__version__,
            checked_at=checked_at,
            interrupted_jobs_recovered=recovered,
            message="The local database is not available.",
        )
        return JSONResponse(status_code=503, content=body.model_dump())
    return HealthResponse(
        status="ok",
        database="ok",
        version=__version__,
        checked_at=checked_at,
        interrupted_jobs_recovered=recovered,
    )


@router.get("/capabilities", response_model=CapabilitiesResponse)
def capabilities(request: Request) -> CapabilitiesResponse:
    enabled_modules: set[str] = getattr(request.app.state, "enabled_modules", set())
    return CapabilitiesResponse(
        foundation=FoundationCapability(
            available=True,
            status="ready",
            version=__version__,
            seed_version=SEED_VERSION,
        ),
        modules=[
            ModuleCapability(
                key=key,
                label=label,
                stage=stage,
                available=key in enabled_modules,
                reason=None if key in enabled_modules else "Not implemented",
            )
            for key, label, stage in MODULES
        ],
        resources=_detect_local_resources(request),
    )
