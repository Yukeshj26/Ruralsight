# Bus GPS (`fleet`) — Stage 5

> **Status: SCAFFOLD ONLY / NOT IMPLEMENTED.** Nothing in this folder is imported or routed.

## Goal
Ingest bus GPS logs, match them to the local road network and derive speed and harsh-braking indicators per segment.

## Expected inputs
CSV/GPX GPS logs from bus operators (timestamp, lat, lon, speed).

## Outputs
Map-matched traces and per-segment metrics (speed percentiles, harsh events).

## Dependencies
Optional: shapely (not installed).
Future dependencies stay optional and uninstalled until this stage is explicitly started.

## Acceptance example
A CSV with 1,000 points is ingested, matched to known segments and produces an 85th percentile speed per segment.

## Files
- `__init__.py` — Package marker for the Bus GPS module.
- `models.py` — ORM models for Bus GPS (new Alembic migration required).
- `schemas.py` — Pydantic request/response schemas for Bus GPS.
- `repository.py` — Persistence access for Bus GPS records.
- `service.py` — Application service orchestrating Bus GPS use cases.
- `router.py` — HTTP routes for Bus GPS; register in app/api/router.py only when implemented.
- `calculations.py` — Pure calculation functions for Bus GPS.
- `ingest.py` — GPS log parsers (CSV/GPX) with timezone and duplicate handling.
- `map_matching.py` — Snap GPS points to road segments.
- `metrics.py` — Per-segment speed percentiles and harsh braking counts.
