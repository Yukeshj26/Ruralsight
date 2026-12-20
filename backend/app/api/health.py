"""System endpoints: database health, unified AI/vision capabilities, and safe diagnostics."""

from __future__ import annotations

import importlib.util
import logging
import sys
from typing import Any, Literal

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app import __version__
from app.db import get_session, utc_now
from app.domain.types import APP_REVISION, SEED_VERSION
from app.modules.video.detector import inspect_detector_status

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
    # Backward-compatible fields
    opencv_installed: bool
    pillow_installed: bool
    detector_weights_present: bool
    detector_status: str
    field_form_available: bool
    fixtures_present: bool
    demo_checks_enabled: bool
    extra_notes: list[str] = Field(default_factory=list)
    # Detailed unified truth fields (Module 02)
    core_opencv_installed: bool = False
    vision_environment_available: bool = False
    vision_python_version: str | None = None
    vision_opencv_available: bool = False
    pytorch_available: bool = False
    torchvision_available: bool = False
    yolo_available: bool = False
    bytetrack_available: bool = False
    video_decoder_available: bool = False
    model_file_present: bool = False
    model_checksum_valid: bool = False
    model_load_successful: bool = False
    inference_test_passed: bool = False
    detector_ready: bool = False
    manual_timing_available: bool = True
    failure_reason: str | None = None
    opencv_conflict_warning: str | None = None


class CapabilitiesResponse(BaseModel):
    foundation: FoundationCapability
    modules: list[ModuleCapability]
    resources: LocalResources


def _detect_local_resources(request: Request) -> LocalResources:
    settings = request.app.state.settings
    pillow_ok = importlib.util.find_spec("PIL") is not None
    det = inspect_detector_status(
        settings.models_dir,
        vision_python=settings.vision_python,
        diagnostics_dir=settings.runtime_dir / "diagnostics",
    )
    notes: list[str] = []
    if det["core_opencv_installed"]:
        notes.append("OpenCV available in core venv.")
    elif det["vision_opencv_available"]:
        notes.append(
            f"Vision OpenCV active via isolated Python {det['vision_python_version'] or '3.12'} environment "
            "(core venv stays lightweight)."
        )
    else:
        notes.append("OpenCV unavailable in both core and configured vision environment.")
    if det.get("opencv_conflict_warning"):
        notes.append(str(det["opencv_conflict_warning"]))
    if det.get("failure_reason"):
        notes.append(str(det["failure_reason"]))
    return LocalResources(
        opencv_installed=bool(det["opencv_installed"]),
        pillow_installed=pillow_ok,
        detector_weights_present=bool(det["model_file_present"]),
        detector_status=str(det["detector_status"]),
        field_form_available=(settings.field_form_dir / "index.html").is_file(),
        fixtures_present=(settings.fixtures_dir / "case.json").is_file(),
        demo_checks_enabled=bool(settings.enable_demo_checks),
        extra_notes=notes,
        core_opencv_installed=bool(det["core_opencv_installed"]),
        vision_environment_available=bool(det["vision_environment_available"]),
        vision_python_version=det["vision_python_version"],
        vision_opencv_available=bool(det["vision_opencv_available"]),
        pytorch_available=bool(det["pytorch_available"]),
        torchvision_available=bool(det["torchvision_available"]),
        yolo_available=bool(det["yolo_available"]),
        bytetrack_available=bool(det["bytetrack_available"]),
        video_decoder_available=bool(det["video_decoder_available"]),
        model_file_present=bool(det["model_file_present"]),
        model_checksum_valid=bool(det["model_checksum_valid"]),
        model_load_successful=bool(det["model_load_successful"]),
        inference_test_passed=bool(det["inference_test_passed"]),
        detector_ready=bool(det["detector_ready"]),
        manual_timing_available=True,
        failure_reason=det["failure_reason"],
        opencv_conflict_warning=det.get("opencv_conflict_warning"),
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


@router.get("/diagnostics")
def diagnostics(request: Request) -> dict[str, Any]:
    """Safe diagnostics summary with zero secrets or private filesystem paths."""
    settings = request.app.state.settings
    det = inspect_detector_status(
        settings.models_dir,
        vision_python=settings.vision_python,
        diagnostics_dir=settings.runtime_dir / "diagnostics",
        force_probe=True,
    )
    recovery: list[str] = []
    if not det["vision_environment_available"]:
        recovery.append("Run scripts\\setup-vision.ps1 or set RURAL_SIGHT_VISION_PYTHON in .env.")
    if not det["model_file_present"]:
        recovery.append("Place authorized yolo11n.pt inside models/ and update models/manifest.json.")
    elif not det["model_checksum_valid"]:
        recovery.append("Re-verify models/yolo11n.pt SHA-256 against the authoritative release checksum.")
    if det.get("opencv_conflict_warning"):
        recovery.append("Uninstall opencv-python inside .venv-vision so only opencv-python-headless remains.")
    return {
        "app_version": __version__,
        "app_revision": APP_REVISION,
        "core_python_version": f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}",
        "host_mode": "loopback" if settings.host in {"127.0.0.1", "localhost", "::1"} else "network",
        "require_auth": bool(settings.require_auth),
        "port": settings.port,
        "detector": det,
        "recovery_steps": recovery,
        "checked_at": utc_now().isoformat(),
    }
