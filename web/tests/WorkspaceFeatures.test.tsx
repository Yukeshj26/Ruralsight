import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { FIELD_PROJECT, json, mockApi, renderApp } from './helpers';

const PID = FIELD_PROJECT.id;

describe('Simplified Analysis screens', () => {
  it('renders ClearCorner diagram after entering measured road distances', async () => {
    mockApi({
      [`GET /api/v1/projects/${PID}/sites`]: () =>
        json({ data: [{ id: 's1', project_id: PID, corridor_id: 'c1', code: 'S1', name: 'School junction', centre_m: 500, feature_type: 'T-junction', users: ['schoolchildren'], lat: null, lon: null, crs: 'LOCAL_CHAINAGE_M', origin: 'measured', source: 'field', notes: '', revision: 1 }], units: {}, sample_count: 1, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`POST /api/v1/projects/${PID}/visibility/solve`]: () =>
        json({
          data: {
            input_hash: 'abcd1234', near_edge_m: 5, right_lane_m: 7, left_lane_m: 11, window_m: 40,
            left: { lane_offset_m: 11, window_m: 40, first_block_m: null, uninterrupted_m: 40, status: 'no_block_modelled_in_window', first_blocker_ids: [], visible_intervals: [{ start_m: 0, end_m: 40 }], blocked_intervals: [] },
            right: { lane_offset_m: 7, window_m: 40, first_block_m: 14, uninterrupted_m: 14, status: 'blocked_in_window', first_blocker_ids: ['bus'], visible_intervals: [{ start_m: 0, end_m: 14 }], blocked_intervals: [{ start_m: 14, end_m: 40, blocker_ids: ['bus'] }] },
            limitations: '2D flat-plan geometric model only.',
            ablation: [],
          },
          units: { distance: 'm' }, sample_count: 1, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1,
        }),
      [`GET /api/v1/projects/${PID}/sites/s1/layouts`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${PID}/sites/s1/layouts/comparisons`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
    });

    const user = userEvent.setup();
    renderApp('/analysis?tab=visibility');
    await user.type(await screen.findByLabelText(/Road edge/i), '5');
    await user.type(screen.getByLabelText(/Right lane/i), '7');
    await user.type(screen.getByLabelText(/Left lane/i), '11');
    expect(await screen.findByText('14.0 m')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /Junction visibility diagram/i })).toBeInTheDocument();
  });

  it('calculates simplified budget plan and hides DEMO presets', async () => {
    mockApi({
      [`GET /api/v1/projects/${PID}/sites`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${PID}/options`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${PID}/plans`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`POST /api/v1/projects/${PID}/plans/solve`]: () => json({
        data: { status: 'optimal', solver: 'exhaustive_enumeration', budget_inr: 50000, reserve_inr: 0, horizon_years: 1, selected_ids: ['C', 'D'], total_cost_inr: 50000, remaining_inr: 0, low_points_total: 18, high_points_total: 25, binding_constraints: [], minimum_extra_inr: 0, alternatives: [], zero_effect_sensitivity: { note: 'Planning points only.' } },
        units: {}, sample_count: 2, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1,
      }),
    });

    const user = userEvent.setup();
    renderApp('/analysis?tab=planning');
    expect(screen.queryByRole('button', { name: /₹14,999 infeasible/i })).toBeNull();
    await user.type(await screen.findByLabelText(/Available budget/i), '50000');
    await user.click(screen.getByRole('button', { name: 'Calculate plan' }));
    expect(await screen.findByText('C, D')).toBeInTheDocument();
  });

  it('switches Analysis hub between Vehicles and Journeys tabs', async () => {
    mockApi({
      [`GET /api/v1/projects/${PID}/sites`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${PID}/video/model-status`]: () => json({ ai_inference_available: true, opencv_installed: true, ultralytics_installed: true, status_message: 'Ready', supported_classes: ['car', 'bus'], plate_ocr_enabled: false }),
      [`GET /api/v1/projects/${PID}/video/jobs`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${PID}/fleet/summary?direction=inbound`]: () => json({ data: { no_gps_data: true }, units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${PID}/journeys`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
    });

    const user = userEvent.setup();
    renderApp('/analysis');
    expect(await screen.findByText('No videos uploaded')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Journeys' }));
    expect(await screen.findByText('Bus GPS summary')).toBeInTheDocument();
  });
});
