import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTIVE_PROJECT_STORAGE_KEY } from '../src/app/navigation';
import {
  clearAllLocalOfflineData,
  enqueueAtomicBundle,
  getAttachment,
  listJourneyRecords,
  listQueuedInspections,
  saveJourneyRecord,
} from '../src/offline/db';
import { previewQueueImport } from '../src/offline/sync';
import { json, mockApi, renderApp } from './helpers';

const FIELD_PROJ = {
  id: 'proj_field_c',
  name: 'Field C Village',
  mode: 'FIELD' as const,
  created_at: '2026-12-20T00:00:00Z',
};

const FIELD_COR = {
  id: 'cor_c1',
  code: 'C01',
  name: 'Main Link',
  length_m: 3000,
  time_zone: 'Asia/Kolkata',
  direction_increasing: 'inbound',
  target_kmh: null,
  verified_speed_limit_kmh: null,
  limit_source: null,
  approach_start_u_m: -900,
  approach_end_u_m: -400,
  transition_start_u_m: -400,
  transition_end_u_m: -250,
  core_start_u_m: -250,
  core_end_u_m: 250,
  origin: 'measured',
  revision: 1,
};

const FIELD_SITE = {
  id: 'site_c1',
  project_id: FIELD_PROJ.id,
  corridor_id: FIELD_COR.id,
  code: 'S01',
  name: 'School Gate',
  centre_m: 400,
  feature_type: 'school',
  users: ['pedestrians'],
  lat: null,
  lon: null,
  crs: 'LOCAL_CHAINAGE_M',
  accuracy_m: null,
  origin: 'measured',
  source: 'field',
  revision: 1,
};

beforeEach(async () => {
  window.localStorage.clear();
  await clearAllLocalOfflineData();
});

