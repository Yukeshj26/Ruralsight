# Changelog — RURAL-SIGHT 2.0

## 2.0.0 — 2026-12-20 (End-to-End Integration & Repair Pass)
### Fixed
- **Unified AI Capability Reporting (`backend/app/api/health.py`, `detector.py`):** `/api/v1/capabilities` now probes the isolated `.venv-vision` Python `3.12.10` environment and verifies `models/yolo11n.pt` SHA-256 instead of checking only core `.venv` (Python `3.14.3`).
- **Vision Worker `cwd` & Modes (`worker_cli.py`, `detector.py`):** Added explicit `cwd=BACKEND_DIR`, `shell=False`, timeouts, OpenCV conflict detection, `validate-video`, `extract-frame`, and `self-test` modes. Filtered COCO pedestrian class `0` from vehicle counts.
- **Offline Sync Stale Closure (`web/src/app/Shell.tsx`):** Switched `online`, `focus`, `visibilitychange`, and health-recovery handlers to refs (`queueScopeRef`, `syncNowRef`, `runHealthRef`) with safe one-shot project-change sync (fixes retained pending queue items on phone reconnect).
- **Offline Startup & Atomic Photo Sync (Stages A–F):** Served `/index.html` with `200`, generated build-time `sw-manifest.json` + stamped `sw.js`, atomic IndexedDB audit+media+Blob saves, `X-Request-Id` idempotency on multipart media & journeys, explicit video result provenance (`ai_pixel_inference` / `manual_timing` / `unverified_legacy`), proxy-aware pairing auth & session role enforcement.
- **FIELD Defaults Leakage:** Cleared hardcoded defaults in `/speed`, `/follow-up`, `/junction-visibility`, and `/budget-planner` option forms.

### Added
- Interactive two-line video calibration editor (`web/src/features/speed/CalibrationEditor.tsx`).
- Multi-sample smartphone GPS acquisition (`watchPosition`, best recent fix, accuracy review bands, Leaflet accuracy circle) (`web/src/features/overview/gps.ts`).
- Safe **Settings & Diagnostics** page (`/diagnostics`, `GET /api/v1/diagnostics`, `POST /api/v1/projects/{id}/video/self-test`).
- Windows automation scripts: `setup-vision.ps1`, `start-mobile.ps1`, `doctor.ps1`, `build.ps1`, `backup.ps1`, `restore.ps1`, plus safe port-8010 reuse in `start.ps1`.
- Documentation: `docs/SYSTEM_AUDIT.md`, `docs/AI_SETUP.md`, `docs/MOBILE_SETUP.md`, `docs/DEMO_SCRIPT.md`, updated `docs/PROGRESS.md`.
