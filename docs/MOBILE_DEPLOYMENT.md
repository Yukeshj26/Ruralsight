# Mobile & Deployment Guide — RURAL-SIGHT 2.0

## Mode A — Android USB (Loopback Pilot)
```powershell
.\scripts\start-mobile.ps1 -Port 8010
```
- Automatically locates `adb.exe` via `PATH`, `ANDROID_SDK_ROOT`, `ANDROID_HOME`, or `%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe`.
- Detects authorized, unauthorized, and offline devices safely under PowerShell strict mode.
- Configures `adb reverse tcp:8010 tcp:8010` and reuses the healthy server on port `8010`.
- Open `http://127.0.0.1:8010` in Android Chrome.

## Mode B — Offline Field Collection (PWA + IndexedDB)
1. While connected online, open your project once so the Service Worker caches the app shell (`sw-manifest.json`) and IndexedDB saves the project snapshot.
2. When disconnected, locations, inspections, findings, and photos save atomically in IndexedDB.
3. On reconnection, app focus, visibility return, backend recovery, or pressing **Sync now**, pending records upload in parent order (`site → audit → media`) using idempotent `X-Request-Id` headers.

## Mode C — Authenticated Network Pilot (No USB)
Use `deploy/Caddyfile.example` and `scripts/start-network-https.ps1` with `mkcert` + Caddy HTTPS:
1. Trust your local `mkcert` CA on laptop and phone.
2. Start RURAL-SIGHT on loopback with `RURAL_SIGHT_REQUIRE_AUTH=1`.
3. Issue a single-use pairing code from the direct laptop console (`POST http://127.0.0.1:8010/api/v1/auth/pairing-codes`).
4. Enter the pairing code on the phone.
5. Remote requests through a reverse proxy are never treated as loopback; all mutations require session cookie + CSRF header.
