# API — `/api/v1` (foundation)

Base URL: `http://127.0.0.1:8000/api/v1`. JSON only. No authentication (localhost, single user).
OpenAPI schema: `GET /openapi.json` (framework documentation, outside `/api/v1`).

## Error format

Every error uses the same envelope. No stack traces or file paths are ever returned.

```json
{ "error": { "code": "validation_error", "message": "Request validation failed.",
             "details": [ { "field": "name", "message": "Name must be 1-100 characters after trimming." } ] } }
```

| Status | `code` | When |
|--------|--------|------|
| 404 | `not_found` | unknown project, unknown `/api/...` path |
| 405 | `method_not_allowed` | e.g. `DELETE /api/v1/projects` (has `Allow` header) |
| 422 | `validation_error` | invalid body, malformed JSON, unknown fields |
| 500 | `internal_error` | unexpected failure (details only in the server log) |

---

## GET /health

Runs a real query (`SELECT COUNT(*) FROM projects`).

`200 OK`
```json
{ "status": "ok", "database": "ok", "version": "2.0.0-foundation",
  "checked_at": "2026-12-19T11:30:00.123456+00:00", "message": null }
```

`503 Service Unavailable`
```json
{ "status": "unavailable", "database": "unavailable", "version": "2.0.0-foundation",
  "checked_at": "2026-12-19T11:30:00.123456+00:00", "message": "The local database is not available." }
```

## GET /capabilities

`200 OK`
```json
{
  "foundation": { "available": true, "status": "foundation", "version": "2.0.0-foundation" },
  "modules": [
    { "key": "geography",  "label": "Village map",          "stage": 1, "available": false, "reason": "Not implemented" },
    { "key": "visibility", "label": "Junction visibility",  "stage": 2, "available": false, "reason": "Not implemented" },
    { "key": "audits",     "label": "Infrastructure audit", "stage": 3, "available": false, "reason": "Not implemented" },
    { "key": "video",      "label": "Video speed",          "stage": 4, "available": false, "reason": "Not implemented" },
    { "key": "fleet",      "label": "Bus GPS",              "stage": 5, "available": false, "reason": "Not implemented" },
    { "key": "planning",   "label": "Budget planner",       "stage": 6, "available": false, "reason": "Not implemented" },
    { "key": "evaluation", "label": "Follow-up",            "stage": 7, "available": false, "reason": "Not implemented" },
    { "key": "reports",    "label": "Reports",              "stage": 8, "available": false, "reason": "Not implemented" }
  ]
}
```

## GET /projects

Ordered by `created_at` then `id` (stable). `200 OK`
```json
[ { "id": "3f1c2b0e9a8d4c7b8e6f5a4b3c2d1e0f", "name": "Rural India Demo", "mode": "DEMO",
    "created_at": "2026-12-19T11:30:00.123456+00:00" } ]
```

## POST /projects

Request (both fields required; unknown fields rejected):
```json
{ "name": "  Madurai East Block  ", "mode": "FIELD" }
```
- `name`: trimmed, then 1–100 characters, no control characters.
- `mode`: `"DEMO"` or `"FIELD"` (case-sensitive). Cannot be changed later.

`201 Created`
```json
{ "id": "9b7e5d3c1a2f4e6d8c0b9a7f5e3d1c2b", "name": "Madurai East Block", "mode": "FIELD",
  "created_at": "2026-12-19T11:35:12.004512+00:00" }
```

`422` example (`{"name": "", "mode": "TEST"}`):
```json
{ "error": { "code": "validation_error", "message": "Request validation failed.", "details": [
  { "field": "name", "message": "Name must be 1-100 characters after trimming." },
  { "field": "mode", "message": "Input should be 'DEMO' or 'FIELD'" } ] } }
```

## GET /projects/{id}

`200 OK` → a project object as above. `404`:
```json
{ "error": { "code": "not_found", "message": "Project not found." } }
```

Not available in this phase: editing, deleting, uploads, authentication, background jobs.
