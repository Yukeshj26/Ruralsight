# Follow-up (`evaluation`) — Stage 7

> **Status: SCAFFOLD ONLY / NOT IMPLEMENTED.** Nothing in this folder is imported or routed.

## Goal
Compare before/after indicators for implemented interventions and report uncertainty honestly.

## Expected inputs
Baseline and follow-up measurements (speeds, visibility, audit findings).

## Outputs
Comparisons with uncertainty ranges and data-quality notes.

## Dependencies
None beyond the foundation.
Future dependencies stay optional and uninstalled until this stage is explicitly started.

## Acceptance example
Before/after speed samples produce a difference with a confidence interval and a warning when samples are too small.

## Files
- `__init__.py` — Package marker for the Follow-up module.
- `models.py` — ORM models for Follow-up (new Alembic migration required).
- `schemas.py` — Pydantic request/response schemas for Follow-up.
- `repository.py` — Persistence access for Follow-up records.
- `service.py` — Application service orchestrating Follow-up use cases.
- `router.py` — HTTP routes for Follow-up; register in app/api/router.py only when implemented.
- `calculations.py` — Pure calculation functions for Follow-up.
- `comparisons.py` — Before/after comparisons per site.
- `uncertainty.py` — Confidence intervals and minimum-sample warnings.
