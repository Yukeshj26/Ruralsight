// Shared API response types matching the FastAPI OpenAPI contract.

export type ProjectMode = 'DEMO' | 'FIELD';

export interface Project {
  id: string;
  name: string;
  mode: ProjectMode;
  revision?: number;
  seed_version?: string | null;
  created_at: string;
}

export interface ProjectCreate {
  name: string;
  mode: ProjectMode;
}

export interface ResultEnvelope<T> {
  data: T;
  units: Record<string, string>;
  sample_count: number | null;
  source_status: string;
  evidence_ids: string[];
  warnings: string[];
  revision: number;
}

export interface HealthResponse {
  status: 'ok' | 'unavailable';
  database: 'ok' | 'unavailable';
  version: string;
  app_revision?: string;
  seed_version?: string;
  checked_at: string;
  interrupted_jobs_recovered?: number;
  offline_only?: boolean;
  message?: string | null;
}

export interface ModuleCapability {
  key: string;
  label: string;
  stage: number;
  available: boolean;
  reason: string | null;
}

export interface LocalResources {
  opencv_installed: boolean;
  pillow_installed: boolean;
  detector_weights_present: boolean;
  detector_status: string;
  field_form_available: boolean;
  fixtures_present: boolean;
  demo_checks_enabled: boolean;
  extra_notes: string[];
}

export interface CapabilitiesResponse {
  foundation: { available: boolean; status: string; version: string; seed_version?: string };
  modules: ModuleCapability[];
  resources?: LocalResources;
}

export interface FieldError {
  field: string;
  message: string;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: FieldError[];
  };
}

export interface Site {
  id: string;
  project_id: string;
  corridor_id: string;
  code: string;
  name: string;
  centre_m: number;
  feature_type: string;
  users: string[];
  lat: number | null;
  lon: number | null;
  crs: string;
  origin: string;
  source: string;
  notes: string;
  revision: number;
}

export interface Corridor {
  id: string;
  code: string;
  name: string;
  length_m: number;
  time_zone: string;
  direction_increasing: string;
  target_kmh: number | null;
  verified_speed_limit_kmh: number | null;
  limit_source: string | null;
  approach_start_u_m: number;
  approach_end_u_m: number;
  transition_start_u_m: number;
  transition_end_u_m: number;
  core_start_u_m: number;
  core_end_u_m: number;
  origin: string;
  revision: number;
}

export interface EvidenceRecord {
  id: string;
  project_id: string;
  site_id: string | null;
  module: string;
  origin: string;
  method: string;
  source: string;
  reviewer_role: string;
  recorded_at: string;
  recorded_at_ist: string;
  units: string;
  quality: string;
  sample_size: number | null;
  limitations: string;
  formula: string | null;
  formula_version: string | null;
  input_ids: string[];
  derived_from_mixed_origins: boolean;
}
