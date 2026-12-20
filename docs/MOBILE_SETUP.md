# Mobile PWA & Deployment Modes — RURAL-SIGHT 2.0

## Mode A — Local Development + Android USB (Recommended Pilot Bench)
```powershell
.\scripts\start-mobile.ps1 -Port 8010
```
- Runs `adb reverse tcp:8010 tcp:8010` when an authorized Android handset is connected.
- Open **http://127.0.0.1:8010** in Android Chrome (`window.isSecureContext === true`).
- `scripts\start.ps1` reuses an already healthy server on port 8010 (avoids WinError 10048) and never terminates unrelated apps.

## Mode B — Offline Field Collection (PWA + IndexedDB)
1. While connected, open the prepared **FIELD** project and wait for the **`Ready offline`** badge in the header.
2. Disconnect network (Airplane mode). Reopen `/infrastructure-audit` directly — the build-stamped Service Worker (`sw.js` + `sw-manifest.json`) serves the cached shell and IndexedDB restores the project snapshot.
3. Sites, audits, findings, and photo Blobs save atomically into IndexedDB (`rural_sight_offline_v1`).
4. On reconnect, tab focus, visibility return, backend recovery, or **Sync now**, `Shell.tsx` flushes via `queueScopeRef` in strict parent order (`site → audit → media`) using idempotent `X-Request-Id` headers.

## Mode C — Authenticated Non-USB Network Pilot (`mkcert` + Caddy HTTPS)
1. Generate a trusted local CA cert with `mkcert 127.0.0.1 <LAPTOP-LAN-IP>` and trust the CA on laptop + Android.
2. Start RURAL-SIGHT bound to loopback with auth enabled:
   ```powershell
   $env:RURAL_SIGHT_REQUIRE_AUTH = "1"
   $env:RURAL_SIGHT_PORT = "8010"
   .\scripts\start.ps1
   ```
3. Point Caddy HTTPS reverse proxy at `127.0.0.1:8010`. Requests carrying `X-Forwarded-For` / `X-Forwarded-Proto` are **always treated as remote operators** (never loopback).
4. Issue a single-use pairing code from the direct laptop console (`POST http://127.0.0.1:8010/api/v1/auth/pairing-codes`).
5. Enter the code in the phone's inline pairing panel (`field_officer` submits reports; `reviewer` confirms findings).
