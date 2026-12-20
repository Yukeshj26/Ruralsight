# Data Dictionary — RURAL-SIGHT 2.0

All timestamps are stored as UTC with explicit offsets (`+00:00`) and displayed in `Asia/Kolkata` (IST). Units: metres (`m`), seconds (`s`), speed (`km/h`), currency (whole integer `INR`). Missing values are never substituted with zero.

| Table | Purpose | Key columns & provenance |
|-------|---------|--------------------------|
| `projects` | Isolated DEMO/FIELD workspaces | `id`, `name`, `mode` (immutable via SQLite trigger), `revision`, `seed_version`, `created_at` |
| `evidence_records` | Provenance ledger | `origin` (`measured\|simulated\|assumed\|cited`), `method` (`manual\|video\|gps\|geometry\|budget\|comparison`), `source`, `reviewer_role`, `units`, `quality`, `sample_size`, `limitations`, `formula`, `formula_version`, `input_ids_json`, `derived_from_mixed_origins` |
| `revisions` | Entity snapshot history | `entity_type`, `entity_id`, `revision_num`, `actor_role`, `summary`, `snapshot_json` |
| `events` | Audit trail | `event_type`, `entity_type`, `entity_id`, `actor_role`, `message` |
| `jobs` | Bounded local background jobs | `job_type`, `status` (`queued\|running\|cancelled\|completed\|failed\|interrupted`), `progress_pct`, `attempts`, `cancel_requested` |
| `idempotency_keys` | Safe write replay / 409 conflict | `(scope, request_id)`, `payload_fingerprint`, `status_code`, `response_json` |
| `corridors`, `sites`, `corridor_features`, `import_previews` | Geography & worklist | `centre_m`, half-open `u` intervals, `verified_speed_limit_kmh` (requires source/direction/class/effective_at), `origin`, `crs`, `licence`, `accuracy_m` |
| `visibility_layouts`, `visibility_comparisons` | ClearCorner scenarios | `near_edge_m`, `right_lane_m`, `left_lane_m`, `window_m`, `setback_m`, `obstacles_json`, `is_baseline`, `delta_left_m`, `delta_right_m` |
| `audits`, `audit_packets`, `audit_media`, `findings`, `finding_history` | Inspections & review lifecycle | `survey_id`, `payload_hash`, `night_visibility` (`unknown` for day visits), `raw_filename` (private), `preview_filename` (EXIF-stripped blurred), `state`, `rejection_reason` |
| `video_jobs` | Phone timing & optional detector jobs | `source_mode`, `calibration_json`, `events_json`, `result_json`, `target_kmh` |
| `fleet_imports`, `fleet_pings`, `fleet_summary_imports` | Optional bus GPS | Ephemeral `trip_token` only (zero persistent bus/driver IDs), `speed_kmh`, `stop_distance_m`, `quality`, `exclusion_counts_json` |
| `planner_options`, `planner_plans` | Budget planning | `upfront_inr`, `annual_inr`, `price_confirmed`, `low_points`, `high_points`, `conflict_group`, `prerequisites_json`, `mandatory_sites_json` |
| `work_orders`, `follow_ups`, `evaluation_comparisons` | Follow-up outcomes | `estimated_cost_inr`, `actual_cost_inr`, `outcome_kind`, `measured_value`, `reopen_reason`, `result_json` |
