# Junction visibility (`visibility`) — Stage 2

> **Status: SCAFFOLD ONLY / NOT IMPLEMENTED.** Nothing in this folder is imported or routed.

## Goal
Estimate sight distance and visibility triangles at junctions and compare against IRC guidance for the design speed.

## Expected inputs
Junction geometry from the geography module, approach speeds, obstruction measurements entered in the field.

## Outputs
Per-approach available vs required sight distance, deficiency flags with uncertainty notes.

## Dependencies
Optional: shapely, pyproj (not installed).
Future dependencies stay optional and uninstalled until this stage is explicitly started.

## Acceptance example
For an approach with design speed 50 km/h and measured clear sight 40 m, the module reports a deficiency against the configured stopping sight distance table.

## Files
- `__init__.py` — Package marker for the Junction visibility module.
- `models.py` — ORM models for Junction visibility (new Alembic migration required).
- `schemas.py` — Pydantic request/response schemas for Junction visibility.
- `repository.py` — Persistence access for Junction visibility records.
- `service.py` — Application service orchestrating Junction visibility use cases.
- `router.py` — HTTP routes for Junction visibility; register in app/api/router.py only when implemented.
- `calculations.py` — Pure calculation functions for Junction visibility.
- `projection.py` — Coordinate projection helpers (WGS84 to local metric CRS) for distance calculations.
- `scenarios.py` — What-if scenarios: vegetation clearance, speed reduction, mirror placement.
