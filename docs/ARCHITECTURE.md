# Architecture — RURAL-SIGHT 2.0 foundation

## Shape: modular monolith

```
 Browser (React SPA)  ──/api/v1──►  FastAPI (one process, 127.0.0.1:8000)  ──►  SQLite (runtime/db)
        ▲                                   │
        └──────── web/dist (built) ◄────────┘  served by the same process in production
```

One FastAPI backend serves one React frontend. In development Vite (`127.0.0.1:5173`) serves the
frontend and proxies `/api` to FastAPI. There are no other services, workers or network calls.

## Backend (`backend/app`)

| Layer | Location | Responsibility |
|-------|----------|----------------|
| Entry / composition | `main.py` | app factory, lifespan (migrate + seed demo), error normalisation, `/api` JSON fallback, production SPA serving |
| Settings | `config.py` | env + `.env` with safe defaults; all paths resolved from the project root; creates runtime folders |
| Storage | `db.py` | SQLite engine (`PRAGMA foreign_keys=ON`), sessions with rollback, `UTCDateTime` type, Alembic runner |
| HTTP | `api/router.py`, `api/health.py` | `/api/v1` aggregation; health and capabilities |
| Domain | `domain/` | framework-free types (`ProjectMode`, name rule), errors, units, provenance |
| Modules | `modules/projects/` | `models` (ORM) → `repository` (queries) → `service` (use cases, commits) → `schemas` (validation) → `router` (HTTP) |
| Migrations | `migrations/` | Alembic; `0001_projects` is the only revision |

Rules:
- Routers never touch the ORM directly; services own transactions; repositories hold no business rules.
- Errors are returned as `{"error": {"code", "message", "details?"}}` — never stack traces or paths.
- Unknown `/api/...` paths always return JSON 404 (or 405 for a wrong method), never the SPA page.
- Timestamps are stored as UTC, returned as ISO-8601 with `+00:00`, displayed in Asia/Kolkata (IST).
- A project's mode is immutable: no update endpoint, and a SQLite trigger rejects any `UPDATE` of `mode`.
- The demo seed only ever inserts one empty DEMO project; FIELD data is never seeded, replaced or deleted.
- If the database cannot be initialised at startup the server still starts so `/health` can report 503.

## Frontend (`web/src`)

| Area | Location | Responsibility |
|------|----------|----------------|
| Bootstrap | `main.tsx`, `app/App.tsx` | providers, router |
| Shell | `app/Shell.tsx` | loads health (polled every 30 s), capabilities and projects; active project in `localStorage`; stale-selection recovery; mobile menu |
| Routes | `app/router.tsx` | `/` Overview, `/projects` picker + create form, `*` not found. No routes for future modules |
| Navigation | `app/navigation.ts` | primary links and the eight planned modules |
| API | `api/client.ts`, `api/types.ts` | typed fetch wrapper; distinguishes *local server unreachable* from HTTP errors |
| Features | `features/overview`, `features/projects` | implemented screens |
| i18n | `i18n/` | English + Tamil catalogues; Tamil must define every key (type-checked) |
| Styles | `styles/` | tokens, global, layout; system fonts only |

"Unreachable" means the local server did not answer (fetch failure or a non-JSON 5xx from the dev
proxy). The app never checks or needs internet connectivity, so a laptop offline is not an error.

## Future modules

`backend/app/modules/<key>/` and `web/src/features/<key>/` exist as inert scaffolds (docstring /
comment + `export {}` only). They are not imported, routed or tested. A test
(`test_future_module_files_are_inert_scaffolds`) fails if code is added to them before a stage
is explicitly started. See [MODULES.md](MODULES.md).

## Runtime data

`runtime/{db,uploads,exports,logs}` is created at startup next to the project and git-ignored.
