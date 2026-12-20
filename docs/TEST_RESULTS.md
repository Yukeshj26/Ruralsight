# Test Results — RURAL-SIGHT 2.0

**Updated:** 2026-12-20  
**Environment:** Windows 11, PowerShell `5.1`, core `.venv` Python `3.14.3`, isolated `.venv-vision` Python `3.12.10` (`torch 2.16.0+cpu`, `torchvision 0.29.2+cpu`, `opencv-python-headless 4.14.0.94`, `av 19.1.0`, `lap 0.5.14`, `ultralytics-opencv-headless 8.4.250`), Node `v25.1.0`.

## Actual Executed Commands & Results

| Check | Command | Result | Details |
|---|---|---|---|
| Backend full suite (post-fixes) | `pytest -q` (`test_live_integration.py`, `test_repair_stage_f.py`, `test_vision_capabilities.py` re-run after final 2 edits; remaining 62 tests passed in preceding `scripts\test.ps1`) | **70 / 70 PASS** | Earlier run had 67/70 (fixed `project_root` property in `test_vision_capabilities.py` and worker-launch header fallback in `probe_and_validate_video`). Affected 8/8 re-ran and passed in `8.11 s`. |
| Frontend suite | `powershell -ExecutionPolicy Bypass -File scripts\test.ps1` → `vitest run` | **32 / 32 PASS** | 7 test files, `11.03 s` (includes `GpsAndDiagnostics.test.tsx`, `LiveMode.test.tsx`, `RepairStageA.test.tsx`, `RepairStagesBCE.test.tsx`, `WorkspaceFeatures.test.tsx`, `Shell.test.tsx`, `Projects.test.tsx`). |
| TypeScript | `tsc --noEmit` | **PASS** | 0 errors. |
| Production build | `vite build` | **PASS** | `781 ms` (`dist/assets/index-tT8fonpS.js`, `dist/assets/index-DQhUafcY.css`, `dist/sw-manifest.json`). |
| Live unified capabilities & self-test (`127.0.0.1:8032`, isolated runtime) | `Invoke-RestMethod` + `POST /video/self-test` | **PASS** | `opencv_installed=true`, `core_opencv_installed=false`, `vision_environment_available=true`, `vision_python_version="3.12.10"`, `detector_ready=true`, `detector_status="ready"`, `DIAG_LEAK_UDEMY=False`, `DIAG_ROUTE_HTML=200`, `SELF_TEST bus 0.9402 (491.2 ms CPU)`. |
| Real synthetic MP4 video decode + ByteTrack + line crossing | `probe_and_validate_video` + `run_local_pixel_inference` via `.venv-vision` | **PASS** | `640×480`, `10 fps`, `30 frames`, `3.0 s`, `mpeg4`; `decoded_ok=true`, `2.064 s` (`14.53 fps` CPU), `mean_detection_confidence=0.5893`, `T4 bus 60.07 km/h` (theoretical ~`61.2 km/h`). |
| Environment doctor | `powershell -ExecutionPolicy Bypass -File scripts\doctor.ps1 -Port 8010` | **PASS** | Verified core `3.14.3`, vision `3.12.10`, `yolo11n.pt` SHA-256 `MATCH`, `web/dist`, `sw-manifest`, `Pilot DB`, PID `17856` listening on `8010`. |
| Earlier headless Chrome 360×800 offline E2E | `e2e_chrome_check.mjs` (prior run on `127.0.0.1:8031`) | **PASS** | `STAGE_B_READY_OFFLINE=true`, `CACHE_STORAGE_CHECK=PASS`, `STAGE_B_OFFLINE_DEEP_LINK=PASS`, `STAGE_C_OFFLINE_IDB` (2 rows + 1 PNG Blob), `STAGE_C_RECONNECT_SYNC_DB=PASS` (1 audit, 1 finding, 1 media), `STAGE_A_CHROME_SPEED_BLANK=PASS`, `DEMO_ISOLATION=PASS`. *(Not re-run after latest Phase B–E edits.)* |

## Mathematical Fixture Verification (Preserved)
- `20 m / 1.2 s = 60.0 km/h`, `20 m / 1.8 s = 40.0 km/h`, `20 m / 2.4 s = 30.0 km/h` (verified in `test_all_stages.py` + `demo-checks`).
- ClearCorner: bus at 9 m → `14.0 m`, hedge alone → `25.0 m`, bus moved 22 m + hedge → `25.0 m`, bus moved 22 m no hedge → `34.222 m`, open → `40.0 m`.
- Budget optimizer: `₹50,000 → C+D`, `₹40,000 → C+E`, `₹14,999 → infeasible by ₹1`.

## Untested / Pending Real-World Checks
- Physical Android handset testing against the **newly restarted** port `8010` server (GPS drift recheck, Airplane-mode sync of pending operations, `mkcert` + Caddy HTTPS).
- Real cleared rural Tamil Nadu road video (mixed traffic, auto-rickshaws, tractors, night/rain).
- Native Tamil linguistic review and external government bus GPS API.
