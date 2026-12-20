# RURAL-SIGHT 2.0

A simple, mobile-first rural road safety assessment app for field officers, district engineers, and panchayat reviewers.

The interface starts clean in **FIELD** mode with no pre-filled demonstration data. Optional synthetic fixtures stay isolated under `fixtures/` for authorized testing and demo recording only (`scripts/demo.ps1`).

## Five Primary Sections

1. **Home (`/`)** — Action-first launch screen (*Start Inspection*, *Analyze Road Video*, *View Road Map*) and latest activity.
2. **Map (`/map`)** — Full-screen interactive OpenStreetMap map with GPS location capture, search, filters, add-site workflow, manual pin adjustment, and compact location detail sheet.
3. **Inspect (`/inspect`)** — Guided 5-step mobile inspection wizard (*Location → Photo → Issue → Observations → Review*), English/Tamil support, EXIF-stripped photo uploads, and automatic offline sync.
4. **Analysis (`/analysis`)** — Vehicles (local YOLO11n + ByteTrack + PyAV with two-line speed calibration), Visibility (ClearCorner 2D sight-line diagram), Journeys (consented summary-only recording & bus GPS CSV), Planning (budget optimizer), and Follow-up comparisons.
5. **Reports (`/reports`)** — Clean document-style summary, inspection history, saved plans, Print/PDF, JSON, and CSV export.

Project management, language (`English` / `தமிழ்`), offline storage/sync, account pairing, and system **Diagnostics** live under **Settings (`/settings`)**.

## Quick Start (Windows PowerShell)

```powershell
# Normal FIELD-first startup (default port 8010 if runtime\android-pilot exists)
.\scripts\start.ps1 -Port 8010

# Start/reuse server and configure Android USB adb reverse forwarding
.\scripts\start-mobile.ps1 -Port 8010

# Run health & dependency checks
.\scripts\doctor.ps1 -Port 8010

# Run tests, typecheck, and production build
.\scripts\test.ps1

# Optional: launch with synthetic DEMO fixtures enabled (for recording/testing only)
.\scripts\demo.ps1
```

## Documentation

- [Setup](docs/SETUP.md) · [AI Setup](docs/AI_SETUP.md) · [Mobile & Deployment](docs/MOBILE_DEPLOYMENT.md)
- [User Guide](docs/USER_GUIDE.md) · [Test Results](docs/TEST_RESULTS.md) · [Limitations](docs/LIMITATIONS.md)
- [Privacy](docs/PRIVACY.md) · [API](docs/API.md) · [Credits](CREDITS.md) · [Changelog](CHANGELOG.md)
