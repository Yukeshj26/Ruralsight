# Budget planner (`planning`) — Stage 6

> **Status: SCAFFOLD ONLY / NOT IMPLEMENTED.** Not imported by the app; navigation shows this module as Planned.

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
- `Page.tsx`, `api.ts`, `types.ts`, `index.ts` — placeholders with `export {}` only
- `components/`, `hooks/` — reserved
