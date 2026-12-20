# Budget planner (`planning`) — Stage 6

> **Status: SCAFFOLD ONLY / NOT IMPLEMENTED.** Nothing in this folder is imported or routed.

## Goal
Select a set of interventions that fits a budget and constraints, with transparent reasoning.

## Expected inputs
Candidate interventions with costs, findings from earlier modules, budget and policy constraints.

## Outputs
Ranked intervention plan with total cost and the constraints that bound it.

## Dependencies
Optional: an LP/MILP solver (not installed).
Future dependencies stay optional and uninstalled until this stage is explicitly started.

## Acceptance example
With a budget of 10 lakh and five candidates, the plan never exceeds the budget and explains excluded items.

## Files
- `__init__.py` — Package marker for the Budget planner module.
- `models.py` — ORM models for Budget planner (new Alembic migration required).
- `schemas.py` — Pydantic request/response schemas for Budget planner.
- `repository.py` — Persistence access for Budget planner records.
- `service.py` — Application service orchestrating Budget planner use cases.
- `router.py` — HTTP routes for Budget planner; register in app/api/router.py only when implemented.
- `calculations.py` — Pure calculation functions for Budget planner.
- `constraints.py` — Budget, geography and policy constraints.
- `optimizer.py` — Intervention selection under constraints.
