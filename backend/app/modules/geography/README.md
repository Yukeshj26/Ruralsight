# Village map (`geography`) — Stage 1

> **Status: SCAFFOLD ONLY / NOT IMPLEMENTED.** Nothing in this folder is imported or routed.

## Goal
Import village road networks, junctions and sensitive zones (schools, markets, health centres) from offline files and show them on a local map.

## Expected inputs
GeoJSON / KML / Shapefile exports from district GIS, OpenStreetMap extracts prepared offline, manually digitised points.

## Outputs
Road segments, junction nodes and zones stored per project with provenance; map layers for the web UI.

## Dependencies
Optional: shapely, pyproj (not installed). Local map tiles only.
Future dependencies stay optional and uninstalled until this stage is explicitly started.

## Acceptance example
Importing a GeoJSON file with 3 LineString roads into a FIELD project creates 3 road segments, rejects features without geometry, and shows them on the Village map.

## Files
- `__init__.py` — Package marker for the Village map module.
- `models.py` — ORM models for Village map (new Alembic migration required).
- `schemas.py` — Pydantic request/response schemas for Village map.
- `repository.py` — Persistence access for Village map records.
- `service.py` — Application service orchestrating Village map use cases.
- `router.py` — HTTP routes for Village map; register in app/api/router.py only when implemented.
- `calculations.py` — Pure calculation functions for Village map.
- `importers.py` — Offline GIS file importers (GeoJSON/KML/Shapefile) with validation and provenance.
- `zones.py` — Sensitive-zone definitions (school, market, hospital) and buffer rules.
