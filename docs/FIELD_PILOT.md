# Field Pilot Runbook — Windows Laptop + Android Phone

> **Important:** Do **not** commit `.env`, pairing codes, private media, real journey traces, certificates, or `runtime/db/rural_sight.db`.

## 1. Backup & restore BEFORE applying migrations (including `0012_repair_provenance`)
```powershell
# Stop the server first (Ctrl+C), then back up runtime\
Copy-Item -Recurse E:\rural-sight\runtime E:\rural-sight-backup-2026-12-20
# Roll back / restore: stop server, replace runtime\ from backup
```
Migration `0012_repair_provenance` is additive only. Pre-existing `video_file` rows that had results without provenance are automatically labelled `unverified_legacy`.

## 2. Laptop loopback startup (trusted single-user console, zero auth friction)
```powershell
cd e:\rural-sight
powershell -ExecutionPolicy Bypass -File .\scripts\demo.ps1
```
Open **http://127.0.0.1:8000**. Keep `DEMO` (`Rural India Demo`) strictly for walkthroughs; create a new **`FIELD`** project for real village observations. Verify the **`Ready offline`** badge appears in the header before disconnecting (confirms Service Worker shell cache, IndexedDB, and active project snapshot).

## 3. Authenticated phone access (USB loopback OR private HTTPS proxy)
Modern Android browsers require `window.isSecureContext === true` (HTTPS or `127.0.0.1`) for GPS `getCurrentPosition`, `watchPosition`, camera capture, and Service Worker offline caching. **Do not bypass certificate warnings.**

### Option A — USB test (loopback only, no certs needed)
```powershell
adb reverse tcp:8000 tcp:8000
# Open http://127.0.0.1:8000 on Android Chrome
```

### Option B — Private Wi-Fi / hotspot with trusted local CA (`mkcert` + Caddy)
Requests arriving with `X-Forwarded-For`, `Forwarded`, `X-Real-IP`, or `X-Forwarded-Proto` are **always treated as remote operators** (never loopback):
```powershell
# 1. Install mkcert locally and trust the root CA on laptop + Android phone
mkcert -install
mkcert 127.0.0.1 <LAPTOP-LAN-IP>

# 2. Start RURAL-SIGHT bound to loopback with auth enforced
$env:RURAL_SIGHT_REQUIRE_AUTH = "1"
$env:RURAL_SIGHT_PORT = "8000"
cd e:\rural-sight\backend
..\.venv\Scripts\python.exe -m app.main

# 3. Point Caddy HTTPS reverse proxy at 127.0.0.1:8000 using the mkcert cert/key.
# 4. On the laptop console (direct loopback, no proxy headers), issue a single-use code:
Invoke-RestMethod -Method Post http://127.0.0.1:8000/api/v1/auth/pairing-codes -ContentType 'application/json' -Body '{"project_id":"<FIELD_PROJECT_ID>","role":"field_officer","ttl_minutes":10}'
# 5. Enter the pairing code in the phone's inline pairing prompt.
#    - field_officer can submit sites, inspections, photos and journeys (cannot confirm findings).
#    - reviewer / district_engineer can confirm, approve, reject or reopen findings.
#    - Pending offline items are preserved on device if a session expires (401).
```

## 4. Optional CPU vision environment (Stage F)
No weights are bundled or auto-downloaded. After reviewing licences (`AGPL-3.0` for Ultralytics YOLO, `MIT` for ByteTrack, `LGPL/BSD` for PyAV):
```powershell
python -m venv e:\rural-sight\.venv-vision
e:\rural-sight\.venv-vision\Scripts\python.exe -m pip install -r e:\rural-sight\backend\requirements-vision.txt
# Place verified weights in models\, fill model_name + sha256 in models\manifest.json, then set:
$env:RURAL_SIGHT_VISION_PYTHON = "E:\rural-sight\.venv-vision\Scripts\python.exe"
```
Until verified weights + `.venv-vision` (including PyAV) are installed, **Analyze video** remains disabled and uploaded clips record `video_validated=False` / `inference_completed=False`.

## 5. Deletion controls
- Delete raw audit photos: **Inspections → Delete** (removes raw & redacted JPEGs from `runtime/uploads/media/`).
- Delete uploaded videos: **Speed → Delete** on the job card (removes clip from `runtime/uploads/video/`).
- Delete consented journeys: **Speed → Bus data → Journey recorder → Delete**.
- Purge raw bus GPS pings/tokens: **Speed → Bus data → Purge raw traces**.
- Clear local browser offline data: browser site storage reset or `clearAllLocalOfflineData()`.

## 6. Two-minute live demo (working features only)
1. **Start (10 s):** Run `powershell -ExecutionPolicy Bypass -File .\scripts\demo.ps1`, open `http://127.0.0.1:8000` (shows live dashboard, separate KPI counts, `Ready offline` badge).
2. **DEMO vs FIELD isolation (25 s):** Show `Rural India Demo` banner and ClearCorner presets, then switch to a new empty `FIELD` project — confirm `/speed` has blank inputs (no `E1/E2`), `/junction-visibility` has no presets or hardcoded road widths, and dashboard separates `Findings awaiting review`, `Timed passages`, `Tracked AI passages`, `Bus GPS pings`, and `Consented journeys`.
3. **Offline site + inspection + photo (40 s):** Create a FIELD corridor/site, disconnect network, submit a blocked-view inspection + PNG photo at `360 px`, reload `/infrastructure-audit` offline (shell + queue persist), reconnect and sync once — verify 1 audit, 1 finding, 1 redacted image preview, 0 duplicates.
4. **EN/TA + privacy & honesty (25 s):** Toggle `தமிழ்` / `English`, open **Speed → Bus data** to show summary-only journey consent default, show detector status honestly reporting weights/PyAV unavailable.
5. **Close (20 s):** Note that physical Android field validation and real YOLO+ByteTrack inference on cleared footage remain pending local weights, `.venv-vision`, and handset access.

## 7. Manual Android field-test checklist (NOT yet run on physical hardware)
- [ ] Confirm `window.isSecureContext === true` on phone via USB `adb reverse` or `mkcert` + Caddy.
- [ ] Wait for `Ready offline` badge on a prepared `FIELD` project, test `தமிழ்` / `English` at `360 px`.
- [ ] Test **Use my location** (`±m` accuracy) vs adjusted pin (`manual_adjusted_pin`, accuracy cleared).
- [ ] Turn **Airplane mode ON**, reopen `/infrastructure-audit` offline, save site + blocked-view inspection + real camera photo.
- [ ] Turn **Airplane mode OFF**, reconnect and retry sync twice — confirm exactly 1 site, 1 audit, 1 finding, 1 linked image on laptop and DEMO unchanged.
- [ ] Verify paired `field_officer` gets `403` attempting to confirm a finding, and `reviewer` can confirm.
- [ ] Verify consented phone journey restores in `review` state after screen lock/reload, sends summary-only without coordinates by default, and deletes local samples on Discard.
