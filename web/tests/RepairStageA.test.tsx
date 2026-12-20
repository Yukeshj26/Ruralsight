import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { ACTIVE_PROJECT_STORAGE_KEY } from '../src/app/navigation';
import { DEMO_PROJECT, json, mockApi, renderApp } from './helpers';

const FIELD_A = {
  id: 'proj_field_a',
  name: 'Field Village A',
  mode: 'FIELD' as const,
  created_at: '2026-12-20T00:00:00Z',
};

const FIELD_B = {
  id: 'proj_field_b',
  name: 'Field Village B',
  mode: 'FIELD' as const,
  created_at: '2026-12-20T00:00:00Z',
};

const FIELD_SITE_A = {
  id: 'site_fa1',
  project_id: 'proj_field_a',
  corridor_id: 'cor_fa1',
  code: 'S01',
  name: 'School Turn A',
  centre_m: 400,
  feature_type: 'school',
  users: ['pedestrians'],
  lat: null,
  lon: null,
  crs: 'LOCAL_CHAINAGE_M',
  accuracy_m: null,
  origin: 'measured',
  revision: 1,
};

const FIELD_SITE_B = {
  ...FIELD_SITE_A,
  id: 'site_fb1',
  project_id: 'proj_field_b',
  corridor_id: 'cor_fb1',
  code: 'B01',
  name: 'Market Turn B',
};

beforeEach(() => {
  window.localStorage.clear();
});

describe('Stage A regressions: zero DEMO leakage in production UI', () => {
  it('direct /speed load with delayed project load never shows E1/E2 or assumed defaults', async () => {
    window.localStorage.setItem(ACTIVE_PROJECT_STORAGE_KEY, FIELD_A.id);
    let resolveProjects!: (r: Response) => void;
    mockApi({
      'GET /api/v1/projects': () =>
        new Promise<Response>((resolve) => {
          resolveProjects = resolve;
        }),
      [`GET /api/v1/projects/${FIELD_A.id}/sites`]: () => json({ data: [FIELD_SITE_A], units: {}, sample_count: 1, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_A.id}/video/model-status`]: () => json({ ai_inference_available: false, opencv_installed: false, ultralytics_installed: false, status_message: 'No weights', supported_classes: ['car'], plate_ocr_enabled: false }),
      [`GET /api/v1/projects/${FIELD_A.id}/video/jobs`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
    });

    renderApp('/speed');
    expect(document.body.textContent ?? '').not.toContain('E1');

    await waitFor(() => expect(typeof resolveProjects).toBe('function'));
    resolveProjects(json([DEMO_PROJECT, FIELD_A]));
    expect(await screen.findByText('No videos uploaded')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByText('Advanced details'));
    expect((screen.getByLabelText('Timing events JSON') as HTMLTextAreaElement).value).toBe('');
    expect((screen.getByLabelText('Distance (m)') as HTMLInputElement).value).toBe('');
  });

  it('direct /follow-up load starts blank with zero example counts', async () => {
    window.localStorage.setItem(ACTIVE_PROJECT_STORAGE_KEY, FIELD_A.id);
    mockApi({
      'GET /api/v1/projects': () => json([DEMO_PROJECT, FIELD_A]),
      [`GET /api/v1/projects/${FIELD_A.id}/sites`]: () => json({ data: [FIELD_SITE_A], units: {}, sample_count: 1, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_A.id}/evaluation/summary`]: () => json({
        data: { work_order_count: 0, follow_up_count: 0, open_reopened_count: 0, separate_visibility_model_outcomes: [], separate_speed_count_comparisons: [], separation_notice: 'Separate.' },
        units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1,
      }),
      [`GET /api/v1/projects/${FIELD_A.id}/work-orders`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_A.id}/follow-ups`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
    });

    renderApp('/follow-up');
    const valInput = await screen.findByLabelText(/Measured sight distance/i);
    expect((valInput as HTMLInputElement).value).toBe('');
  });

  it('direct /junction-visibility hides synthetic presets and starts road dimensions blank', async () => {
    window.localStorage.setItem(ACTIVE_PROJECT_STORAGE_KEY, FIELD_A.id);
    const { fetchMock } = mockApi({
      'GET /api/v1/projects': () => json([DEMO_PROJ_FALLBACK, FIELD_A]),
      [`GET /api/v1/projects/${FIELD_A.id}/sites`]: () => json({ data: [FIELD_SITE_A], units: {}, sample_count: 1, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_A.id}/sites/${FIELD_SITE_A.id}/layouts`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_A.id}/sites/${FIELD_SITE_A.id}/layouts/comparisons`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
    });

    renderApp('/junction-visibility');
    const roadEdge = await screen.findByLabelText(/Road edge/i);
    expect((roadEdge as HTMLInputElement).value).toBe('');
    expect(screen.queryByRole('button', { name: 'School pickup' })).toBeNull();
    await waitFor(() => {
      const solveCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes('/visibility/solve'));
      expect(solveCalls.length).toBe(0);
    });
  });

  it('switching between FIELD A and FIELD B keeps project jobs strictly isolated', async () => {
    window.localStorage.setItem(ACTIVE_PROJECT_STORAGE_KEY, FIELD_A.id);
    mockApi({
      'GET /api/v1/projects': () => json([DEMO_PROJECT, FIELD_A, FIELD_B]),
      [`GET /api/v1/projects/${FIELD_A.id}/sites`]: () => json({ data: [FIELD_SITE_A], units: {}, sample_count: 1, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_A.id}/video/model-status`]: () => json({ ai_inference_available: false, opencv_installed: false, ultralytics_installed: false, status_message: 'No weights', supported_classes: ['car'], plate_ocr_enabled: false }),
      [`GET /api/v1/projects/${FIELD_A.id}/video/jobs`]: () => json({ data: [{ id: 'vj_fa', label: 'FIELD A clip', source_mode: 'timing_only', status: 'completed', target_kmh: null, result_provenance: 'manual_timing', inference_completed: false, calibration_valid: false, model_available: false, result: null }], units: {}, sample_count: 1, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_B.id}/sites`]: () => json({ data: [FIELD_SITE_B], units: {}, sample_count: 1, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_B.id}/video/model-status`]: () => json({ ai_inference_available: false, opencv_installed: false, ultralytics_installed: false, status_message: 'No weights', supported_classes: ['car'], plate_ocr_enabled: false }),
      [`GET /api/v1/projects/${FIELD_B.id}/video/jobs`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
    });

    const user = userEvent.setup();
    renderApp('/analysis');
    expect(await screen.findByText('FIELD A clip')).toBeInTheDocument();

    await user.click(screen.getAllByRole('link', { name: 'Settings' })[0]!);
    await user.click(await screen.findByRole('button', { name: /Select: Field Village B/i }));
    await user.click(screen.getAllByRole('link', { name: 'Analysis' })[0]!);
    expect(await screen.findByText('No videos uploaded')).toBeInTheDocument();
    expect(screen.queryByText('FIELD A clip')).toBeNull();
  });
});

const DEMO_PROJ_FALLBACK = DEMO_PROJECT;
