# Setup — RURAL-SIGHT 2.0

## Prerequisites
- Windows 10/11 (PowerShell 5.1 or 7+)
- Python 3.12–3.14 (core venv `.venv`; optional AI vision venv `.venv-vision` uses Python 3.12)
- Node.js 22 LTS or newer

## One-time Setup
```powershell
.\scripts\setup.ps1         # Creates .venv, installs backend packages, builds web/dist, runs migrations
.\scripts\setup-vision.ps1  # Optional: sets up isolated .venv-vision CPU AI environment
```

## Running the App
```powershell
.\scripts\start.ps1 -Port 8010
```
- Normal startup uses `RURAL_SIGHT_ENABLE_DEMO_SEED=0` (default): new databases start completely empty with zero synthetic records.
- To preserve existing pilot data, point `RURAL_SIGHT_RUNTIME_DIR` to `runtime\android-pilot` (automatically detected by `scripts\start.ps1`).
- `scripts\start.ps1` checks if port `8010` already serves a healthy RURAL-SIGHT instance and reuses it instead of raising `WinError 10048`.

## Backup & Restore
```powershell
.\scripts\backup.ps1
.\scripts\restore.ps1 -BackupDir <path>
```

## Demo Fixtures (Testing / Recording Only)
Synthetic fixtures remain preserved under `fixtures/` and are only seeded when explicitly enabled via `RURAL_SIGHT_ENABLE_DEMO_SEED=1` (used by `.\scripts\demo.ps1` and automated backend fixture tests).
