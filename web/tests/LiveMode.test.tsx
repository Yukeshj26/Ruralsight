import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { googleMapsPinUrl, googleMapsSatelliteUrl, isValidWgs84 } from '../src/features/overview/geoLinks';
import { enqueueInspection, listQueuedInspections, removeQueuedInspection } from '../src/offline/db';
import { flushOfflineQueue } from '../src/offline/sync';
import type { Project } from '../src/api/types';
import { json, mockApi, renderApp } from './helpers';

const FIELD_PROJECT: Project = {
  id: 'field000000000000000000000000099',
  name: 'Real Field Test',
  mode: 'FIELD',
  created_at: '2026-12-20T05:00:00+00:00',
};

describe('Live FIELD mode, Google Maps links, GPS errors and offline sync', () => {
  beforeEach(async () => {
    window.localStorage.setItem('ruralsight.activeProjectId', FIELD_PROJECT.id);
    for (const q of await listQueuedInspections()) {
      await removeQueuedInspection(q.requestId);
    }
  });

  it('generates exact Google Maps pin and satellite URLs with coordinates only', () => {
    expect(isValidWgs84(11.1271, 78.6569)).toBe(true);
    expect(isValidWgs84(91, 78)).toBe(false);
    expect(googleMapsPinUrl(11.1271, 78.6569)).toBe(
      'https://www.google.com/maps/search/?api=1&query=11.1271%2C78.6569',
    );
    expect(googleMapsSatelliteUrl(11.1271, 78.6569)).toBe(
      'https://www.google.com/maps/@?api=1&map_action=map&center=11.1271%2C78.6569&zoom=18&basemap=satellite',
    );
  });

  it('shows empty database-driven dashboard in FIELD mode and handles GPS permission denial', async () => {
    vi.stubGlobal('isSecureContext', true);
    vi.stubGlobal('navigator', {
      ...navigator,
      geolocation: {
        getCurrentPosition: (_ok: unknown, err: (e: { code: number }) => void) => err({ code: 1 }),
        watchPosition: (_ok: unknown, err: (e: { code: number }) => void) => {
          err({ code: 1 });
          return 1;
        },
        clearWatch: () => {},
      },
    });
    mockApi({
      'GET /api/v1/projects': () => json([FIELD_PROJECT]),
      [`GET /api/v1/projects/${FIELD_PROJECT.id}/sites`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_PROJECT.id}/corridors`]: () => json({ data: [{ id: 'c1', code: 'SH1', name: 'Pilot SH', length_m: 3000, time_zone: 'Asia/Kolkata', direction_increasing: 'inbound', target_kmh: null, verified_speed_limit_kmh: null, limit_source: null, approach_start_u_m: -900, approach_end_u_m: -400, transition_start_u_m: -400, transition_end_u_m: -250, core_start_u_m: -250, core_end_u_m: 250, origin: 'measured', revision: 1 }], units: {}, sample_count: 1, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_PROJECT.id}/corridors/c1/zones?direction=inbound`]: () => json({ data: { direction: 'inbound', corridor_length_m: 3000, site_zones: [], overlaps: [] }, units: {}, sample_count: 0, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_PROJECT.id}/screening`]: () => json({ data: { worklist: [], needs_evidence: [], ordering_rule: '' }, units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_PROJECT.id}/dashboard`]: () => json({
        data: { mode: 'FIELD', revision: 1, total_corridors: 1, total_sites: 0, sites_with_gps: 0, total_surveyed_locations: 0, total_audits: 0, verified_hazards: 0, pending_inspections: 0, sites_without_audit: 0, visibility_issues: 0, visibility_layouts_saved: 0, valid_vehicle_observations: 0, speed_distributions: { video_timing_only: { count: 0, min_kmh: null, median_kmh: null, p85_kmh: null, max_kmh: null }, bus_gps_only: { count: 0, min_kmh: null, median_kmh: null, p85_kmh: null, max_kmh: null } }, proposed_interventions: 0, saved_plans: 0, work_orders_total: 0, work_orders_implemented: 0, available_budget_inr: null, allocated_budget_inr: null, completed_follow_ups: 0, reopened_follow_ups: 0 },
        units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1,
      }),
    });

    renderApp('/');
    expect(await screen.findByText('Avail: Not set')).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Use my location' }));
    expect(await screen.findByText(/Location permission denied/i)).toBeInTheDocument();
  });

  it('queues offline inspection, syncs with X-Request-Id, flags 409 conflict, halts on 401', async () => {
    const sentHeaders: Record<string, string>[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      sentHeaders.push((init?.headers as Record<string, string>) ?? {});
      return json({ audit: { id: 'a1' } }, 201);
    }));

    await enqueueInspection({
      requestId: 'sync_test_unique_1',
      projectId: FIELD_PROJECT.id,
      siteId: 's1',
      siteCode: 'J01',
      payload: { observer_role: 'field_officer', conditions: 'day' },
      createdAt: '2026-12-20T05:00:00Z',
      status: 'pending',
    });
    const res = await flushOfflineQueue(FIELD_PROJECT.id);
    expect(res.synced).toBe(1);
    expect(res.remaining).toBe(0);
    await waitFor(() => expect(sentHeaders[0]?.['X-Request-Id']).toBe('sync_test_unique_1'));

    // Simulate 409 conflict -> marked needs_review (never silently overwritten)
    vi.stubGlobal('fetch', vi.fn(async () =>
      json({ error: { code: 'idempotency_conflict', message: 'Conflict detected' } }, 409),
    ));
    await enqueueInspection({
      requestId: 'sync_conflict_1',
      projectId: FIELD_PROJECT.id,
      siteId: 's1',
      siteCode: 'J01',
      payload: { observer_role: 'field_officer', conditions: 'day' },
      createdAt: '2026-12-20T05:01:00Z',
      status: 'pending',
    });
    const cRes = await flushOfflineQueue(FIELD_PROJECT.id);
    expect(cRes.conflicts).toBe(1);
    expect((await listQueuedInspections(FIELD_PROJECT.id))[0]?.status).toBe('needs_review');

    // Simulate 401 expired login -> halted and preserved
    await removeQueuedInspection('sync_conflict_1');
    vi.stubGlobal('fetch', vi.fn(async () =>
      json({ error: { code: 'session_expired', message: 'Expired' } }, 401),
    ));
    await enqueueInspection({
      requestId: 'sync_auth_1',
      projectId: FIELD_PROJECT.id,
      siteId: 's1',
      siteCode: 'J01',
      payload: { observer_role: 'field_officer', conditions: 'day' },
      createdAt: '2026-12-20T05:02:00Z',
      status: 'pending',
    });
    const aRes = await flushOfflineQueue(FIELD_PROJECT.id);
    expect(aRes.authExpired).toBe(true);
    expect(aRes.remaining).toBe(1);
  });
});
