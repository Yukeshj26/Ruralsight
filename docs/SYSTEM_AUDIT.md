# Complete System Audit — RURAL-SIGHT 2.0

**Date:** 2026-12-20  
**Repository:** `E:\rural-sight` (`origin`: `https://github.com/Yukeshj26/Ruralsight`, branch `main`, HEAD `b112ae8`, uncommitted: `M models/manifest.json`)  
**Core venv:** `.venv\Scripts\python.exe` (Python `3.14.3`)  
**Vision venv:** `.venv-vision\Scripts\python.exe` (Python `3.12.10` — `torch 2.16.0+cpu`, `torchvision 0.29.2+cpu`, `cv2 4.14.0` via `opencv-python-headless 4.14.0.94`, `av 19.1.0`, `lap 0.5.14`, `ultralytics-opencv-headless 8.4.250`)  
**Model on disk:** `models/yolo11n.pt` (5,613,764 bytes, SHA-256 `0ebbc80d4a7680d14987a577cd21342b65ecfd94632bd9a8da63ae6417644ee1` — **exact match** to `models/manifest.json`)  
**Running service detected:** PID `17856` listening on `127.0.0.1:8010` (`python.exe -m app.main`, left untouched).  
**Android pilot DB:** `runtime/android-pilot/db/rural_sight.db` present (left untouched by tests).

## Findings & Root Causes

| # | Area | Severity | Root Cause (Verified in Source) | Status |
|---|---|---|---|---|
| 1 | AI Capabilities (`backend/app/api/health.py`) | **Critical** | `_detect_local_resources()` only checked `importlib.util.find_spec("cv2")` inside core `.venv` (Python 3.14.3), ignoring `settings.vision_python` and `inspect_detector_status()`. Live `GET /api/v1/capabilities` returned `opencv_installed: false` and `detector_status: "weights_missing_manual_timing_available"` even though `.venv-vision` and verified `models/yolo11n.pt` both exist. | Fixing in Phase B |
| 2 | Vision Subprocess Invocation (`backend/app/modules/video/detector.py`) | **Critical** | `subprocess.Popen([str(vision_python), "-m", "app.modules.video.worker_cli"])` omitted `cwd=str(BACKEND_DIR)` — fails with `ModuleNotFoundError: app` if server launches outside `backend/`. Also lacked `torch`/`torchvision`/`bytetrack` checks, OpenCV conflict detection, model-load probe, caching, and safe `self-test` mode. | Fixing in Phase B |
| 3 | Video Decode Validation (`backend/app/modules/video/detector.py`) | **High** | `probe_and_validate_video()` only checked `importlib.util.find_spec("av")` in core `.venv`; never delegated real PyAV decoding to `.venv-vision`. Uploaded phone MP4/MOV/WebM clips stayed `video_validated=false`. | Fixing in Phase B/C |
| 4 | Interactive Speed Calibration (`web/src/features/speed/SpeedPage.tsx`) | **High** | `Analyze video` button required `calibration_valid === true`, but **no calibration editor UI existed** to pause video, draw line A / line B, enter measured distance + uncertainty + source, and call `PUT /video/jobs/{id}/calibration`. | Building in Phase D |
| 5 | Real Worker Progress & Preview (`backend/app/modules/video/router.py`) | **Medium** | `_serialize()` returned `active_worker_job_id` without joining `JobRecord.progress_pct` / `status`. No endpoint served the uploaded video or a reference frame back to the calibration editor. | Fixing in Phase C/D |
| 6 | Smartphone GPS Acquisition (`web/src/features/overview/OverviewPage.tsx`, `web/src/features/audits/Page.tsx`) | **High** | Single `getCurrentPosition()` call can return a stale/cell-tower ~500 m initial fix. Needed temporary `watchPosition` best-recent-fix selection, configurable accuracy bands (`0–5 Excellent`, `5–10 Good`, `10–20 Review`, `20–50 Poor`, `>50 Unreliable`), accuracy circle on Leaflet map, and guaranteed `clearWatch` cleanup. | Fixing in Phase E |
| 7 | Offline Sync Triggers & Stale Closures (`web/src/app/Shell.tsx`, `web/src/offline/sync.ts`) | **High** | `Shell.tsx` registered `online` and `focus` listeners once with `[]` deps, capturing stale `syncNow` (`queueScope = undefined`)! That explains why the mobile test retained **8 pending sync operations** after reconnecting! Also missing `visibilitychange` trigger and `queueScopeRef`. | Fixing in Phase E |
| 8 | Settings & Diagnostics Route (`web/src/app/router.tsx`, `navigation.ts`) | **Medium** | No dedicated **Settings & Diagnostics** view showing core vs vision env capability flags, model checksum status, self-test trigger, offline readiness, queue health, and recovery steps without exposing private paths. | Building in Phase I/L |
| 9 | Startup & Operations Scripts (`scripts/`) | **Medium** | Missing `setup-vision.ps1`, `start-mobile.ps1`, `doctor.ps1`, `build.ps1`, `backup.ps1`, `restore.ps1`. `start.ps1` lacked safe port-8010 occupancy check (preventing WinError 10048) and vision interpreter auto-configuration. | Building in Phase L |
| 10 | Missing Documentation Consolidation | **Low** | Missing/unconsolidated `CHANGELOG.md`, `docs/SYSTEM_AUDIT.md`, `docs/AI_SETUP.md`, `docs/API_DOCUMENTATION.md`, `docs/DATABASE_SCHEMA.md`, `docs/MOBILE_SETUP.md`, `docs/OFFLINE_SYNC.md`, `docs/VIDEO_CALIBRATION.md`, `docs/DEPLOYMENT.md`, `docs/KNOWN_LIMITATIONS.md`, `docs/TROUBLESHOOTING.md`, `docs/DEMO_SCRIPT.md`, `docs/PILOT_COST.md`. | Building in Phase L |
| 11 | Planning & Reports Blank/Field Polish | **Low** | `PlanningPage.tsx` still initialized `newCode/newName/newUpfront` defaults in FIELD mode; `ReportsPage.tsx` worked cleanly and links JSON/CSV/PDF exports. | Polishing in Phase H/I |

## Verified Working Baseline (Already Implemented)
- SQLite + Alembic migrations through `0012_repair_provenance`
- Strict `DEMO` vs `FIELD` isolation (DB trigger prevents mode mutation)
- ClearCorner exact 2D planar geometry, ablation ranking, comparisons
- Mobile-first EN/TA inspection checklist, EXIF-stripped redacted Pillow previews, immutable finding lifecycle
- Consented phone journeys (`summary_only=true` default, `X-Request-Id` idempotency, IndexedDB restore in `review`)
- Single-use expiring pairing auth + HttpOnly cookie + CSRF + proxy-header detection + role enforcement
- Build-generated `sw-manifest.json` + versioned Service Worker precache + IndexedDB v2 atomic outbox
- Hard-cap INR budget optimizer + ABCDE camera extension + separate DiD evaluation comparisons
