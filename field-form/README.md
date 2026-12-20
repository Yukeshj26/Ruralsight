# Offline field form — Stage 3 (Infrastructure audit)

> **Status: SCAFFOLD ONLY / NOT IMPLEMENTED.**

## Goal
A standalone HTML form field officers can open on a phone or laptop without a network to capture audit checklists, then export them for import into the `audits` module.

## Expected inputs
Checklist answers, notes, optional photos chosen from the device.

## Outputs
An export file (planned: JSON) imported by the audits module.

## Dependencies
None — plain HTML/CSS/JS, no remote requests.

## Acceptance example
With airplane mode on, an officer completes a 10-question checklist, reloads the page without losing the draft, and exports a file that the audits module imports for a FIELD project.
