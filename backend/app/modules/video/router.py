"""HTTP routes for video speed jobs, calibration, manual timing events and model status."""

from __future__ import annotations

import hashlib
import json
import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Query, Request, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import get_session, utc_now
from app.domain.envelope import ResultEnvelope
from app.domain.errors import ConflictError, NotFoundError, ValidationDomainError
from app.domain.jobs import bump_project_revision, record_evidence
from app.domain.types import JobStatus
from app.modules.geography.service import GeographyService
from app.modules.projects.models import JobRecord
from app.modules.projects.service import ProjectService
from app.modules.video.calibration import validate_calibration
from app.modules.video.detector import (
    extract_reference_frame,
    inspect_detector_status,
    probe_and_validate_video,
    run_local_pixel_inference,
    run_yolo_self_test,
)
from app.modules.video.models import VideoJob
from app.modules.video.speed import evaluate_timing_events

router = APIRouter(prefix="/projects/{project_id}/video", tags=["video"])


class VideoJobCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    site_id: str
    label: str = Field(min_length=1, max_length=160)
    source_mode: str = Field(default="timing_only", pattern="^(timing_only|video_file)$")
    condition: str = "day"
    direction: str = "inbound"
    # Never assume a 40 km/h target when omitted — null means descriptive reporting only.
    target_kmh: float | None = Field(default=None, gt=0)
    origin: str = "assumed"
    source: str = Field(default="manual timing events", min_length=1, max_length=200)


class CalibrationPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    measured_distance_m: float
    distance_error_m: float
    combined_time_error_s: float = 0.04
    entry_line: list[list[float]] = Field(min_length=2, max_length=2)
    exit_line: list[list[float]] = Field(min_length=2, max_length=2)
    lane: str = "inbound_main"
    direction: str = "inbound"
    fixed_camera_confirmed: bool = True
    source: str = Field(min_length=1, max_length=200)
    homography_points: list[dict[str, Any]] | None = None


class TimingEventsPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    d_m: float = Field(gt=0)
    distance_error_m: float | None = Field(default=None, ge=0)
    combined_time_error_s: float | None = Field(default=None, ge=0)
    target_kmh: float | None = Field(default=None, gt=0)
    source: str | None = Field(default=None, max_length=200)
    events: list[dict[str, Any]]


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _calibration_hash(cal: dict[str, Any]) -> str:
    return hashlib.sha256(
        json.dumps(cal, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()


def _effective_provenance(r: VideoJob) -> str | None:
    if not r.result_json:
        return None
    if r.result_provenance:
        return r.result_provenance
    # Pre-existing rows without explicit provenance stay explicitly unverified if ambiguous.
    return "unverified_legacy" if r.source_mode == "video_file" else "manual_timing"


def _is_inference_completed(r: VideoJob) -> bool:
    if not r.result_json or r.status != "completed":
        return False
    if r.result_provenance != "ai_pixel_inference":
        return False
    if r.video_sha256 and r.result_video_sha256 != r.video_sha256:
        return False
    if r.calibration_hash and r.result_calibration_hash != r.calibration_hash:
        return False
    return True


def _serialize(
    r: VideoJob,
    *,
    model_available: bool = False,
    progress_pct: int | None = None,
    worker_status: str | None = None,
) -> dict[str, Any]:
    provenance = _effective_provenance(r)
    parsed_result = json.loads(r.result_json) if r.result_json else None
    if isinstance(parsed_result, dict) and "result_provenance" not in parsed_result and provenance:
        parsed_result["result_provenance"] = provenance
    return {
        "id": r.id,
        "project_id": r.project_id,
        "site_id": r.site_id,
        "label": r.label,
        "source_mode": r.source_mode,
        "status": r.status,
        "condition": r.condition,
        "direction": r.direction,
        "target_kmh": r.target_kmh,
        "has_uploaded_video": bool(r.stored_filename),
        "video_validated": bool(r.video_validated),
        "video_sha256": r.video_sha256,
        "video_duration_s": r.video_duration_s,
        "video_width": r.video_width,
        "video_height": r.video_height,
        "video_fps": r.video_fps,
        "video_error": r.video_error,
        "active_worker_job_id": r.active_worker_job_id,
        "progress_pct": progress_pct if progress_pct is not None else (100 if r.status == "completed" else 0),
        "worker_status": worker_status,
        "model_available": bool(model_available),
        "result_provenance": provenance,
        "inference_completed": _is_inference_completed(r),
        "calibration_valid": bool(r.calibration_json),
        "calibration_hash": r.calibration_hash,
        "calibration": json.loads(r.calibration_json) if r.calibration_json else None,
        "event_count": len(json.loads(r.events_json or "[]")),
        "result": parsed_result,
        "error_message": r.error_message,
        "origin": r.origin,
        "source": r.source,
        "revision": r.revision,
        "created_at": r.created_at.isoformat(),
        "updated_at": r.updated_at.isoformat(),
    }


def _job_progress(session: Session, row: VideoJob) -> tuple[int | None, str | None]:
    if not row.active_worker_job_id:
        return None, None
    wj = session.get(JobRecord, row.active_worker_job_id)
    if wj is None:
        return None, None
    return int(wj.progress_pct), str(wj.status)


def _invalidate_outputs(row: VideoJob) -> None:
    """Replacing footage or calibration invalidates dependent computed outputs."""
    row.result_json = None
    row.result_provenance = None
    row.result_video_sha256 = None
    row.result_calibration_hash = None
    row.active_worker_job_id = None


def _get_job(session: Session, project_id: str, job_id: str) -> VideoJob:
    row = session.scalars(
        select(VideoJob).where(VideoJob.id == job_id, VideoJob.project_id == project_id)
    ).first()
    if row is None:
        raise NotFoundError("Video job not found in this project.")
    return row


def _detector_status(request: Request) -> dict[str, Any]:
    s = request.app.state.settings
    return inspect_detector_status(
        s.models_dir,
        vision_python=s.vision_python,
        diagnostics_dir=s.runtime_dir / "diagnostics",
    )


def _model_available(request: Request) -> bool:
    return bool(_detector_status(request)["ai_inference_available"])


@router.get("/model-status")
def model_status(project_id: str, request: Request, session: Session = Depends(get_session)) -> dict[str, Any]:
    ProjectService(session).get_project(project_id)
    return _detector_status(request)


@router.post("/self-test")
def trigger_self_test(project_id: str, request: Request, session: Session = Depends(get_session)) -> dict[str, Any]:
    """Run an explicit CPU YOLO inference smoke test against Ultralytics' packaged bus.jpg."""
    ProjectService(session).get_project(project_id)
    s = request.app.state.settings
    try:
        return run_yolo_self_test(
            s.models_dir,
            s.runtime_dir / "diagnostics",
            vision_python=s.vision_python,
        )
    except Exception as exc:
        raise ValidationDomainError(str(exc)) from exc


@router.get("/self-test/image")
def get_self_test_image(project_id: str, request: Request, session: Session = Depends(get_session)) -> FileResponse:
    ProjectService(session).get_project(project_id)
    img_path = (request.app.state.settings.runtime_dir / "diagnostics" / "yolo_self_test_annotated.jpg").resolve()
    if not img_path.is_file():
        raise NotFoundError("No self-test annotated image available yet.")
    return FileResponse(img_path, media_type="image/jpeg")


@router.get("/jobs", response_model=ResultEnvelope[list[dict]])
def list_jobs(
    project_id: str, request: Request, session: Session = Depends(get_session)
) -> ResultEnvelope[list[dict]]:
    project = ProjectService(session).get_project(project_id)
    avail = _model_available(request)
    rows = session.scalars(
        select(VideoJob).where(VideoJob.project_id == project_id).order_by(VideoJob.created_at.desc())
    ).all()
    items = []
    for r in rows:
        pct, ws = _job_progress(session, r)
        items.append(_serialize(r, model_available=avail, progress_pct=pct, worker_status=ws))
    return ResultEnvelope(
        data=items,
        sample_count=len(items),
        source_status="simulated" if project.mode == "DEMO" else ("ok" if items else "unknown"),
        revision=project.revision,
    )


@router.post("/jobs", status_code=status.HTTP_201_CREATED)
def create_job(
    project_id: str, payload: VideoJobCreate, request: Request, session: Session = Depends(get_session)
) -> dict[str, Any]:
    project = ProjectService(session).get_project(project_id)
    site = GeographyService(session).get_site(project_id, payload.site_id)
    detector = _detector_status(request)
    avail = bool(detector["ai_inference_available"])
    if payload.source_mode == "video_file" and not avail:
        status_label = "weights_unavailable"
        err_msg = detector["status_message"]
    elif payload.source_mode == "video_file":
        status_label = "awaiting_video"
        err_msg = None
    else:
        status_label = "awaiting_timing"
        err_msg = None
    now = utc_now()
    row = VideoJob(
        id=f"vid_{uuid.uuid4().hex[:12]}",
        project_id=project_id,
        site_id=site.id,
        label=payload.label.strip(),
        source_mode=payload.source_mode,
        status=status_label,
        condition=payload.condition,
        direction=payload.direction,
        target_kmh=payload.target_kmh,
        events_json="[]",
        result_provenance=None,
        error_message=err_msg,
        origin=payload.origin,
        source=payload.source.strip(),
        created_at=now,
        updated_at=now,
        revision=1,
    )
    session.add(row)
    bump_project_revision(session, project)
    session.commit()
    return _serialize(row, model_available=avail)


@router.get("/jobs/{job_id}")
def get_job(
    project_id: str, job_id: str, request: Request, session: Session = Depends(get_session)
) -> dict[str, Any]:
    ProjectService(session).get_project(project_id)
    row = _get_job(session, project_id, job_id)
    pct, ws = _job_progress(session, row)
    return _serialize(row, model_available=_model_available(request), progress_pct=pct, worker_status=ws)


@router.get("/jobs/{job_id}/media-stream")
def stream_uploaded_video(
    project_id: str, job_id: str, request: Request, session: Session = Depends(get_session)
) -> FileResponse:
    ProjectService(session).get_project(project_id)
    row = _get_job(session, project_id, job_id)
    if not row.stored_filename:
        raise NotFoundError("No uploaded video clip for this job.")
    base = (request.app.state.settings.video_dir / project_id).resolve()
    fpath = (base / row.stored_filename).resolve()
    if base not in fpath.parents or not fpath.is_file():
        raise NotFoundError("Stored video clip missing.")
    ext = fpath.suffix.lower()
    mime = "video/webm" if ext == ".webm" else "video/quicktime" if ext == ".mov" else "video/mp4"
    return FileResponse(fpath, media_type=mime)


@router.get("/jobs/{job_id}/preview-frame")
def get_preview_frame(
    project_id: str,
    job_id: str,
    request: Request,
    t: float = Query(default=0.0, ge=0.0),
    session: Session = Depends(get_session),
) -> FileResponse:
    ProjectService(session).get_project(project_id)
    row = _get_job(session, project_id, job_id)
    if not row.stored_filename:
        raise NotFoundError("No uploaded video clip for this job.")
    s = request.app.state.settings
    base = (s.video_dir / project_id).resolve()
    fpath = (base / row.stored_filename).resolve()
    if base not in fpath.parents or not fpath.is_file():
        raise NotFoundError("Stored video clip missing.")
    frame_dir = (s.runtime_dir / "diagnostics" / "frames").resolve()
    frame_out = frame_dir / f"{row.id}_{int(t * 10)}.jpg"
    try:
        extract_reference_frame(fpath, frame_out, timestamp_s=t, vision_python=s.vision_python)
    except Exception as exc:
        raise ValidationDomainError(f"Could not extract video frame: {str(exc)[:180]}") from exc
    return FileResponse(frame_out, media_type="image/jpeg")


_ALLOWED_VIDEO_EXTS = {".mp4", ".webm", ".mov", ".mkv"}


@router.post("/jobs/{job_id}/upload", status_code=status.HTTP_201_CREATED)
async def upload_video_file(
    project_id: str,
    job_id: str,
    request: Request,
    file: UploadFile = File(...),
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    """Store an authorized stationary video outside web/dist with strict extension/size checks."""
    ProjectService(session).get_project(project_id)
    row = _get_job(session, project_id, job_id)
    orig = Path(file.filename or "clip.mp4").name
    ext = Path(orig).suffix.lower()
    if ext not in _ALLOWED_VIDEO_EXTS:
        raise ValidationDomainError(
            f"Unsupported video extension '{ext}'. Allowed: {', '.join(sorted(_ALLOWED_VIDEO_EXTS))}."
        )
    settings = request.app.state.settings
    data = await file.read()
    if not data:
        raise ValidationDomainError("Uploaded video file is empty.")
    if len(data) > settings.max_video_bytes:
        raise ValidationDomainError(
            f"Video exceeds local limit of {settings.max_video_bytes // (1024 * 1024)} MB."
        )
    proj_dir = (settings.video_dir / project_id).resolve()
    if settings.video_dir.resolve() not in proj_dir.parents and proj_dir != settings.video_dir.resolve():
        raise ValidationDomainError("Invalid video project directory.")
    proj_dir.mkdir(parents=True, exist_ok=True)
    # Remove replaced clip file cleanly.
    if row.stored_filename:
        old_path = (proj_dir / row.stored_filename).resolve()
        if proj_dir in old_path.parents and old_path.is_file():
            old_path.unlink(missing_ok=True)
    stored = f"{uuid.uuid4().hex}{ext}"
    dest = proj_dir / stored
    dest.write_bytes(data)

    probe = probe_and_validate_video(
        dest,
        max_duration_s=settings.max_video_duration_s,
        vision_python=settings.vision_python,
    )
    if not probe.get("valid_container"):
        dest.unlink(missing_ok=True)
        raise ValidationDomainError(str(probe.get("error") or "Invalid or corrupted video file."))

    # Replacing footage invalidates any prior derived results and validation metadata.
    _invalidate_outputs(row)
    row.stored_filename = stored
    row.video_sha256 = _sha256_bytes(data)
    row.video_validated = bool(probe.get("decoded_ok"))
    row.video_duration_s = probe.get("duration_s")
    row.video_width = probe.get("width")
    row.video_height = probe.get("height")
    row.video_fps = probe.get("fps")
    row.video_error = probe.get("error")
    row.source_mode = "video_file"

    detector = inspect_detector_status(settings.models_dir, vision_python=settings.vision_python)
    avail = bool(detector["ai_inference_available"])
    if not avail:
        row.status = "weights_unavailable"
        row.error_message = detector["status_message"]
    else:
        row.status = "awaiting_calibration" if not row.calibration_json else "ready_for_inference"
        row.error_message = None
    row.updated_at = utc_now()
    row.revision += 1
    session.commit()
    return _serialize(row, model_available=avail)


@router.delete("/jobs/{job_id}")
def delete_job(
    project_id: str, job_id: str, request: Request, session: Session = Depends(get_session)
) -> dict[str, Any]:
    ProjectService(session).get_project(project_id)
    row = _get_job(session, project_id, job_id)
    if row.stored_filename:
        base = (request.app.state.settings.video_dir / project_id).resolve()
        fpath = (base / row.stored_filename).resolve()
        if base in fpath.parents and fpath.is_file():
            fpath.unlink(missing_ok=True)
    session.delete(row)
    session.commit()
    return {"deleted": True, "job_id": job_id}


@router.post("/jobs/{job_id}/cancel")
def cancel_job(
    project_id: str, job_id: str, request: Request, session: Session = Depends(get_session)
) -> dict[str, Any]:
    ProjectService(session).get_project(project_id)
    row = _get_job(session, project_id, job_id)
    if row.status == "completed":
        raise ConflictError("Completed video job cannot be cancelled.")
    if row.active_worker_job_id:
        wj = session.get(JobRecord, row.active_worker_job_id)
        if wj is not None:
            wj.cancel_requested = True
            wj.status = JobStatus.CANCELLED.value
            wj.updated_at = utc_now()
    row.status = "cancelled"
    row.active_worker_job_id = None
    row.updated_at = utc_now()
    row.revision += 1
    session.commit()
    return _serialize(row, model_available=_model_available(request))


@router.post("/jobs/{job_id}/analyze", status_code=status.HTTP_202_ACCEPTED)
def analyze_video_job(
    project_id: str, job_id: str, request: Request, session: Session = Depends(get_session)
) -> dict[str, Any]:
    """Queue genuine local CPU YOLO+ByteTrack inference on a bounded worker. Never fabricates results."""
    project = ProjectService(session).get_project(project_id)
    row = _get_job(session, project_id, job_id)
    if row.source_mode != "video_file":
        raise ValidationDomainError("Only video_file jobs can run local pixel inference.")
    if not row.stored_filename:
        raise ValidationDomainError("Upload a valid stationary video clip before running analysis.")
    if not row.calibration_json:
        raise ValidationDomainError("Calibrate two surveyed road lines with uncertainty before analyzing speed.")

    settings = request.app.state.settings
    detector = inspect_detector_status(settings.models_dir, vision_python=settings.vision_python)
    if not detector["ai_inference_available"]:
        raise ValidationDomainError(
            detector["status_message"] or "Local detector weights or CPU vision environment unavailable."
        )

    video_path = (settings.video_dir / project_id / row.stored_filename).resolve()
    if not video_path.is_file():
        raise NotFoundError("Stored video clip is missing from disk.")

    now = utc_now()
    worker_id = f"job_{uuid.uuid4().hex[:16]}"
    cal = json.loads(row.calibration_json)
    expected_video_sha = row.video_sha256
    expected_cal_hash = row.calibration_hash
    session.add(
        JobRecord(
            id=worker_id,
            project_id=project_id,
            job_type="video_pixel_inference",
            status=JobStatus.QUEUED.value,
            progress_pct=0,
            attempts=0,
            cancel_requested=False,
            created_at=now,
            updated_at=now,
        )
    )
    row.active_worker_job_id = worker_id
    row.status = "queued"
    row.error_message = None
    row.updated_at = now
    row.revision += 1
    session.commit()

    db = request.app.state.db
    models_dir = settings.models_dir
    vision_python = settings.vision_python
    req_uncert = project.mode == "FIELD"
    target_kmh = row.target_kmh
    direction = row.direction
    condition = row.condition
    site_id = row.site_id

    def _run(set_progress, is_cancelled) -> dict[str, Any]:
        with db.session_scope() as s:
            vr = s.get(VideoJob, job_id)
            if vr is not None:
                vr.status = "running"
                vr.updated_at = utc_now()
        try:
            res = run_local_pixel_inference(
                models_dir,
                video_path,
                calibration=cal,
                target_kmh=target_kmh,
                direction=direction,
                condition=condition,
                require_uncertainty=req_uncert,
                vision_python=vision_python,
                progress_cb=set_progress,
                cancel_cb=is_cancelled,
            )
            with db.session_scope() as s:
                vr = s.get(VideoJob, job_id)
                if vr is not None and not is_cancelled():
                    vr.result_json = json.dumps(res)
                    vr.result_provenance = "ai_pixel_inference"
                    vr.result_video_sha256 = expected_video_sha
                    vr.result_calibration_hash = expected_cal_hash
                    vr.status = "completed"
                    vr.active_worker_job_id = None
                    vr.updated_at = utc_now()
                    vr.revision += 1
                    record_evidence(
                        s,
                        project_id=project_id,
                        site_id=site_id,
                        module="video",
                        origin="measured" if req_uncert else "simulated",
                        method="video",
                        source=f"local pixel inference ({res.get('model_name', 'verified')})",
                        units="km/h",
                        quality="local_ai_inference",
                        sample_size=int(res.get("valid_count", 0)),
                        limitations=str(res.get("limitations", "")),
                        payload={"job_id": job_id, "result_provenance": "ai_pixel_inference", "decoded_frames": res.get("decoded_frames", 0)},
                    )
            return res
        except Exception as exc:
            with db.session_scope() as s:
                vr = s.get(VideoJob, job_id)
                if vr is not None:
                    vr.status = "cancelled" if is_cancelled() else "failed"
                    vr.error_message = str(exc)[:300]
                    vr.active_worker_job_id = None
                    vr.updated_at = utc_now()
                    vr.revision += 1
            raise

    request.app.state.job_runner.submit(worker_id, _run)
    return _serialize(row, model_available=True)


@router.post("/jobs/{job_id}/retry")
def retry_job(
    project_id: str, job_id: str, request: Request, session: Session = Depends(get_session)
) -> dict[str, Any]:
    ProjectService(session).get_project(project_id)
    row = _get_job(session, project_id, job_id)
    if row.status not in {"cancelled", "failed", "interrupted"}:
        raise ConflictError(f"Only cancelled/failed/interrupted jobs can be retried (current: {row.status}).")
    avail = _model_available(request)
    if row.source_mode == "video_file" and not avail:
        row.status = "weights_unavailable"
    elif row.source_mode == "video_file" and not row.stored_filename:
        row.status = "awaiting_video"
    else:
        row.status = "awaiting_calibration" if not row.calibration_json else "ready_for_inference"
    row.error_message = None
    row.active_worker_job_id = None
    row.updated_at = utc_now()
    row.revision += 1
    session.commit()
    return _serialize(row, model_available=avail)


@router.put("/jobs/{job_id}/calibration")
def set_calibration(
    project_id: str,
    job_id: str,
    payload: CalibrationPayload,
    request: Request,
    session: Session = Depends(get_session),
) -> dict[str, Any]:
    ProjectService(session).get_project(project_id)
    row = _get_job(session, project_id, job_id)
    cal = payload.model_dump()
    errors = validate_calibration(cal)
    if errors:
        raise ValidationDomainError(
            "Invalid calibration input.",
            details=[{"field": "calibration", "message": m} for m in errors],
        )
    new_hash = _calibration_hash(cal)
    if row.calibration_hash != new_hash:
        # Changing calibration invalidates dependent speed outputs.
        _invalidate_outputs(row)
    row.calibration_json = json.dumps(cal)
    row.calibration_hash = new_hash
    avail = _model_available(request)
    if row.source_mode == "video_file" and not avail:
        row.status = "weights_unavailable"
    elif row.source_mode == "video_file" and not row.stored_filename:
        row.status = "awaiting_video"
    else:
        row.status = "calibrated"
    row.error_message = None
    row.updated_at = utc_now()
    row.revision += 1
    session.commit()
    return _serialize(row, model_available=avail)


@router.get("/jobs/{job_id}/calibration")
def get_calibration(project_id: str, job_id: str, session: Session = Depends(get_session)) -> dict[str, Any]:
    ProjectService(session).get_project(project_id)
    row = _get_job(session, project_id, job_id)
    return {
        "job_id": row.id,
        "calibration_valid": bool(row.calibration_json),
        "calibration_hash": row.calibration_hash,
        "calibration": json.loads(row.calibration_json) if row.calibration_json else None,
    }


@router.post("/jobs/{job_id}/timing-events")
def submit_timing_events(
    project_id: str, job_id: str, payload: TimingEventsPayload, session: Session = Depends(get_session)
) -> ResultEnvelope[dict]:
    project = ProjectService(session).get_project(project_id)
    row = _get_job(session, project_id, job_id)
    if row.source_mode == "video_file":
        raise ValidationDomainError(
            "Manual timing events cannot be submitted to a pixel-inference video_file job. "
            "Create a separate timing_only job so AI execution and manual timing never mix."
        )
    source_text = (payload.source or row.source or "").strip()
    if project.mode == "FIELD" and not source_text:
        raise ValidationDomainError("A measurement source is required in FIELD mode.")
    try:
        res = evaluate_timing_events(
            d_m=payload.d_m,
            distance_error_m=payload.distance_error_m,
            combined_time_error_s=payload.combined_time_error_s,
            events=payload.events,
            target_kmh=payload.target_kmh,
            require_uncertainty=(project.mode == "FIELD"),
        )
    except ValueError as exc:
        raise ValidationDomainError(str(exc)) from exc
    res["result_provenance"] = "manual_timing"
    res["inference_completed"] = False
    row.events_json = json.dumps(payload.events)
    row.result_json = json.dumps(res)
    row.result_provenance = "manual_timing"
    row.result_calibration_hash = row.calibration_hash
    row.target_kmh = payload.target_kmh
    if payload.source and payload.source.strip():
        row.source = payload.source.strip()
    row.status = "completed"
    row.updated_at = utc_now()
    row.revision += 1
    ev = record_evidence(
        session,
        project_id=project_id,
        site_id=row.site_id,
        module="video",
        origin=row.origin,
        method="video",
        source=row.source,
        units="km/h",
        quality="timing_calculation_only",
        sample_size=res["valid_count"],
        limitations=res["limitations"],
        formula="v = 3.6 * d / t; bounds [3.6*(d-e)/(t+u), 3.6*(d+e)/(t-u)]",
        formula_version="timing-v1",
        payload={
            "job_id": row.id,
            "result_provenance": "manual_timing",
            "valid_count": res["valid_count"],
            "rejected_count": res["rejected_count"],
        },
    )
    bump_project_revision(session, project)
    session.commit()
    return ResultEnvelope(
        data=res,
        units={"speed": "km/h", "distance": "m", "time": "s"},
        sample_count=res["valid_count"],
        source_status="simulated" if project.mode == "DEMO" else "ok",
        evidence_ids=[ev.id],
        warnings=[res["limitations"]],
        revision=project.revision,
    )


@router.get("/jobs/{job_id}/results", response_model=ResultEnvelope[dict])
def get_results(
    project_id: str, job_id: str, request: Request, session: Session = Depends(get_session)
) -> ResultEnvelope[dict]:
    project = ProjectService(session).get_project(project_id)
    row = _get_job(session, project_id, job_id)
    avail = _model_available(request)
    provenance = _effective_provenance(row)
    inf_done = _is_inference_completed(row)
    if not row.result_json:
        return ResultEnvelope(
            data={
                "status": row.status,
                "mode_label": "pixel inference pending" if row.source_mode == "video_file" else "timing calculation only",
                "result_provenance": provenance,
                "inference_completed": False,
                "model_available": avail,
                "calibration_valid": bool(row.calibration_json),
                "has_uploaded_video": bool(row.stored_filename),
                "video_validated": bool(row.video_validated),
                "accepted": [],
                "rejected": [],
            },
            sample_count=0,
            source_status="insufficient",
            warnings=[row.error_message or "No results computed yet."],
            revision=project.revision,
        )
    res = json.loads(row.result_json)
    res["status"] = row.status
    res["result_provenance"] = provenance
    res["inference_completed"] = inf_done
    res["model_available"] = avail
    res["calibration_valid"] = bool(row.calibration_json)
    res["has_uploaded_video"] = bool(row.stored_filename)
    res["video_validated"] = bool(row.video_validated)
    return ResultEnvelope(
        data=res,
        units={"speed": "km/h", "distance": "m", "time": "s"},
        sample_count=int(res.get("valid_count", 0)),
        source_status="simulated" if project.mode == "DEMO" else "ok",
        warnings=[res.get("limitations", "")],
        revision=project.revision,
    )
