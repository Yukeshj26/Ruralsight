import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { ACTIVE_PROJECT_STORAGE_KEY } from '../src/app/navigation';
import { json, mockApi, renderApp } from './helpers';

const DEMO_PROJ = {
  id: 'proj_demo',
  name: 'Rural India Demo',
  mode: 'DEMO' as const,
  created_at: '2026-12-20T00:00:00Z',
};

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

describe('Stage A regressions: zero DEMO leakage in FIELD mode', () => {
  it('direct /speed load with delayed project load never shows E1/E2 or assumed 40/20 defaults', async () => {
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
      [`GET /api/v1/projects/${FIELD_A.id}/fleet/summary?site_id=${FIELD_SITE_A.id}&direction=inbound`]: () => json({ data: { no_gps_data: true }, units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_A.id}/journeys`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
    });

    renderApp('/speed');
    // Before project resolves: must NOT show E1/E2!
    expect(document.body.textContent ?? '').not.toContain('E1');
    expect(screen.queryByLabelText('Timing events JSON')).toBeNull();

    await waitFor(() => expect(typeof resolveProjects).toBe('function'));
    resolveProjects(json([DEMO_PROJ, FIELD_A]));
    const jsonBox = await screen.findByLabelText('Timing events JSON');
    expect((jsonBox as HTMLTextAreaElement).value).toBe('');
    expect((screen.getByLabelText('Distance d (m)') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Target (km/h)') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Measurement source') as HTMLInputElement).value).toBe('');
  });

  it('direct /follow-up load in FIELD mode starts blank (no 25 m or 40/100 examples)', async () => {
    window.localStorage.setItem(ACTIVE_PROJECT_STORAGE_KEY, FIELD_A.id);
    mockApi({
      'GET /api/v1/projects': () => json([DEMO_PROJ, FIELD_A]),
      [`GET /api/v1/projects/${FIELD_A.id}/sites`]: () => json({ data: [FIELD_SITE_A], units: {}, sample_count: 1, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_A.id}/evaluation/summary`]: () => json({
        data: { work_order_count: 0, follow_up_count: 0, open_reopened_count: 0, separate_visibility_model_outcomes: [], separate_speed_count_comparisons: [], separation_notice: 'Separate.' },
        units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1,
      }),
      [`GET /api/v1/projects/${FIELD_A.id}/work-orders`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_A.id}/follow-ups`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
    });

    renderApp('/follow-up');
    const valInput = await screen.findByLabelText(/Measured first obstruction distance/i);
    expect((valInput as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('Treated before numerator') as HTMLInputElement).value).toBe('');
  });

  it('direct /junction-visibility load in FIELD mode hides synthetic presets and starts road geometry blank', async () => {
    window.localStorage.setItem(ACTIVE_PROJECT_STORAGE_KEY, FIELD_A.id);
    const { fetchMock } = mockApi({
      'GET /api/v1/projects': () => json([DEMO_PROJ, FIELD_A]),
      [`GET /api/v1/projects/${FIELD_A.id}/sites`]: () => json({ data: [FIELD_SITE_A], units: {}, sample_count: 1, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_A.id}/sites/${FIELD_SITE_A.id}/layouts`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_A.id}/sites/${FIELD_SITE_A.id}/layouts/comparisons`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
    });

    renderApp('/junction-visibility');
    const nearEdge = await screen.findByLabelText(/Near road edge/i);
    expect((nearEdge as HTMLInputElement).value).toBe('');
    expect(screen.queryByRole('button', { name: 'School pickup' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Market day (all)' })).toBeNull();
    await waitFor(() => {
      const solveCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes('/visibility/solve'));
      expect(solveCalls.length).toBe(0);
    });
  });

  it('switching DEMO to FIELD A to FIELD B keeps project jobs and drafts strictly isolated', async () => {
    window.localStorage.setItem(ACTIVE_PROJECT_STORAGE_KEY, DEMO_PROJ.id);
    mockApi({
      'GET /api/v1/projects': () => json([DEMO_PROJ, FIELD_A, FIELD_B]),
      [`GET /api/v1/projects/${DEMO_PROJ.id}/sites`]: () => json({ data: [{ ...FIELD_SITE_A, project_id: DEMO_PROJ.id, id: 'site_d1', code: 'V01', name: 'Demo Stop' }], units: {}, sample_count: 1, source_status: 'simulated', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${DEMO_PROJ.id}/video/model-status`]: () => json({ ai_inference_available: false, opencv_installed: false, ultralytics_installed: false, status_message: 'No weights', supported_classes: ['car'], plate_ocr_enabled: false }),
      [`GET /api/v1/projects/${DEMO_PROJ.id}/video/jobs`]: () => json({ data: [{ id: 'vj_demo', label: 'DEMO synthetic batch', source_mode: 'timing_only', status: 'completed', target_kmh: 40, result_provenance: 'manual_timing', inference_completed: false, calibration_valid: false, model_available: false, result: null }], units: {}, sample_count: 1, source_status: 'simulated', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${DEMO_PROJ.id}/fleet/summary?site_id=site_d1&direction=inbound`]: () => json({ data: { no_gps_data: true }, units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${DEMO_PROJ.id}/journeys`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_A.id}/sites`]: () => json({ data: [FIELD_SITE_A], units: {}, sample_count: 1, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_A.id}/video/model-status`]: () => json({ ai_inference_available: false, opencv_installed: false, ultralytics_installed: false, status_message: 'No weights', supported_classes: ['car'], plate_ocr_enabled: false }),
      [`GET /api/v1/projects/${FIELD_A.id}/video/jobs`]: () => json({ data: [{ id: 'vj_fa', label: 'FIELD A batch', source_mode: 'timing_only', status: 'completed', target_kmh: null, result_provenance: 'manual_timing', inference_completed: false, calibration_valid: false, model_available: false, result: null }], units: {}, sample_count: 1, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_A.id}/fleet/summary?site_id=${FIELD_SITE_A.id}&direction=inbound`]: () => json({ data: { no_gps_data: true }, units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_A.id}/journeys`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_B.id}/sites`]: () => json({ data: [FIELD_SITE_B], units: {}, sample_count: 1, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_B.id}/video/model-status`]: () => json({ ai_inference_available: false, opencv_installed: false, ultralytics_installed: false, status_message: 'No weights', supported_classes: ['car'], plate_ocr_enabled: false }),
      [`GET /api/v1/projects/${FIELD_B.id}/video/jobs`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_B.id}/fleet/summary?site_id=${FIELD_SITE_B.id}&direction=inbound`]: () => json({ data: { no_gps_data: true }, units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_B.id}/journeys`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
    });

    const user = userEvent.setup();
    renderApp('/speed');
    expect(await screen.findByText('DEMO synthetic batch')).toBeInTheDocument();
    expect((screen.getByLabelText('Timing events JSON') as HTMLTextAreaElement).value).toContain('E1');

    await user.click(screen.getByRole('link', { name: /Projects/i }));
    await user.click(await screen.findByRole('button', { name: /Field Village A/i }));
    await user.click(screen.getByRole('link', { name: /Speed/i }));
    expect(await screen.findByText('FIELD A batch')).toBeInTheDocument();
    expect(screen.queryByText('DEMO synthetic batch')).toBeNull();
    expect((screen.getByLabelText('Timing events JSON') as HTMLTextAreaElement).value).toBe('');

    await user.click(screen.getByRole('link', { name: /Projects/i }));
    await user.click(await screen.findByRole('button', { name: /Field Village B/i }));
    await user.click(screen.getByRole('link', { name: /Speed/i }));
    await waitFor(() => {
      expect(screen.queryByText('FIELD A batch')).toBeNull();
    });
  });
});
