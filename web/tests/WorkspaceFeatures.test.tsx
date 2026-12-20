import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { DEMO_PROJECT, json, mockApi, renderApp } from './helpers';

const PID = DEMO_PROJECT.id;

describe('Workspace feature screens', () => {
  it('renders ClearCorner SVG, interval text table, and ablation controls', async () => {
    mockApi({
      [`GET /api/v1/projects/${PID}/sites`]: () =>
        json({ data: [{ id: 's1', project_id: PID, corridor_id: 'c1', code: 'V01', name: 'School junction', centre_m: 2500, feature_type: 'T-junction', users: ['schoolchildren'], lat: null, lon: null, crs: 'LOCAL_CHAINAGE_M', origin: 'simulated', source: 'fixture', notes: '', revision: 1 }], units: {}, sample_count: 1, source_status: 'simulated', evidence_ids: [], warnings: [], revision: 1 }),
      [`POST /api/v1/projects/${PID}/visibility/solve`]: () =>
        json({
          data: {
            input_hash: 'abcd1234', near_edge_m: 5, right_lane_m: 7, left_lane_m: 11, window_m: 40,
            left: { lane_offset_m: 11, window_m: 40, first_block_m: null, uninterrupted_m: 40, status: 'no_block_modelled_in_window', first_blocker_ids: [], visible_intervals: [{ start_m: 0, end_m: 40 }], blocked_intervals: [] },
            right: { lane_offset_m: 7, window_m: 40, first_block_m: 14, uninterrupted_m: 14, status: 'blocked_in_window', first_blocker_ids: ['bus'], visible_intervals: [{ start_m: 0, end_m: 14 }], blocked_intervals: [{ start_m: 14, end_m: 40, blocker_ids: ['bus', 'hedge'] }] },
            limitations: '2D flat-plan geometric model only.',
            ablation: [{ removed_obstacle_id: 'bus', label: 'Stopped bus', side: 'right', added_left_m: 0, added_right_m: 11, total_added_m: 11, masked_by_overlap: false, note: 'Unblocks' }],
          },
          units: { distance: 'm' }, sample_count: 2, source_status: 'simulated', evidence_ids: [], warnings: [], revision: 1,
        }),
      [`GET /api/v1/projects/${PID}/sites/s1/layouts`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'simulated', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${PID}/sites/s1/layouts/comparisons`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'simulated', evidence_ids: [], warnings: [], revision: 1 }),
    });

    renderApp('/junction-visibility');
    expect(await screen.findByText('14.00 m')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /ClearCorner plan/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'School pickup' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add \/ replace obstacle/i })).toBeInTheDocument();
  });

  it('renders Budget planner presets, solver result and separate ABCDE camera scenario', async () => {
    mockApi({
      [`GET /api/v1/projects/${PID}/sites`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'simulated', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${PID}/options`]: () => json({ data: [{ id: 'o1', code: 'C', site_code: 'V01', name: 'Combined study', upfront_inr: 30000, annual_inr: 3000, low_points: 12, high_points: 16, price_confirmed: true, origin: 'assumed' }], units: {}, sample_count: 1, source_status: 'simulated', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${PID}/plans`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'simulated', evidence_ids: [], warnings: [], revision: 1 }),
      [`POST /api/v1/projects/${PID}/plans/solve`]: () => json({
        data: { status: 'optimal', solver: 'exhaustive_enumeration', budget_inr: 50000, reserve_inr: 0, horizon_years: 1, selected_ids: ['C', 'D'], total_cost_inr: 50000, remaining_inr: 0, low_points_total: 18, high_points_total: 25, binding_constraints: [], minimum_extra_inr: 0, alternatives: [], zero_effect_sensitivity: { note: 'Planning points only.' } },
        units: {}, sample_count: 5, source_status: 'simulated', evidence_ids: [], warnings: [], revision: 1,
      }),
      [`POST /api/v1/projects/${PID}/plans/camera-extension`]: () => json({
        data: { selected: { sites: 'CDE', dry_score: 32.4, stress_score: 27.2, min_score: 27.2 }, all_candidates: [{ sites: 'CDE', dry_score: 32.4, stress_score: 27.2, min_score: 27.2 }], disclaimer: 'Assumed probabilities only.' },
        units: {}, sample_count: 10, source_status: 'assumed', evidence_ids: [], warnings: [], revision: 1,
      }),
    });

    renderApp('/budget-planner');
    expect(await screen.findByText('C + D')).toBeInTheDocument();
    expect(screen.getAllByText('CDE').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: '₹14,999 infeasible' })).toBeInTheDocument();
  });

  it('switches Speed page between Phone video and Bus data tabs', async () => {
    mockApi({
      [`GET /api/v1/projects/${PID}/sites`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'simulated', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${PID}/video/model-status`]: () => json({ ai_inference_available: false, opencv_installed: false, ultralytics_installed: false, status_message: 'No local detector weights present.', supported_classes: ['motorcycle', 'car', 'bus', 'truck'], plate_ocr_enabled: false }),
      [`GET /api/v1/projects/${PID}/video/jobs`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'simulated', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${PID}/fleet/summary?direction=inbound`]: () => json({ data: { site_code: 'V01', no_gps_data: false, target_kmh: 40, trip_minimum: 20, filtered: { matched_trips: 3, unique_trips: 3, approach_median_kmh: 60, core_median_kmh: 45, gap_kmh: 15, raw_share_above_target: 2 / 3, weighted_share_above_target: 7 / 9, dwell_filtered_count: 1, insufficient: true, status_label: 'insufficient_evidence' }, limitations: 'Fleet only.' }, units: {}, sample_count: 3, source_status: 'insufficient', evidence_ids: [], warnings: [], revision: 1 }),
    });

    renderApp('/speed');
    expect(await screen.findByText('Weights unavailable — timing only')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: /Bus data/i }));
    expect(await screen.findByText('Insufficient evidence (n < 20)')).toBeInTheDocument();
    expect(screen.getByText('15.0 km/h')).toBeInTheDocument();
  });
});
