# Test Results — RURAL-SIGHT 2.0 (Post-Simplification)

Date: 2026-12-20

## Bundle Size Comparison (`vite build`)
| Asset | Before | After | Change |
|---|---:|---:|---:|
| Initial JS (`index-*.js`) | 665.23 kB | 357.53 kB (gzip: 112.55 kB) | **−46.3%** |
| Initial CSS (`index-*.css`) | 31.54 kB | 19.40 kB (gzip: 4.37 kB) | **−38.5%** |
| Lazy `MapPage` (Leaflet) | bundled inline | 166.48 kB JS + 15.09 kB CSS | loaded on `/map` only |
| Lazy `SpeedPage` | bundled inline | 33.51 kB | loaded on demand |
| Lazy `Inspect` (`audits/Page.tsx`) | bundled inline | 24.09 kB | loaded on demand |
| Lazy `SettingsPage` / `DiagnosticsPage` | bundled inline | 7.59 kB / 7.22 kB | loaded on demand |

## Automated Suites
| Suite | Before | After | Duration |
|---|---:|---:|---:|
| Backend `pytest` | 68 passed, 2 failed* | **70 / 70 passed** | 76.27 s |
| Frontend `vitest` | 32 passed (pre-cleanup UI) | **25 / 25 passed** (7 files) | 8.78 s |
| TypeScript `tsc --noEmit` | PASS | **PASS** (0 errors) | — |
| Production `vite build` | PASS | **PASS** | 506 ms |

\*The 2 pre-existing backend failures occurred when `.venv-vision` (real PyAV) was installed and tests uploaded 16-byte header-only fake MP4 bytes expecting a no-decoder fallback (`201`). Fixed both tests to explicitly set `vision_python=None` when testing the no-decoder/no-weights fallback path, preserving strict real-decoder rejection.

## Live Server Checks (`http://127.0.0.1:8010`, PID `11700`)
- Verified `GET /api/v1/health` → `ok`, database `ok`.
- Verified `GET /api/v1/capabilities` → `detector_ready: true`, `opencv_installed: true`, `yolo_available: true`.
- Verified all SPA routes return HTTP `200`: `/`, `/map`, `/inspect`, `/analysis`, `/reports`, `/settings`, `/diagnostics`, `/speed`, `/junction-visibility`, `/budget-planner`, `/follow-up`.
- Verified `scripts\start-mobile.ps1 -Port 8010` reuses healthy server PID `11700` without `WinError 10048`.
- Existing pilot DB rows in `runtime\android-pilot` preserved untouched (backup saved before restart).

## Limitations
- Automated Vitest runs simulate DOM behavior (`jsdom`) and do not replace physical Android Chrome touch/camera/GPS testing.
- Visual screenshot verification in a real browser was not executed in this cleanup pass.
