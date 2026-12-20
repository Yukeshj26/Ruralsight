"""Optional local detector adapter (PyAV PTS + OpenCV + YOLO/ByteTrack). No silent downloads."""

from __future__ import annotations

import hashlib
import importlib.util
import json
import subprocess
from collections.abc import Callable
from pathlib import Path
from typing import Any

from app.modules.video.tracker import COCO_CLASS_MAP, LineCrossingAccumulator

SUPPORTED_CLASSES = ("motorcycle", "car", "bus", "truck")
_MP4_BRANDS = (b"ftyp",)
_WEBM_EBML = b"\x1a\x45\xdf\xa3"


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _probe_python_env(vision_python: Path | None) -> dict[str, bool]:
    if vision_python and vision_python.is_file():
        try:
            code = (
                "import importlib.util as u, json; "
                "print(json.dumps({k: bool(u.find_spec(k)) for k in ('cv2','ultralytics','av','lap')}))"
            )
            out = subprocess.check_output([str(vision_python), "-c", code], text=True, timeout=10)
            parsed = json.loads(out.strip())
            if isinstance(parsed, dict):
                return {k: bool(parsed.get(k)) for k in ("cv2", "ultralytics", "av", "lap")}
        except Exception:
            pass
    return {
        "cv2": importlib.util.find_spec("cv2") is not None,
        "ultralytics": importlib.util.find_spec("ultralytics") is not None,
        "av": importlib.util.find_spec("av") is not None,
        "lap": importlib.util.find_spec("lap") is not None,
    }


def inspect_detector_status(models_dir: Path, vision_python: Path | None = None) -> dict[str, Any]:
    """Check local model manifest, exact configured weight filename, SHA-256 checksum and vision packages."""
    pkgs = _probe_python_env(vision_python)
    cv2_ok = pkgs["cv2"]
    ultralytics_ok = pkgs["ultralytics"]
    pyav_ok = pkgs["av"]

    manifest_path = models_dir / "manifest.json"
    manifest: dict[str, Any] = {}
    if manifest_path.is_file():
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        except Exception:
            manifest = {"error": "unreadable_manifest"}

    weight_files = []
    if models_dir.is_dir():
        for p in sorted(models_dir.iterdir()):
            if p.is_file() and p.suffix.lower() in {".pt", ".onnx", ".engine"}:
                weight_files.append(p)

    configured_name = manifest.get("model_name")
    expected_sha = manifest.get("sha256")
    active_model: str | None = None
    active_path: Path | None = None
    checksum_verified = False

    if configured_name and expected_sha:
        candidate = (models_dir / str(configured_name)).resolve()
        if candidate.is_file() and models_dir.resolve() in candidate.parents:
            actual = _sha256_file(candidate)
            if actual.lower() == str(expected_sha).lower():
                checksum_verified = True
                active_model = candidate.name
                active_path = candidate
    elif weight_files and expected_sha:
        actual = _sha256_file(weight_files[0])
        if actual.lower() == str(expected_sha).lower():
            checksum_verified = True
            active_model = weight_files[0].name
            active_path = weight_files[0]

    ai_ready = bool(cv2_ok and ultralytics_ok and pyav_ok and active_path is not None and checksum_verified)
    reason = None
    if not weight_files:
        reason = "No local detector weights present in models/. Download only verified licensed weights manually."
    elif not expected_sha or not checksum_verified:
        reason = "Local weight file name/checksum does not match models/manifest.json."
    elif not (cv2_ok and ultralytics_ok and pyav_ok):
        missing = [name for name, ok in (("opencv-python-headless", cv2_ok), ("ultralytics", ultralytics_ok), ("PyAV", pyav_ok)) if not ok]
        reason = f"Optional CPU vision packages missing ({', '.join(missing)}). Configure .venv-vision via RURAL_SIGHT_VISION_PYTHON."

    return {
        "ai_inference_available": ai_ready,
        "opencv_installed": cv2_ok,
        "ultralytics_installed": ultralytics_ok,
        "pyav_installed": pyav_ok,
        "lap_installed": pkgs["lap"],
        "vision_python_configured": bool(vision_python and vision_python.is_file()),
        "weights_found": [p.name for p in weight_files],
        "active_model": active_model,
        "checksum_verified": checksum_verified,
        "supported_classes": list(SUPPORTED_CLASSES),
        "unsupported_policy": "tractor and ambiguous classes remain 'unknown' unless validated locally",
        "plate_ocr_enabled": False,
        "manual_timing_available": True,
        "manifest": manifest,
        "status_message": "Ready for local CPU pixel inference." if ai_ready else reason,
    }


