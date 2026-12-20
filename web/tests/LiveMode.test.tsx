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

  it('shows clean Map page and handles GPS permission denial gracefully', async () => {
    vi.stubGlobal('isSecureContext', true);
    const geo = {
      getCurrentPosition: (_ok: unknown, err: (e: { code: number }) => void) => err({ code: 1 }),
      watchPosition: (_ok: unknown, err: (e: { code: number }) => void) => {
        err({ code: 1 });
        return 1;
      },
      clearWatch: () => {},
    };
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: geo });
    mockApi({
      'GET /api/v1/projects': () => json([FIELD_PROJECT]),
      [`GET /api/v1/projects/${FIELD_PROJECT.id}/sites`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_PROJECT.id}/corridors`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_PROJECT.id}/findings`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
    });

    renderApp('/map');
    await userEvent.click(await screen.findByRole('button', { name: 'My location' }));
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
