"""Optional local detector adapter (PyAV PTS + OpenCV + YOLO/ByteTrack via isolated .venv-vision).

No silent downloads. Single source of truth for AI readiness across /capabilities, /diagnostics,
and /video/model-status. Never leaks private filesystem paths in public payloads.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import subprocess
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from app.modules.video.tracker import COCO_CLASS_MAP, LineCrossingAccumulator

SUPPORTED_CLASSES = ("motorcycle", "car", "bus", "truck")
_MP4_BRANDS = (b"ftyp",)
_WEBM_EBML = b"\x1a\x45\xdf\xa3"
BACKEND_DIR = Path(__file__).resolve().parents[3]

_PROBE_CACHE_LOCK = threading.Lock()
_PROBE_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_PROBE_TTL_S = 15.0


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _probe_python_packages(vision_python: Path | None, *, force: bool = False) -> dict[str, Any]:
    """Probe the isolated vision interpreter (or core env if none configured) safely with shell=False."""
    if vision_python and vision_python.is_file():
        key = str(vision_python.resolve())
        now = time.monotonic()
        if not force:
            with _PROBE_CACHE_LOCK:
                cached = _PROBE_CACHE.get(key)
                if cached and (now - cached[0]) < _PROBE_TTL_S:
                    return cached[1]
        code = (
            "import importlib.util as u, importlib.metadata as m, json, sys; "
            "keys=('cv2','torch','torchvision','av','lap','ultralytics'); "
            "mods={k: bool(u.find_spec(k)) for k in keys}; "
            "bt=bool(mods.get('ultralytics') and u.find_spec('ultralytics.trackers.byte_tracker')); "
            "pkgs=[d.metadata['Name'].lower() for d in m.distributions() if d.metadata.get('Name')]; "
            "cv_dists=sorted({p for p in pkgs if 'opencv' in p}); "
            "conflict=('opencv-python' in cv_dists and 'opencv-python-headless' in cv_dists); "
            "print(json.dumps({'ok':True,'python_version':sys.version.split()[0],'modules':mods,'bytetrack':bt,'opencv_dists':cv_dists,'opencv_conflict':conflict}))"
        )
        try:
            proc = subprocess.run(
                [str(vision_python), "-c", code],
                cwd=str(BACKEND_DIR),
                capture_output=True,
                text=True,
                timeout=20,
                shell=False,
                check=False,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                parsed = json.loads(proc.stdout.strip().splitlines()[-1])
                if isinstance(parsed, dict) and parsed.get("ok"):
                    mods = parsed.get("modules") or {}
                    result = {
                        "env_available": True,
                        "isolated": True,
                        "python_version": str(parsed.get("python_version") or "unknown"),
                        "cv2": bool(mods.get("cv2")),
                        "torch": bool(mods.get("torch")),
                        "torchvision": bool(mods.get("torchvision")),
                        "av": bool(mods.get("av")),
                        "lap": bool(mods.get("lap")),
                        "ultralytics": bool(mods.get("ultralytics")),
                        "bytetrack": bool(parsed.get("bytetrack")),
                        "opencv_dists": list(parsed.get("opencv_dists") or []),
                        "opencv_conflict": bool(parsed.get("opencv_conflict")),
                        "error": None,
                    }
                    with _PROBE_CACHE_LOCK:
                        _PROBE_CACHE[key] = (now, result)
                    return result
            return {
                "env_available": False,
                "isolated": True,
                "python_version": None,
                "cv2": False,
                "torch": False,
                "torchvision": False,
                "av": False,
                "lap": False,
                "ultralytics": False,
                "bytetrack": False,
                "opencv_dists": [],
                "opencv_conflict": False,
                "error": f"Vision interpreter probe failed (exit {proc.returncode}; base Python executable may be unavailable or inaccessible).",
            }
        except subprocess.TimeoutExpired:
            return {
                "env_available": False,
                "isolated": True,
                "python_version": None,
                "cv2": False,
                "torch": False,
                "torchvision": False,
                "av": False,
                "lap": False,
                "ultralytics": False,
                "bytetrack": False,
                "opencv_dists": [],
                "opencv_conflict": False,
                "error": "Vision interpreter probe timed out after 20s.",
            }
        except OSError as exc:
            return {
                "env_available": False,
                "isolated": True,
                "python_version": None,
                "cv2": False,
                "torch": False,
                "torchvision": False,
                "av": False,
                "lap": False,
                "ultralytics": False,
                "bytetrack": False,
                "opencv_dists": [],
                "opencv_conflict": False,
                "error": f"Vision interpreter could not execute: {type(exc).__name__}",
            }

    ultralytics_ok = importlib.util.find_spec("ultralytics") is not None
    bytetrack_ok = False
    if ultralytics_ok:
        try:
            bytetrack_ok = importlib.util.find_spec("ultralytics.trackers.byte_tracker") is not None
        except Exception:
            bytetrack_ok = False
    return {
        "env_available": False,
        "isolated": False,
        "python_version": None,
        "cv2": importlib.util.find_spec("cv2") is not None,
        "torch": importlib.util.find_spec("torch") is not None,
        "torchvision": importlib.util.find_spec("torchvision") is not None,
        "av": importlib.util.find_spec("av") is not None,
        "lap": importlib.util.find_spec("lap") is not None,
        "ultralytics": ultralytics_ok,
        "bytetrack": bytetrack_ok,
        "opencv_dists": [],
        "opencv_conflict": False,
        "error": None,
    }


def _verify_model_manifest(models_dir: Path) -> dict[str, Any]:
    manifest_path = models_dir / "manifest.json"
    manifest: dict[str, Any] = {}
    if manifest_path.is_file():
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        except Exception:
            manifest = {"error": "unreadable_manifest"}

    weight_files: list[Path] = []
    if models_dir.is_dir():
        weight_files = [
            p
            for p in sorted(models_dir.iterdir())
            if p.is_file() and p.suffix.lower() in {".pt", ".onnx", ".engine"}
        ]

    configured_name = manifest.get("model_name")
    expected_sha = manifest.get("sha256")
    active_model: str | None = None
    checksum_verified = False

    if configured_name and expected_sha:
        candidate = (models_dir / str(configured_name)).resolve()
        if candidate.is_file() and models_dir.resolve() in candidate.parents:
            if _sha256_file(candidate).lower() == str(expected_sha).lower():
                checksum_verified = True
                active_model = candidate.name
    elif weight_files and expected_sha:
        if _sha256_file(weight_files[0]).lower() == str(expected_sha).lower():
            checksum_verified = True
            active_model = weight_files[0].name

    return {
        "manifest": manifest,
        "weights_found": [p.name for p in weight_files],
        "model_file_present": len(weight_files) > 0,
        "active_model": active_model,
        "checksum_verified": checksum_verified,
        "expected_sha_present": bool(expected_sha),
    }


def _read_last_self_test(diagnostics_dir: Path | None) -> dict[str, Any]:
    if not diagnostics_dir:
        return {"model_load_successful": False, "inference_test_passed": False, "last_self_test": None}
    report_path = diagnostics_dir / "yolo_self_test.json"
    if not report_path.is_file():
        return {"model_load_successful": False, "inference_test_passed": False, "last_self_test": None}
    try:
        data = json.loads(report_path.read_text(encoding="utf-8"))
        return {
            "model_load_successful": bool(data.get("model_load_successful")),
            "inference_test_passed": bool(data.get("inference_test_passed")),
            "last_self_test": {
                "checked_at": data.get("checked_at"),
                "model_name": data.get("model_name"),
                "model_version": data.get("model_version"),
                "device": data.get("device"),
                "inference_ms": data.get("inference_ms"),
                "vehicle_detections": data.get("vehicle_detections", []),
                "source_image": data.get("source_image"),
            },
        }
    except Exception:
        return {"model_load_successful": False, "inference_test_passed": False, "last_self_test": None}


def inspect_detector_status(
    models_dir: Path,
    vision_python: Path | None = None,
    *,
    diagnostics_dir: Path | None = None,
    force_probe: bool = False,
) -> dict[str, Any]:
    """Single source of truth for AI/vision readiness. Never exposes private absolute paths."""
    core_cv2 = importlib.util.find_spec("cv2") is not None
    pkgs = _probe_python_packages(vision_python, force=force_probe)
    mdl = _verify_model_manifest(models_dir)
    st = _read_last_self_test(diagnostics_dir)

    cv2_ok = bool(pkgs["cv2"])
    ultralytics_ok = bool(pkgs["ultralytics"])
    pyav_ok = bool(pkgs["av"])
    torch_ok = bool(pkgs["torch"])
    bytetrack_ok = bool(pkgs["bytetrack"])
    lap_ok = bool(pkgs["lap"])

    vision_env_ok = bool(pkgs["env_available"] or (core_cv2 and ultralytics_ok and pyav_ok and torch_ok))
    model_ok = bool(mdl["model_file_present"] and mdl["checksum_verified"])
    detector_ready = bool(vision_env_ok and cv2_ok and ultralytics_ok and pyav_ok and torch_ok and bytetrack_ok and lap_ok and model_ok)

    failure_reason: str | None = None
    if pkgs.get("error"):
        failure_reason = str(pkgs["error"])
    elif not mdl["model_file_present"]:
        failure_reason = "No local detector weights present in models/. Download only verified licensed weights manually."
    elif not mdl["expected_sha_present"] or not mdl["checksum_verified"]:
        failure_reason = "Local weight file name or SHA-256 checksum does not match models/manifest.json."
    elif not (cv2_ok and torch_ok and ultralytics_ok and pyav_ok and bytetrack_ok and lap_ok):
        missing = [
            name
            for name, ok in (
                ("opencv-python-headless", cv2_ok),
                ("torch", torch_ok),
                ("ultralytics", ultralytics_ok),
                ("PyAV", pyav_ok),
                ("ByteTrack", bytetrack_ok),
                ("lap", lap_ok),
            )
            if not ok
        ]
        failure_reason = f"Vision dependencies missing ({', '.join(missing)}). Run scripts\\setup-vision.ps1 or configure RURAL_SIGHT_VISION_PYTHON."

    conflict_warning = (
        "Both opencv-python and opencv-python-headless detected in vision venv; keep only opencv-python-headless."
        if pkgs.get("opencv_conflict")
        else None
    )

    if detector_ready:
        detector_status = "ready"
        status_message = f"Ready for local CPU pixel inference ({mdl['active_model']})."
    elif not mdl["model_file_present"]:
        detector_status = "weights_missing_manual_timing_available"
        status_message = failure_reason
    elif not mdl["checksum_verified"]:
        detector_status = "weights_checksum_invalid"
        status_message = failure_reason
    else:
        detector_status = "vision_env_unavailable"
        status_message = failure_reason

    return {
        # Backward-compatible fields
        "ai_inference_available": detector_ready,
        "opencv_installed": bool(core_cv2 or cv2_ok),
        "ultralytics_installed": ultralytics_ok,
        "pyav_installed": pyav_ok,
        "lap_installed": lap_ok,
        "vision_python_configured": bool(vision_python and vision_python.is_file()),
        "weights_found": mdl["weights_found"],
        "active_model": mdl["active_model"],
        "checksum_verified": mdl["checksum_verified"],
        "supported_classes": list(SUPPORTED_CLASSES),
        "unsupported_policy": "tractor and ambiguous detections stay 'unknown' unless locally validated",
        "plate_ocr_enabled": False,
        "manual_timing_available": True,
        "manifest": {
            "model_name": mdl["manifest"].get("model_name"),
            "version": mdl["manifest"].get("version"),
            "licence": mdl["manifest"].get("licence"),
            "sha256": mdl["manifest"].get("sha256"),
        },
        "status_message": status_message,
        # Detailed capability truth fields (Module 02)
        "core_opencv_installed": core_cv2,
        "vision_environment_available": vision_env_ok,
        "vision_python_version": pkgs["python_version"],
        "vision_opencv_available": cv2_ok,
        "opencv_distributions": pkgs["opencv_dists"],
        "opencv_conflict_warning": conflict_warning,
        "pytorch_available": torch_ok,
        "torchvision_available": bool(pkgs["torchvision"]),
        "yolo_available": ultralytics_ok,
        "bytetrack_available": bytetrack_ok,
        "video_decoder_available": pyav_ok,
        "model_file_present": mdl["model_file_present"],
        "model_checksum_valid": mdl["checksum_verified"],
        "model_load_successful": st["model_load_successful"],
        "inference_test_passed": st["inference_test_passed"],
        "last_self_test": st["last_self_test"],
        "detector_ready": detector_ready,
        "detector_status": detector_status,
        "failure_reason": failure_reason,
    }


def _invoke_worker_cli(
    vision_python: Path,
    mode: str,
    payload: dict[str, Any],
    *,
    timeout_s: int = 300,
    cancel_cb: Callable[[], bool] | None = None,
) -> dict[str, Any]:
    """Run app.modules.video.worker_cli inside isolated .venv-vision with explicit cwd and shell=False."""
    proc = subprocess.Popen(
        [str(vision_python), "-m", "app.modules.video.worker_cli", "--mode", mode],
        cwd=str(BACKEND_DIR),
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        shell=False,
    )
    assert proc.stdin is not None and proc.stdout is not None and proc.stderr is not None
    proc.stdin.write(json.dumps(payload))
    proc.stdin.close()
    started = time.monotonic()
    while proc.poll() is None:
        if cancel_cb and cancel_cb():
            proc.terminate()
            raise RuntimeError("Analysis cancelled by operator.")
        if time.monotonic() - started > timeout_s:
            proc.terminate()
            raise RuntimeError(f"Vision worker timed out after {timeout_s}s.")
        try:
            proc.wait(timeout=0.5)
        except subprocess.TimeoutExpired:
            continue
    stdout = proc.stdout.read()
    stderr = proc.stderr.read()
    if proc.returncode != 0:
        raise RuntimeError(f"Vision worker failed (exit {proc.returncode}): {stderr.strip()[:300]}")
    lines = [ln for ln in stdout.splitlines() if ln.strip()]
    if not lines:
        raise RuntimeError("Vision worker produced empty output.")
    return json.loads(lines[-1])


def probe_and_validate_video(
    video_path: Path,
    max_duration_s: int = 180,
    *,
    vision_python: Path | None = None,
) -> dict[str, Any]:
    """Validate uploaded video genuinely using PyAV (in core or .venv-vision), never fabricating decode success."""
    if not video_path.is_file():
        return {"valid_container": False, "decoded_ok": False, "error": "Video file missing."}
    if video_path.stat().st_size < 12:
        return {"valid_container": False, "decoded_ok": False, "error": "Uploaded file is too small to be a valid video."}

    # Delegate real PyAV decoding to isolated .venv-vision when core venv lacks PyAV.
    if importlib.util.find_spec("av") is None and vision_python and vision_python.is_file():
        try:
            return _invoke_worker_cli(
                vision_python,
                "validate-video",
                {"video_path": str(video_path), "max_duration_s": max_duration_s},
                timeout_s=30,
            )
        except Exception:
            # Worker interpreter unavailable/inaccessible: fall back to header-only check keeping decoded_ok=False!
            pass

    if importlib.util.find_spec("av") is not None:
        import av  # type: ignore[import-not-found]

        try:
            with av.open(str(video_path)) as container:
                vstreams = [s for s in container.streams if s.type == "video"]
                if not vstreams:
                    return {"valid_container": False, "decoded_ok": False, "error": "No video stream found in file."}
                vs = vstreams[0]
                duration_s = (
                    float(vs.duration * vs.time_base)
                    if vs.duration and vs.time_base
                    else (float(container.duration) / 1_000_000.0 if container.duration else None)
                )
                if duration_s is not None and duration_s > max_duration_s:
                    return {
                        "valid_container": True,
                        "decoded_ok": False,
                        "error": f"Video duration {duration_s:.1f}s exceeds limit {max_duration_s}s.",
                    }
                first_frame = next(container.decode(video=0), None)
                if first_frame is None:
                    return {"valid_container": False, "decoded_ok": False, "error": "Video contains zero decodable frames."}
                fps = float(vs.average_rate) if vs.average_rate else None
                rotation = 0
                if vs.metadata and vs.metadata.get("rotate"):
                    try:
                        rotation = int(vs.metadata["rotate"])
                    except ValueError:
                        rotation = 0
                return {
                    "valid_container": True,
                    "decoded_ok": True,
                    "width": int(first_frame.width),
                    "height": int(first_frame.height),
                    "duration_s": round(duration_s, 3) if duration_s is not None else None,
                    "fps": round(fps, 3) if fps is not None else None,
                    "frame_count": int(vs.frames) if vs.frames else None,
                    "rotation_deg": rotation,
                    "codec": str(vs.codec_context.name) if vs.codec_context else None,
                    "error": None,
                }
        except Exception as exc:
            return {"valid_container": False, "decoded_ok": False, "error": f"Corrupt or unsupported video: {type(exc).__name__}"}

    head = video_path.read_bytes()[:32]
    is_mp4 = any(b in head[4:16] for b in _MP4_BRANDS)
    is_webm = head.startswith(_WEBM_EBML)
    if not (is_mp4 or is_webm):
        return {
            "valid_container": False,
            "decoded_ok": False,
            "error": "Unrecognized video container header (damaged or disguised file rejected).",
        }
    return {
        "valid_container": True,
        "decoded_ok": False,
        "width": None,
        "height": None,
        "duration_s": None,
        "fps": None,
        "error": "Container header recognized, but PyAV decoder is unavailable; full decode validation pending .venv-vision.",
    }


def extract_reference_frame(
    video_path: Path,
    out_jpeg: Path,
    *,
    timestamp_s: float = 0.0,
    vision_python: Path | None = None,
) -> dict[str, Any]:
    """Extract one reference frame JPEG using PyAV for the interactive calibration editor."""
    if importlib.util.find_spec("av") is None and vision_python and vision_python.is_file():
        return _invoke_worker_cli(
            vision_python,
            "extract-frame",
            {"video_path": str(video_path), "out_jpeg": str(out_jpeg), "timestamp_s": timestamp_s},
            timeout_s=30,
        )
    import av  # type: ignore[import-not-found]

    out_jpeg.parent.mkdir(parents=True, exist_ok=True)
    with av.open(str(video_path)) as container:
        if timestamp_s > 0:
            container.seek(int(timestamp_s * 1_000_000), any_frame=False, backward=True)
        frame = next(container.decode(video=0), None)
        if frame is None:
            raise RuntimeError("Could not decode reference frame from video.")
        img = frame.to_image()
        img.save(str(out_jpeg), format="JPEG", quality=88)
        return {
            "ok": True,
            "width": int(frame.width),
            "height": int(frame.height),
            "pts_ms": float(frame.pts * frame.time_base) * 1000.0 if (frame.pts is not None and frame.time_base) else 0.0,
        }


def run_yolo_self_test(
    models_dir: Path,
    diagnostics_dir: Path,
    *,
    vision_python: Path | None = None,
    sample_image: Path | None = None,
) -> dict[str, Any]:
    """Run a genuine CPU YOLO11n inference test on Ultralytics' packaged bus.jpg (or authorized sample)."""
    status = inspect_detector_status(models_dir, vision_python=vision_python)
    if not status["detector_ready"]:
        raise RuntimeError(status["failure_reason"] or "Detector is not ready.")
    diagnostics_dir.mkdir(parents=True, exist_ok=True)
    core_has_all = (
        importlib.util.find_spec("cv2") is not None
        and importlib.util.find_spec("ultralytics") is not None
        and importlib.util.find_spec("av") is not None
    )
    if not core_has_all and vision_python and vision_python.is_file():
        res = _invoke_worker_cli(
            vision_python,
            "self-test",
            {
                "models_dir": str(models_dir),
                "diagnostics_dir": str(diagnostics_dir),
                "sample_image": str(sample_image) if sample_image else None,
            },
            timeout_s=120,
        )
        (diagnostics_dir / "yolo_self_test.json").write_text(json.dumps(res, indent=2), encoding="utf-8")
        return res

    from datetime import datetime, timezone
    from ultralytics import YOLO  # type: ignore[import-not-found]
    import ultralytics  # type: ignore[import-not-found]

    model_name = str(status["active_model"])
    model_path = models_dir / model_name
    img_path = sample_image
    if img_path is None or not img_path.is_file():
        img_path = Path(ultralytics.__file__).resolve().parent / "assets" / "bus.jpg"
    if not img_path.is_file():
        raise FileNotFoundError("No authorized sample image available for inference self-test.")

    t0 = time.perf_counter()
    model = YOLO(str(model_path))
    model_loaded = True
    results = model.predict(str(img_path), device="cpu", verbose=False, conf=0.25)
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)

    detections: list[dict[str, Any]] = []
    annotated_name = "yolo_self_test_annotated.jpg"
    annotated_path = diagnostics_dir / annotated_name
    for r in results:
        boxes = getattr(r, "boxes", None)
        if boxes is not None and len(boxes) > 0:
            for cid, conf in zip(boxes.cls.int().tolist(), boxes.conf.tolist()):
                vclass = COCO_CLASS_MAP.get(int(cid), "unknown")
                if vclass != "unknown":
                    detections.append({"class": vclass, "confidence": round(float(conf), 4)})
        # Save annotated preview inside ignored runtime/diagnostics/
        r.save(filename=str(annotated_path))

    out = {
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "model_name": model_name,
        "model_version": status["manifest"].get("version"),
        "device": "cpu",
        "source_image": img_path.name,
        "annotated_image": annotated_name if annotated_path.is_file() else None,
        "inference_ms": elapsed_ms,
        "vehicle_detections": detections,
        "vehicle_count": len(detections),
        "model_load_successful": model_loaded,
        "inference_test_passed": bool(model_loaded and len(detections) > 0),
        "note": "Model smoke test on reference image only — NOT measured rural field accuracy.",
    }
    (diagnostics_dir / "yolo_self_test.json").write_text(json.dumps(out, indent=2), encoding="utf-8")
    return out