def probe_and_validate_video(video_path: Path, max_duration_s: int = 180) -> dict[str, Any]:
    """Validate uploaded video genuinely using PyAV/OpenCV when available, never fabricating decode success."""
    if not video_path.is_file():
        return {"valid_container": False, "decoded_ok": False, "error": "Video file missing."}
    size = video_path.stat().st_size
    if size < 12:
        return {"valid_container": False, "decoded_ok": False, "error": "Uploaded file is too small to be a valid video."}

    # Check actual decoder first when PyAV is installed in this process.
    if importlib.util.find_spec("av") is not None:
        import av  # type: ignore[import-not-found]

        try:
            with av.open(str(video_path)) as container:
                vstreams = [s for s in container.streams if s.type == "video"]
                if not vstreams:
                    return {"valid_container": False, "decoded_ok": False, "error": "No video stream found in file."}
                vs = vstreams[0]
                duration_s = float(vs.duration * vs.time_base) if vs.duration and vs.time_base else (
                    float(container.duration) / 1_000_000.0 if container.duration else None
                )
                if duration_s is not None and duration_s > max_duration_s:
                    return {"valid_container": True, "decoded_ok": False, "error": f"Video duration {duration_s:.1f}s exceeds limit {max_duration_s}s."}
                first_frame = next(container.decode(video=0), None)
                if first_frame is None:
                    return {"valid_container": False, "decoded_ok": False, "error": "Video contains zero decodable frames."}
                fps = float(vs.average_rate) if vs.average_rate else None
                return {
                    "valid_container": True,
                    "decoded_ok": True,
                    "width": int(first_frame.width),
                    "height": int(first_frame.height),
                    "duration_s": round(duration_s, 3) if duration_s is not None else None,
                    "fps": round(fps, 3) if fps is not None else None,
                    "error": None,
                }
        except Exception as exc:
            return {"valid_container": False, "decoded_ok": False, "error": f"Corrupt or unsupported video: {type(exc).__name__}"}

    # Fallback container header inspection ONLY — explicitly keeps decoded_ok=False!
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
        "error": "Container header recognized, but PyAV decoder is unavailable in core venv; full decode validation pending .venv-vision.",
    }


def run_local_pixel_inference(
    models_dir: Path,
    video_path: Path,
    calibration: dict[str, Any],
    *,
    target_kmh: float | None = None,
    direction: str = "inbound",
    condition: str = "unknown",
    require_uncertainty: bool = True,
    vision_python: Path | None = None,
    progress_cb: Callable[[int], None] | None = None,
    cancel_cb: Callable[[], bool] | None = None,
) -> dict[str, Any]:
    """Execute genuine local CPU YOLO + ByteTrack inference using PyAV presentation timestamps."""
    status = inspect_detector_status(models_dir, vision_python=vision_python)
    if not status["ai_inference_available"]:
        raise RuntimeError(status["status_message"] or "Local detector unavailable.")
    if not video_path.is_file():
        raise FileNotFoundError("Local video file missing.")

    core_has_all = (
        importlib.util.find_spec("cv2") is not None
        and importlib.util.find_spec("ultralytics") is not None
        and importlib.util.find_spec("av") is not None
    )
    if not core_has_all and vision_python and vision_python.is_file():
        # Delegate to isolated optional CPU vision venv via worker_cli.py.
        payload = json.dumps({
            "models_dir": str(models_dir),
            "video_path": str(video_path),
            "calibration": calibration,
            "target_kmh": target_kmh,
            "direction": direction,
            "condition": condition,
            "require_uncertainty": require_uncertainty,
        })
        proc = subprocess.Popen(
            [str(vision_python), "-m", "app.modules.video.worker_cli"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        assert proc.stdin is not None and proc.stdout is not None and proc.stderr is not None
        proc.stdin.write(payload)
        proc.stdin.close()
        while proc.poll() is None:
            if cancel_cb and cancel_cb():
                proc.terminate()
                raise RuntimeError("Analysis cancelled by operator.")
            try:
                proc.wait(timeout=0.5)
            except subprocess.TimeoutExpired:
                continue
        stdout = proc.stdout.read()
        stderr = proc.stderr.read()
        if proc.returncode != 0:
            raise RuntimeError(f"Vision worker failed (exit {proc.returncode}): {stderr[:300]}")
        return json.loads(stdout)

    # Direct in-process inference when PyAV + OpenCV + Ultralytics are installed.
    import av  # type: ignore[import-not-found]
    from ultralytics import YOLO  # type: ignore[import-not-found]

    model_path = models_dir / str(status["active_model"])
    model = YOLO(str(model_path))
    en_line = ((float(calibration["entry_line"][0][0]), float(calibration["entry_line"][0][1])), (float(calibration["entry_line"][1][0]), float(calibration["entry_line"][1][1])))
    ex_line = ((float(calibration["exit_line"][0][0]), float(calibration["exit_line"][0][1])), (float(calibration["exit_line"][1][0]), float(calibration["exit_line"][1][1])))
    acc = LineCrossingAccumulator(entry_line=en_line, exit_line=ex_line, direction=direction, condition=condition)

    frame_idx = 0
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
            results = model.track(img, tracker="bytetrack.yaml", persist=True, verbose=False, device="cpu")
            for r in results:
                boxes = getattr(r, "boxes", None)
                if boxes is None or boxes.id is None:
                    continue
                ids = boxes.id.int().tolist()
                clss = boxes.cls.int().tolist()
                coords = boxes.xyxy.tolist()
                for tid, cid, xyxy in zip(ids, clss, coords):
                    vclass = COCO_CLASS_MAP.get(int(cid), "unknown")
                    acc.observe(tid, (float(xyxy[0]), float(xyxy[1]), float(xyxy[2]), float(xyxy[3])), pts_ms, vehicle_class=vclass)
            if progress_cb and total_frames > 0 and frame_idx % 5 == 0:
                progress_cb(min(95, int((frame_idx / total_frames) * 90) + 5))

    if frame_idx == 0:
        raise RuntimeError("Decoded zero video frames.")
    if progress_cb:
        progress_cb(100)
    out = acc.finalize(calibration=calibration, target_kmh=target_kmh, require_uncertainty=require_uncertainty)
    out["decoded_frames"] = frame_idx
    out["model_name"] = status["active_model"]
    out["plate_ocr_enabled"] = False
    return out


# Backwards-compatible alias kept for any legacy imports.
def run_pixel_inference_stub_guard(models_dir: Path, video_path: Path) -> dict[str, Any]:
    return run_local_pixel_inference(models_dir, video_path, calibration={})
