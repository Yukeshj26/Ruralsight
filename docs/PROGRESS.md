# Progress — RURAL-SIGHT 2.0

## Phase 1 — Core build (Stages 00–10)
| Stage | Title | Status |
|-------|-------|--------|
| 00–04, 06–10 | Core platform, ClearCorner, Audits, Bus GPS CSV, Budget, Outcomes, Reports, Packaging | **DONE** |
| 05 | Video timing arithmetic & guarded detector adapter | **PARTIAL** (timing + calibration DONE; pixel YOLO inference deferred below) |

## Phase 2 — Real-world FIELD mode upgrade (Execution Order §10)
| Item | Requirement | Status |
|------|-------------|--------|
| **A** | Repository audit (`docs/LIVE_MODE_AUDIT.md`) | **DONE** |
| **B** | Isolated empty `FIELD` project creation & immutable mode | **DONE** (DEMO defaults gated out of `FIELD` in Overview, ClearCorner, Budget, Speed) |
| **C** | Real GPS & Leaflet map (`EPSG:4326`, OSM attribution + offline fallback, Browser Geolocation, accuracy, click-to-pick, permission errors) | **DONE** |
| **D** | Mobile-first inspection form (camera capture `capture="environment"`, image upload, GPS tag, auto-timestamp, EN/TA full checklist, human verification, DB storage + migration `0010_field_gps`) | **DONE** |
| **E** | Offline-first PWA & sync (`manifest.webmanifest`, app-shell `sw.js`, IndexedDB queue, auto-retry on `online`, `X-Request-Id` deduplication, header sync pill, JSON queue export/import fallback) | **DONE** |
| **F** | Database-driven dashboard (`GET /api/v1/projects/{id}/dashboard` + SSE `GET /api/v1/projects/{id}/stream`) | **DONE** |

## Deferred / STOP boundary (per Execution Order §10)
Items **A–F** are complete and verified. Advanced work below is **intentionally NOT implemented yet**:
1. **Advanced AI vehicle detection & calibrated pixel video processing** (OpenCV + YOLO + ByteTrack + live two-line calibration on uploaded videos). Currently guarded cleanly; zero fabricated detections or speeds. Requires authorized local weights in `models/` and the separate `.venv-vision` environment (`backend/requirements-vision.txt`).
2. **Government bus GPS API integration** (external dependency — current build supports manual normalized CSV, archived GTFS-RT converter script, and summary-only imports).
3. **Multi-user network deployment hardening** (authentication, project-level authorization, HTTPS/TLS reverse proxy for production smartphone field access beyond a trusted hotspot/loopback test).

## Latest verification (2026-12-20)
- Backend `pytest`: **55 / 55 passed** (66.62 s; includes `test_live_mode.py`)
- Frontend `vitest`: **21 / 21 passed** (12.05 s; includes `LiveMode.test.tsx`)
- Frontend `tsc --noEmit` & `vite build`: **PASS** (0 errors, 1.51 s; `manifest.webmanifest` & `sw.js` bundled in `web/dist`)
- Live smoke check: **verified below**
- Not tested in this session: real mobile hardware camera/GPS prompt, physical LAN hotspot smartphone access, real pixel YOLO inference, native Tamil review.