def run_local_pixel_inference(
    models_dir: Path,
    video_path: Path,
    calibration: dict[str, Any] | None,
    *,
    target_kmh: float | None = None,
    direction: str = "inbound",
    condition: str = "unknown",
    conf_threshold: float = 0.25,
    require_uncertainty: bool = True,
    vision_python: Path | None = None,
    progress_cb: Callable[[int], None] | None = None,
    cancel_cb: Callable[[], bool] | None = None,
) -> dict[str, Any]:
    """Execute genuine local CPU YOLO + ByteTrack inference using PyAV presentation timestamps."""
    status = inspect_detector_status(models_dir, vision_python=vision_python)
    if not status["detector_ready"]:
        raise RuntimeError(status["failure_reason"] or "Local detector unavailable.")
    if not video_path.is_file():
        raise FileNotFoundError("Local video file missing.")

    core_has_all = (
        importlib.util.find_spec("cv2") is not None
        and importlib.util.find_spec("ultralytics") is not None
        and importlib.util.find_spec("av") is not None
    )
    if not core_has_all and vision_python and vision_python.is_file():
        return _invoke_worker_cli(
            vision_python,
            "infer",
            {
                "models_dir": str(models_dir),
                "video_path": str(video_path),
                "calibration": calibration,
                "target_kmh": target_kmh,
                "direction": direction,
                "condition": condition,
                "conf_threshold": conf_threshold,
                "require_uncertainty": require_uncertainty,
            },
            timeout_s=600,
            cancel_cb=cancel_cb,
        )

    import av  # type: ignore[import-not-found]
    from ultralytics import YOLO  # type: ignore[import-not-found]

    t_start = time.perf_counter()
    model_path = models_dir / str(status["active_model"])
    model = YOLO(str(model_path))

    cal = calibration or {}
    en_raw = cal.get("entry_line") or [[0.0, 0.0], [1.0, 0.0]]
    ex_raw = cal.get("exit_line") or [[0.0, 1.0], [1.0, 1.0]]
    en_line = ((float(en_raw[0][0]), float(en_raw[0][1])), (float(en_raw[1][0]), float(en_raw[1][1])))
    ex_line = ((float(ex_raw[0][0]), float(ex_raw[0][1])), (float(ex_raw[1][0]), float(ex_raw[1][1])))
    acc = LineCrossingAccumulator(entry_line=en_line, exit_line=ex_line, direction=direction, condition=condition)

    frame_idx = 0
    raw_class_counts: dict[str, int] = {}
    conf_samples: list[float] = []
    with av.open(str(video_path)) as container:
        vs = next((s for s in container.streams if s.type == "video"), None)
        if vs is None:
            raise RuntimeError("Video has no video stream.")
        total_frames = int(vs.frames) if vs.frames else 0
        for frame in container.decode(video=0):
            if cancel_cb and cancel_cb():
                raise RuntimeError("Analysis cancelled by operator.")
            frame_idx += 1
            if frame.pts is None or frame.time_base is None:
                continue
            pts_ms = float(frame.pts * frame.time_base) * 1000.0
            img = frame.to_ndarray(format="bgr24")
            results = model.track(
                img,
                tracker="bytetrack.yaml",
                persist=True,
                conf=conf_threshold,
                verbose=False,
                device="cpu",
            )
            for r in results:
                boxes = getattr(r, "boxes", None)
                if boxes is None or boxes.id is None:
                    continue
                ids = boxes.id.int().tolist()
                clss = boxes.cls.int().tolist()
                confs = boxes.conf.tolist()
                coords = boxes.xyxy.tolist()
                for tid, cid, cf, xyxy in zip(ids, clss, confs, coords):
                    # Ignore pedestrians (COCO class 0) so bystanders are never counted as vehicle passages.
                    if int(cid) == 0:
                        continue
                    vclass = COCO_CLASS_MAP.get(int(cid), "unknown")
                    raw_class_counts[vclass] = raw_class_counts.get(vclass, 0) + 1
                    conf_samples.append(float(cf))
                    acc.observe(
                        tid,
                        (float(xyxy[0]), float(xyxy[1]), float(xyxy[2]), float(xyxy[3])),
                        pts_ms,
                        vehicle_class=vclass,
                    )
            if progress_cb and total_frames > 0 and frame_idx % 5 == 0:
                progress_cb(min(95, int((frame_idx / total_frames) * 90) + 5))

    if frame_idx == 0:
        raise RuntimeError("Decoded zero video frames.")
    if progress_cb:
        progress_cb(100)
    elapsed_s = round(time.perf_counter() - t_start, 3)
    out = acc.finalize(calibration=calibration, target_kmh=target_kmh, require_uncertainty=require_uncertainty)
    out["decoded_frames"] = frame_idx
    out["processing_duration_s"] = elapsed_s
    out["avg_fps_processed"] = round(frame_idx / elapsed_s, 2) if elapsed_s > 0 else None
    out["mean_detection_confidence"] = round(sum(conf_samples) / len(conf_samples), 4) if conf_samples else None
    out["frame_detection_counts"] = raw_class_counts
    out["model_name"] = status["active_model"]
    out["model_version"] = status["manifest"].get("version")
    out["plate_ocr_enabled"] = False
    out["device"] = "cpu"
    return out


def run_pixel_inference_stub_guard(models_dir: Path, video_path: Path) -> dict[str, Any]:
    return run_local_pixel_inference(models_dir, video_path, calibration=None)
