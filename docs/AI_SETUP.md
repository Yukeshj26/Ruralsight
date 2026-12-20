# AI & Computer Vision Setup — RURAL-SIGHT 2.0

## Architecture (Separate Lightweight Core vs CPU Vision Environment)
- **Core backend venv:** `.venv\Scripts\python.exe` (Python `3.14.3` — FastAPI, SQLite, SQLAlchemy, Alembic, Pillow). No heavy AI libraries installed in core.
- **Isolated CPU vision venv:** `.venv-vision\Scripts\python.exe` (Python `3.12.10` — `torch 2.16.0+cpu`, `torchvision 0.29.2+cpu`, `opencv-python-headless 4.14.0.94`, `av 19.1.0`, `lap 0.5.14`, `ultralytics-opencv-headless 8.4.250`).
- **Single source of truth:** `backend/app/modules/video/detector.py` (`inspect_detector_status()`), shared by `/api/v1/capabilities`, `/api/v1/diagnostics`, and `/api/v1/projects/{id}/video/model-status`.

## Setup on a Clean Windows Machine
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\setup-vision.ps1
```
Place authorized weights at `models\yolo11n.pt` and confirm SHA-256 matches `models\manifest.json`:
- **Model:** `yolo11n.pt` (`YOLO11n-5599de6`, AGPL-3.0)
- **Verified SHA-256:** `0ebbc80d4a7680d14987a577cd21342b65ecfd94632bd9a8da63ae6417644ee1`
- Never install both `opencv-python` and `opencv-python-headless` inside `.venv-vision`.

## Environment Variable
```powershell
$env:RURAL_SIGHT_VISION_PYTHON = "E:\rural-sight\.venv-vision\Scripts\python.exe"
```
`scripts\start.ps1` auto-detects `.venv-vision\Scripts\python.exe` when present.

## Verified Real Local Smoke Test Results (2026-12-20)
- **Image self-test (`bus.jpg`, CPU):** `model_load_successful=true`, `inference_test_passed=true`, detected `bus` (`0.9402`), latency `534.5 ms`. Output saved under `runtime/diagnostics/yolo_self_test_annotated.jpg`.
- **Synthetic moving-bus MP4 test (`640×480`, `10 fps`, `30 frames`, `3.0 s`):** `decoded_ok=true`, `processing_duration_s=2.064`, `avg_fps_processed=14.53 fps` CPU, `mean_detection_confidence=0.5893`, `T4 bus` crossed at `60.07 km/h` (theoretical ~`61.2 km/h`).
- **Important honesty note:** These verify the **local software pipeline**, NOT real-world accuracy on rural Indian mixed traffic (auto-rickshaws, tractors, night glare, rain, camera shake). Plate OCR and driver ID are strictly disabled.
