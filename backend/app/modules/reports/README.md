# Reports (`reports`) — Stage 8

> **Status: SCAFFOLD ONLY / NOT IMPLEMENTED.** Nothing in this folder is imported or routed.

## Goal
Produce offline reports for district review with personal data redacted.

## Expected inputs
Project data from implemented modules, report template choice.

## Outputs
Locally saved report files under runtime/exports.

## Dependencies
Optional: a PDF library (not installed).
Future dependencies stay optional and uninstalled until this stage is explicitly started.

## Acceptance example
Exporting a FIELD project report writes a file to runtime/exports with faces/number plates and names redacted and DEMO data clearly labelled.

## Files
- `__init__.py` — Package marker for the Reports module.
- `models.py` — ORM models for Reports (new Alembic migration required).
- `schemas.py` — Pydantic request/response schemas for Reports.
- `repository.py` — Persistence access for Reports records.
- `service.py` — Application service orchestrating Reports use cases.
- `router.py` — HTTP routes for Reports; register in app/api/router.py only when implemented.
- `calculations.py` — Pure calculation functions for Reports.
- `redaction.py` — Redaction of personal data (names, phone numbers, plates).
- `exporters.py` — Report exporters (PDF/CSV) writing to runtime/exports.
