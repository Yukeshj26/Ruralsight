# Test Results — RURAL-SIGHT 2.0

**Date:** 2026-12-19  
**Host OS / Shell:** Windows, Windows PowerShell 5.1  
**Python:** 3.14.3 (`.venv\`; `scripts/_common.ps1` prefers 3.12, accepts 3.12–3.14)  
**Node.js / npm:** v25.1.0 / 11.6.2 (engine warning logged for jsdom/vitest expecting Node 22/24/26; all tests and build succeeded)  
**Network mode during verification:** Local loopback / offline after one-time `pip` and `npm` install

## Executed checks

| Suite | Command | Result |
|-------|---------|--------|
| Backend tests (stages 01–09, migrations 0001–0009, ray check, BnB vs exhaustive, idempotency/409, job recovery, offline packet, Pillow MIME sniff/redaction, CSV formula neutralization, live `demo-checks` + disabled + FIELD 403) | `e:\rural-sight\.venv\Scripts\python.exe -m pytest -q` (in `backend\`) | **PASS — 53 passed, 0 failed** (194.87 s) |
| Frontend typecheck + production bundle | `npm.cmd run build` (`tsc --noEmit && vite build` in `web\`) | **PASS — 0 TypeScript errors**, built in 2.57 s (`dist/assets/index-x4ZMAe0T.js`, 546.29 kB) |
| Frontend unit/integration tests | `npm.cmd test` (`vitest run` in `web\`) | **PASS — 19 passed, 0 failed** (3 files, 7.00 s, 0 warnings) |
| Full pipeline check script | `powershell -ExecutionPolicy Bypass -File scripts\test.ps1` | **PASS** — pytest 53/53, vitest 19/19, tsc, vite build |
| Standalone `demo-checks` export script | `scripts\save_demo_checks.py --output runtime\exports\demo-checks.json` | **PASS** — saved exact live oracle JSON |
| Fleet subsample diagnostic script | `scripts\fleet_subsample_demo.py` | **PASS** — printed 1 Hz vs 10 s / 30 s phase comparison |
| Live production server loopback smoke check | `uvicorn app.main:create_app --factory --host 127.0.0.1 --port 8019` | **PASS** — `HEALTH=ok DB=ok INDEX_HTTP=200 FIELDFORM_HTTP=200 PLAN50=C,D PLAN40=C,E PICKUP_R=14.0 MOVED_NO_HEDGE=34.22222222222222 FLEET_TRIPS=3 GAP=15.0 ADJ_PP=-10.000000000000004 ROBUST=CDE REQ=ABC` |
| Clean reviewer ZIP packaging & leak audit | `powershell -ExecutionPolicy Bypass -File scripts\package.ps1` + ZIP inspection | **PASS** — 297,752 bytes, 282 entries, **0 forbidden leaks** (`.venv`, `node_modules`, `runtime`, `__pycache__`, `.env`, `.db`), required files verified |

## Exact live `demo-checks` output verified (`runtime/exports/demo-checks.json`)
- `market_left_m`: `22.0`
- `pickup_right_m`: `14.0`
- `moved_right_m`: `25.0`
- `moved_without_hedge_right_m`: `34.22222222222222`
- `timing_kmh`: `[60.0, 40.0, 30.0]`, `timing_rejected`: `2`
- `fleet_trips`: `3`, `gap_kmh`: `15.0`, `raw_share`: `0.6666666666666666`, `weighted_share`: `0.7777777777777778`, `insufficient`: `true`
- `plan_50000`: `["C", "D"]`, `plan_40000`: `["C", "E"]`, `minimum_extra_inr`: `1`
- `adjusted_pp`: `-10.000000000000004`
- `robust_sites`: `"CDE"`, `required_sites`: `"ABC"`

## Failures encountered & resolved during build
1. `FastAPIError` on `audits/router.py` `commit_packet` union return type (`JSONResponse | dict`) — fixed with `response_model=None`.
2. Initial test assertion expected `centre_m = 400` approach `[-500, 0)` to have `start_m == 0.0`; fixed test to assert full clip (`empty=True`) for `400` and partial clip (`[0.0, 200.0)`) for `600`.
3. `router.tsx` / `ProjectsPage.tsx` export mismatch with existing foundation `App.tsx` and `ProjectPicker.tsx` — restored `routes` + `createAppRouter` exports and reused `ProjectPicker` + `CreateProjectForm`.
4. `package.ps1` `Compress-Archive` hit a headless `Write-Progress` console buffer error — fixed with `$ProgressPreference = 'SilentlyContinue'`.
5. `Projects.test.tsx` / `Shell.test.tsx` updated from foundation-only expectations (8 disabled items) to full active workspace expectations; single transient timeout disappeared when run without parallel disk I/O.

## Not executed / untested (explicit)
- **Real pixel-level vehicle detector inference (YOLO + ByteTrack):** **NOT RUN** (no local weights bundled in `models/`; core app disables AI cleanly and reports `weights_missing_manual_timing_available`).
- **Field trials & independent reference speed clips (rain/night/glare/mixed traffic):** **NOT RUN** (all demo inputs are synthetic).
- **Playwright interactive browser run across 360 px / 1366 px:** **NOT RUN** in this session (Playwright not installed in core venv; responsive CSS, keyboard controls and Vitest jsdom coverage verified).
- **Native Tamil linguistic review:** **PENDING** before field deployment.
- **Note on PowerShell script execution policy:** Windows default policy blocks unsigned `.ps1` files unless invoked with `powershell -ExecutionPolicy Bypass -File ...` or `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass` for the current window.