describe('Stage C & E offline persistence regressions', () => {
  it('refuses silently claiming disk persistence when IndexedDB is unavailable and supports atomic bundle storage', async () => {
    window.localStorage.setItem(ACTIVE_PROJECT_STORAGE_KEY, FIELD_PROJ.id);
    mockApi({
      'GET /api/v1/projects': () => json([FIELD_PROJ]),
      [`GET /api/v1/projects/${FIELD_PROJ.id}/corridors`]: () => json({ data: [FIELD_COR], units: {}, sample_count: 1, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_PROJ.id}/sites`]: () => json({ data: [FIELD_SITE], units: {}, sample_count: 1, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_PROJ.id}/findings?site_id=${FIELD_SITE.id}`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_PROJ.id}/sites/${FIELD_SITE.id}/audits`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`POST /api/v1/projects/${FIELD_PROJ.id}/sites/${FIELD_SITE.id}/audits`]: () => Promise.reject(new TypeError('offline')),
    });

    const user = userEvent.setup();
    renderApp('/infrastructure-audit');
    await screen.findByText(/Record field audit \(S01\)/i);

    await user.type(screen.getByLabelText(/Safe observation point/i), 'West shoulder');
    await user.type(screen.getByLabelText(/Finding summary/i), 'Hedge blocks view');
    const photo = new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'blocked.png', { type: 'image/png' });
    await user.upload(screen.getByLabelText('Upload inspection photo'), photo);
    expect(await screen.findByText(/blocked\.png/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Save inspection/i }));
    // jsdom has no IndexedDB: UI must refuse to pretend memory-only saved to disk!
    expect(await screen.findByText(/Durable IndexedDB storage is unavailable/i)).toBeInTheDocument();

    // Atomic bundle helper writes audit + media + attachment Blob together in order.
    await enqueueAtomicBundle(
      [
        {
          requestId: 'aud_atomic_1',
          projectId: FIELD_PROJ.id,
          projectMode: 'FIELD',
          siteId: FIELD_SITE.id,
          siteCode: 'S01',
          entityType: 'audit',
          operatorKey: 'loopback',
          payload: { conditions: 'day' },
          createdAt: '2026-12-20T05:00:00Z',
          status: 'pending',
        },
        {
          requestId: 'med_atomic_1',
          projectId: FIELD_PROJ.id,
          projectMode: 'FIELD',
          siteId: FIELD_SITE.id,
          siteCode: 'S01',
          entityType: 'media',
          parentRequestId: 'aud_atomic_1',
          attachmentId: 'att_med_atomic_1',
          operatorKey: 'loopback',
          payload: { retention_days: 30 },
          createdAt: '2026-12-20T05:00:00Z',
          status: 'pending',
        },
      ],
      {
        id: 'att_med_atomic_1',
        projectId: FIELD_PROJ.id,
        parentRequestId: 'aud_atomic_1',
        operatorKey: 'loopback',
        fileName: 'blocked.png',
        mimeType: 'image/png',
        blob: photo,
        createdAt: '2026-12-20T05:00:00Z',
      },
    );
    const q = await listQueuedInspections({ projectId: FIELD_PROJ.id });
    expect(q.map((i) => i.entityType)).toEqual(['audit', 'media']);
    expect((await getAttachment('att_med_atomic_1'))?.fileName).toBe('blocked.png');
  });

  it('validates rs2-offline-queue-1 import matching project/site context and flagging separate media transfer', async () => {
    const preview = await previewQueueImport(
      {
        schema_version: 'rs2-offline-queue-1',
        project_id: FIELD_PROJ.id,
        items: [
          {
            requestId: 'aud_imp_1',
            projectId: FIELD_PROJ.id,
            siteId: FIELD_SITE.id,
            siteCode: 'S01',
            entityType: 'audit',
            payload: { conditions: 'day' },
            createdAt: '2026-12-20T05:00:00Z',
            status: 'pending',
          },
          {
            requestId: 'med_imp_1',
            projectId: FIELD_PROJ.id,
            siteId: FIELD_SITE.id,
            siteCode: 'S01',
            entityType: 'media',
            parentRequestId: 'aud_imp_1',
            payload: {},
            createdAt: '2026-12-20T05:00:00Z',
            status: 'pending',
          },
          {
            requestId: 'aud_wrong_proj',
            projectId: 'other_project',
            siteId: 's_x',
            siteCode: 'X1',
            entityType: 'audit',
            payload: {},
            createdAt: '2026-12-20T05:00:00Z',
            status: 'pending',
          },
        ],
      },
      FIELD_PROJ.id,
      new Set([FIELD_SITE.id, 'S01']),
    );
    expect(preview.valid_items).toHaveLength(1);
    expect(preview.media_items_count).toBe(1);
    expect(preview.errors.some((e) => e.includes('other_project'))).toBe(true);
  });

  it('restores interrupted journey in review state only and sends summary-only payload without lat/lon', async () => {
    window.localStorage.setItem(ACTIVE_PROJECT_STORAGE_KEY, FIELD_PROJ.id);
    await saveJourneyRecord({
      id: `jrn_draft_${FIELD_PROJ.id}_loopback`,
      projectId: FIELD_PROJ.id,
      operatorKey: 'loopback',
      tripToken: 'trip_restore_1',
      consentAccepted: true,
      consentPurpose: 'aggregate corridor speed observation',
      consentVersion: 'rs2-consent-v1',
      consentedAt: '2026-12-20T05:00:00Z',
      sendRawCoordinates: false,
      state: 'recording',
      segmentIndex: 0,
      samples: [
        { time_utc: '2026-12-20T05:00:00Z', lat: 11.123, lon: 78.456, accuracy_m: 4.5, speed_ms: 10, segment_index: 0, paused: false, gap_before: false },
      ],
      updatedAt: '2026-12-20T05:00:05Z',
    });

    let sentBody: Record<string, unknown> | null = null;
    mockApi({
      'GET /api/v1/projects': () => json([FIELD_PROJ]),
      [`GET /api/v1/projects/${FIELD_PROJ.id}/sites`]: () => json({ data: [FIELD_SITE], units: {}, sample_count: 1, source_status: 'ok', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_PROJ.id}/video/model-status`]: () => json({ ai_inference_available: false, opencv_installed: false, ultralytics_installed: false, status_message: 'No weights', supported_classes: ['car'], plate_ocr_enabled: false }),
      [`GET /api/v1/projects/${FIELD_PROJ.id}/video/jobs`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_PROJ.id}/fleet/summary?site_id=${FIELD_SITE.id}&direction=inbound`]: () => json({ data: { no_gps_data: true }, units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`GET /api/v1/projects/${FIELD_PROJ.id}/journeys`]: () => json({ data: [], units: {}, sample_count: 0, source_status: 'unknown', evidence_ids: [], warnings: [], revision: 1 }),
      [`POST /api/v1/projects/${FIELD_PROJ.id}/journeys`]: (init) => {
        sentBody = JSON.parse(String(init?.body ?? '{}'));
        return json({ id: 'jrn_saved', speed_known_count: 1, summary: { median_kmh: 36, summary_only: true } }, 201);
      },
    });

    const user = userEvent.setup();
    renderApp('/speed');
    await user.click(await screen.findByRole('tab', { name: /Bus data/i }));
    expect(await screen.findByText(/Restored interrupted journey.*in review state/i)).toBeInTheDocument();
    expect(screen.getByText('review')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Save summary only/i }));
    await waitFor(() => expect(sentBody).not.toBeNull());
    expect(sentBody!.summary_only).toBe(true);
    const samples = sentBody!.samples as { lat: number | null; lon: number | null }[];
    expect(samples[0]!.lat).toBeNull();
    expect(samples[0]!.lon).toBeNull();
    // Draft cleaned after save
    expect(await listJourneyRecords(FIELD_PROJ.id, 'loopback')).toHaveLength(0);
    vi.restoreAllMocks();
  });
});
