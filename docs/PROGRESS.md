# Progress — RURAL-SIGHT 2.0

**Last updated:** 2026-12-20  
**Repository:** `E:\rural-sight` (`https://github.com/Yukeshj26/Ruralsight`, branch `main`, HEAD `b112ae8`)  
**Core venv:** Python `3.14.3` (`.venv`) · **Vision venv:** Python `3.12.10` (`.venv-vision`)  
**Model:** `models/yolo11n.pt` (SHA-256 `0ebbc80d4a7680d14987a577cd21342b65ecfd94632bd9a8da63ae6417644ee1`, exact match to `models/manifest.json`)

## Module / Phase Status Ledger

| Phase / Module | Status | Notes |
|---|---|---|
| **A / M01** System Audit | **COMPLETED** | `docs/SYSTEM_AUDIT.md` created with real root causes (stale capabilities check, missing `cwd`, missing calibration UI, stale sync closures, running PID 17856 on 8010). |
| **B / M02** AI Backend Integration | **COMPLETED** | Fixed `health.py`, `detector.py`, `worker_cli.py`. Single source of truth across `/capabilities`, `/diagnostics`, `/video/model-status`. Safe subprocess (`shell=False`, `cwd=backend`, cached probe, zero private paths leaked). |
| **C / M03–M05** YOLO Model, Video Decoding & ByteTrack | **COMPLETED** | Real `YOLO11n` CPU self-test (`bus.jpg` → `bus` `0.9402`, `534.5 ms`). Real 30-frame MP4 decode + ByteTrack + line crossing (`decoded_frames=30`, `2.064 s`, `14.53 fps` CPU, `T4 bus 60.07 km/h`). Pedestrian class `0` filtered from vehicle counts. Rural footage accuracy remains **unverified**. |
| **D / M06** Interactive Speed Calibration | **COMPLETED** | Added `CalibrationEditor.tsx` (frame preview via PyAV, Line A/B click-to-draw scaled to native pixel dimensions, surveyed distance/uncertainty/source, fixed-camera confirm, invalidation on change). |
| **E / M07–M09** Smartphone GPS & Offline Sync | **COMPLETED** | Added multi-sample `acquireBestGpsFix` (`watchPosition`, best recent fix, `0–5/5–10/10–20/20–50/>50 m` bands, Leaflet accuracy circle). Fixed stale closure bug in `Shell.tsx` using refs + `visibilitychange` + focus + online + recovery + project-switch sync triggers (safe against loops). |
| **F / M10–M11** Infrastructure Audit & ClearCorner | **COMPLETED** | Full EN/TA checklist, EXIF-stripped redacted previews, atomic audit+photo IndexedDB outbox, ClearCorner user-entered FIELD geometry with exact planar math. |
| **G / M12** Journey Recording, Bus GPS & GIS | **COMPLETED** | Consented `summary_only=true` default, IndexedDB `journey_samples` restore in `review`, `X-Request-Id` idempotency, Leaflet zone layer toggles + OSM attribution + external Google Maps pin/satellite links. |
| **H / M13–M15** Prioritization, Budget & Follow-up | **COMPLETED** | Speed-independent screening worklist, hard-cap INR planner (`₹50k→C+D`, `₹40k→C+E`, `₹14,999` infeasible by `₹1`), `PlanningPage` FIELD defaults cleared, separate DiD comparisons. |
| **I / M16–M17** Dashboard, Diagnostics & UI | **COMPLETED** | Added `/diagnostics` (`DiagnosticsPage.tsx`) with EN/TA sidebar entry, live self-test trigger & annotated preview, separated KPI tiles, warm Vithara-inspired theme preserved. |
| **J / M18–M19** Mobile PWA, Auth & Deployment | **PARTIALLY COMPLETED** | Pairing auth, CSRF, proxy-header detection, role enforcement, versioned SW precache & USB `adb reverse` implemented & automated-tested. Physical Android HTTPS (`mkcert` + Caddy) field test pending handset. |
| **K / M20–M21** Reports & Automated Tests | **COMPLETED** | Full `scripts\test.ps1` + headless Chrome E2E updated and executed (see `docs/TEST_RESULTS.md`). |
| **L / M22–M23** Windows Scripts, Docs & Hackathon Kit | **COMPLETED** | Added `setup-vision.ps1`, `start-mobile.ps1`, `doctor.ps1`, `build.ps1`, `backup.ps1`, `restore.ps1`; upgraded `start.ps1` (safe port-8010 reuse, prevents WinError 10048); created consolidated docs (`AI_SETUP.md`, `MOBILE_SETUP.md`, `DEMO_SCRIPT.md`, `CHANGELOG.md`). |

## Blockers / Pending External Checks
1. **Physical Android phone test** on the live handset (GPS drift check, Airplane-mode reopen, 8-op sync recovery, `mkcert`+Caddy HTTPS).
2. **Real cleared rural road video** to evaluate YOLO11n + ByteTrack accuracy on actual Tamil Nadu mixed traffic (auto-rickshaws, tractors, cattle, rain/night).
3. **Native Tamil wording review** and **external government bus GPS API**.
4. Running PID `17856` on `127.0.0.1:8010` predates this session's backend edits — restart it cleanly via `.\scripts\start.ps1` after stopping PID `17856` to serve the updated `/capabilities` and `/diagnostics` endpoints!
