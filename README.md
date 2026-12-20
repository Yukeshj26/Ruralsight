# RURAL-SIGHT 2.0

Offline road-safety planning for Indian district road engineers, field officers and panchayat reviewers.
**Theme 01:** Safer Speeds on Rural Roads and Highways (IIT Madras CoERS Road Safety Hackathon 2027).

> **DEMO data disclaimer:** On first launch, the app seeds one **Rural India Demo** (`DEMO`) project using fictional synthetic fixtures (`fixtures/case.json`, `fixtures/fleet.csv`). Never use synthetic figures for real road decisions. New **FIELD** projects start completely empty.

## Five product modules (one local app)

1. **Corridor & worklist (`/`)** — Local-vector Leaflet schematic corridor map (zero external tiles), direction-aware half-open approach/transition/core zones, CSV/GeoJSON preview/commit importer, and speed-independent worklist + needs-evidence list.
2. **Junction view — ClearCorner (`/junction-visibility`)** — Exact 2D planar sight-line solver, interactive SVG cones with hatching, presets (*School pickup*, *Market day*, *Bus moved 22 m*, *Open roadside*), single-object removal impact ranking, saved layouts/comparisons, printable snapshot and full text table.
3. **Inspections (`/infrastructure-audit`)** — Manual field audit form, daylight→night-unknown enforcement, finding lifecycle review (`reported → confirmed → proposed → approved → completed → checked` / `reopened` / `rejected`), Pillow MIME-verified EXIF-stripped redacted media previews, and a downloadable **self-contained standalone offline HTML field form** (`field-form/index.html`) for zero-server phone capture.
4. **Speed (`/speed`)** — Optional speed analysis kept strictly separate:
   - **Phone video:** Calibrated timing calculation with conservative uncertainty bounds (`timing calculation only`), calibration validator, and guarded local YOLO/ByteTrack adapter (`models/README.md`). No bundled weights; no plate OCR.
   - **Bus data:** Optional normalized CSV import, single `m/s → km/h` conversion, near-stop dwell heuristic (`assumed`), matched-trip medians, gap, raw & speed-weighted shares, midnight-crossing IST bands, and seeded trip-level bootstrap (withheld when `n < 20`).
5. **Budget (`/budget-planner`), Outcomes (`/follow-up`) & Reports (`/reports`)** — Hard-cap INR planner (exact exhaustive + bounded branch-and-bound), mandatory sites, infeasibility extra-budget reporting, draft work orders, separate ABCDE camera coverage scenario, separate before/after evaluation comparisons, single-snapshot district brief, print-to-PDF, redacted JSON, formula-safe CSV, and DEMO-only live `/demo-checks`.

## Quick start (Windows PowerShell)

```powershell
.\scripts\setup.ps1     # One-time venv, locked packages, web build, migrations
.\scripts\demo.ps1      # Serves production build at http://127.0.0.1:8000 (loopback only)
.\scripts\test.ps1      # Runs backend pytest, frontend Vitest, typecheck and build
.\scripts\package.ps1   # Builds clean reviewer ZIP in runtime\exports\
```

Manual equivalents (if scripts are restricted, use `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass` for the current window only):

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
npm.cmd --prefix web ci
npm.cmd --prefix web run build
cd backend; ..\.venv\Scripts\python.exe -m alembic upgrade head; ..\.venv\Scripts\python.exe -m app.main
```

Standalone acceptance helper:
```powershell
.\.venv\Scripts\python.exe scripts\save_demo_checks.py --output runtime\exports\demo-checks.json
```

## Documentation
- [Progress](docs/PROGRESS.md) · [Test results](docs/TEST_RESULTS.md) · [Limitations](docs/LIMITATIONS.md)
- [Pilot plan](docs/PILOT.md) · [Concept note](docs/IDEA.md) · [120 s Demo script](docs/DEMO_120S.md) · [Pitch outline](docs/PITCH_OUTLINE.md)
- [Data dictionary](docs/DATA_DICTIONARY.md) · [Privacy & redaction](docs/PRIVACY.md) · [Optional vision setup](models/README.md) · [Credits](CREDITS.md)
