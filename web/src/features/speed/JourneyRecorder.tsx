import { useCallback, useEffect, useRef, useState } from 'react';
import { apiDelete, apiGet, apiPost } from '../../api/client';
import { useShell } from '../../app/Shell';
import type { ResultEnvelope } from '../../api/types';
import { StatusBadge } from '../../components/StatusBadge';
import {
  deleteJourneyRecord,
  listJourneyRecords,
  saveJourneyRecord,
  type StoredJourneyRecord,
} from '../../offline/db';

export interface JourneySampleItem {
  time_utc: string;
  lat: number | null;
  lon: number | null;
  accuracy_m: number | null;
  speed_ms: number | null;
  segment_index: number;
  paused: boolean;
  gap_before: boolean;
}

interface SavedJourney {
  id: string;
  sample_count: number;
  gap_count: number;
  speed_known_count: number;
  consent_version: string;
  summary: {
    median_kmh: number | null;
    min_kmh: number | null;
    max_kmh: number | null;
    summary_only?: boolean;
    quality_flags: Record<string, number>;
    disclaimer: string;
  };
  created_at: string;
}

function makeTripToken(): string {
  return `trip_${Math.random().toString(16).slice(2, 10)}${Date.now().toString(16).slice(-4)}`;
}

export function JourneyRecorder({ projectId }: { projectId: string }) {
  const { auth } = useShell();
  const operatorKey = auth.operatorKey;
  const draftIdRef = useRef<string>(`jrn_draft_${projectId}_${operatorKey}`);
  const [consented, setConsented] = useState(false);
  const [consentedAt, setConsentedAt] = useState<string | null>(null);
  const [sendCoordsOptIn, setSendCoordsOptIn] = useState(false);
  const [state, setState] = useState<'idle' | 'recording' | 'paused' | 'review'>('idle');
  const [tripToken, setTripToken] = useState(makeTripToken);
  const [samples, setSamples] = useState<JourneySampleItem[]>([]);
  const [segmentIdx, setSegmentIdx] = useState(0);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [savedJourneys, setSavedJourneys] = useState<SavedJourney[]>([]);
  const [saving, setSaving] = useState(false);
  const watchIdRef = useRef<number | null>(null);
  const gapNextRef = useRef(false);
  const segRef = useRef(0);

  segRef.current = segmentIdx;
  draftIdRef.current = `jrn_draft_${projectId}_${operatorKey}`;

  const stopWatch = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, []);

  const persistDraft = useCallback(
    async (
      nextState: 'recording' | 'paused' | 'review',
      nextSamples: JourneySampleItem[],
      nextToken: string,
      nextSeg: number,
      nextConsentedAt: string,
      nextSendCoords: boolean,
    ) => {
      const rec: StoredJourneyRecord = {
        id: draftIdRef.current,
        projectId,
        operatorKey,
        tripToken: nextToken,
        consentAccepted: true,
        consentPurpose: 'Consented corridor speed observation (aggregate only, no driver tracking)',
        consentVersion: 'rs2-consent-v1',
        consentedAt: nextConsentedAt,
        sendRawCoordinates: nextSendCoords,
        state: nextState,
        segmentIndex: nextSeg,
        samples: nextSamples,
        updatedAt: new Date().toISOString(),
      };
      await saveJourneyRecord(rec).catch(() => {});
    },
    [projectId, operatorKey],
  );

  const loadSaved = useCallback(() => {
    apiGet<ResultEnvelope<SavedJourney[]>>(`/projects/${projectId}/journeys`)
      .then((r) => setSavedJourneys(r.data))
      .catch(() => setSavedJourneys([]));
  }, [projectId]);

  // Restore any interrupted journey STRICTLY in review state (never auto-restart GPS).
  useEffect(() => {
    let cancelled = false;
    stopWatch();
    setState('idle');
    setSamples([]);
    setConsented(false);
    setConsentedAt(null);
    setSendCoordsOptIn(false);
    setStatusMsg(null);
    loadSaved();

    listJourneyRecords(projectId, operatorKey)
      .then((rows) => {
        if (cancelled) return;
        const draft = rows[0];
        if (!draft) return;
        setTripToken(draft.tripToken);
        setConsented(draft.consentAccepted);
        setConsentedAt(draft.consentedAt);
        setSendCoordsOptIn(draft.sendRawCoordinates);
        setSegmentIdx(draft.segmentIndex + 1);
        setSamples(draft.samples);
        setState('review');
        gapNextRef.current = true;
        setStatusMsg(
          `Restored interrupted journey (${draft.samples.length} sample(s)) in review state. ` +
          'GPS stays stopped until you explicitly choose Resume, Save, or Discard.',
        );
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      stopWatch();
    };
  }, [projectId, operatorKey, loadSaved, stopWatch]);

  // Stop GPS immediately if session becomes unauthenticated / signed out.
  useEffect(() => {
    if (auth.expired) {
      stopWatch();
      setState((prev) => (prev === 'recording' ? 'review' : prev));
    }
  }, [auth.expired, stopWatch]);

  // Mark foreground interruption gaps cleanly on screen lock / tab hide.
  useEffect(() => {
    const onVis = () => {
      if (document.hidden && watchIdRef.current !== null) {
        gapNextRef.current = true;
        setSegmentIdx((s) => s + 1);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const startWatch = useCallback(
    (token: string, cAt: string, sendCoords: boolean) => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        setStatusMsg('Geolocation watchPosition is not supported on this device.');
        return;
      }
      watchIdRef.current = navigator.geolocation.watchPosition(
        (pos) => {
          const isGap = gapNextRef.current;
          gapNextRef.current = false;
          const nextSample: JourneySampleItem = {
            time_utc: new Date(pos.timestamp || Date.now()).toISOString(),
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            accuracy_m: pos.coords.accuracy,
            // Preserve null when device does not report speed; convert m/s -> km/h ONCE at analysis boundary!
            speed_ms: pos.coords.speed === null || Number.isNaN(pos.coords.speed) ? null : pos.coords.speed,
            segment_index: segRef.current,
            paused: false,
            gap_before: isGap,
          };
          setSamples((prev) => {
            const updated = [...prev, nextSample];
            void persistDraft('recording', updated, token, segRef.current, cAt, sendCoords);
            return updated;
          });
        },
        (err) => {
          gapNextRef.current = true;
          setStatusMsg(err.code === 1 ? 'Location permission lost — watcher paused.' : 'GPS fix unavailable.');
          stopWatch();
          setState('paused');
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 },
      );
    },
    [persistDraft, stopWatch],
  );

  const handleStart = () => {
    if (!consented) return;
    const tok = makeTripToken();
    const cAt = new Date().toISOString();
    setTripToken(tok);
    setConsentedAt(cAt);
    setSamples([]);
    setSegmentIdx(0);
    gapNextRef.current = false;
    setStatusMsg('Recording foreground-only samples durably to local IndexedDB.');
    setState('recording');
    void persistDraft('recording', [], tok, 0, cAt, sendCoordsOptIn);
    startWatch(tok, cAt, sendCoordsOptIn);
  };

  const handlePause = () => {
    stopWatch();
    gapNextRef.current = true;
    const nextSeg = segmentIdx + 1;
    setSegmentIdx(nextSeg);
    setState('paused');
    if (consentedAt) void persistDraft('paused', samples, tripToken, nextSeg, consentedAt, sendCoordsOptIn);
    setStatusMsg('Paused — paused intervals are excluded and never bridged.');
  };

  const handleResume = () => {
    if (!consentedAt) return;
    setState('recording');
    void persistDraft('recording', samples, tripToken, segmentIdx, consentedAt, sendCoordsOptIn);
    startWatch(tripToken, consentedAt, sendCoordsOptIn);
  };

  const handleStop = () => {
    stopWatch();
    setState('review');
    if (consentedAt) void persistDraft('review', samples, tripToken, segmentIdx, consentedAt, sendCoordsOptIn);
    setStatusMsg('Review samples below. Summary-only transfer omits coordinates by default.');
  };

  const handleDiscard = async () => {
    stopWatch();
    await deleteJourneyRecord(draftIdRef.current).catch(() => {});
    setSamples([]);
    setState('idle');
    setStatusMsg('Draft discarded and all local samples deleted from IndexedDB.');
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const summaryOnly = !sendCoordsOptIn;
      const outboundSamples = samples.map((s) =>
        summaryOnly ? { ...s, lat: null, lon: null } : s,
      );
      const res = await apiPost<{ speed_known_count: number; summary: { median_kmh: number | null; summary_only?: boolean } }>(
        `/projects/${projectId}/journeys`,
        {
          trip_token: tripToken,
          consent_accepted: true,
          consent_purpose: 'Consented corridor speed observation (aggregate only, no driver tracking)',
          consent_version: 'rs2-consent-v1',
          consented_at: consentedAt ?? new Date().toISOString(),
          retention_days: 14,
          summary_only: summaryOnly,
          samples: outboundSamples,
        },
        // Use tripToken as stable X-Request-Id so retries never duplicate saved journeys!
        { requestId: tripToken },
      );
      await deleteJourneyRecord(draftIdRef.current).catch(() => {});
      setStatusMsg(
        `Saved consented ${summaryOnly ? 'summary-only' : 'opt-in coordinate'} journey ` +
        `(${res.speed_known_count} speed-known sample(s); median ${res.summary.median_kmh ?? 'unknown'} km/h).`,
      );
      setSamples([]);
      setState('idle');
      loadSaved();
    } catch (e) {
      setStatusMsg(
        `${e instanceof Error ? e.message : 'Failed to save journey.'} Local draft preserved safely for retry.`,
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    await apiDelete(`/projects/${projectId}/journeys/${id}`);
    loadSaved();
  };

  const knownSpeeds = samples.filter((s) => s.speed_ms !== null);

  return (
    <section className="card" style={{ marginTop: '1rem' }}>
      <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: '0.5rem' }}>
        <div>
          <h2 className="card__title" style={{ marginBottom: 0 }}>Consented phone journey recorder (foreground-only)</h2>
          <p className="muted" style={{ margin: 0, fontSize: '0.82rem' }}>
            Use a passenger or stationary operator. Separate from bus CSV, video, and traffic-wide claims. Retained 14 days max.
          </p>
        </div>
        <StatusBadge tone={state === 'recording' ? 'danger' : state === 'paused' || state === 'review' ? 'warning' : 'neutral'}>{state}</StatusBadge>
      </div>

      <label className="row-wrap" style={{ fontSize: '0.86rem', marginBottom: '0.45rem', cursor: 'pointer' }}>
        <input type="checkbox" checked={consented} onChange={(e) => setConsented(e.target.checked)} disabled={state !== 'idle'} />
        <span>I consent to record GPS speed samples for aggregate road-safety analysis (no driver ID, no public map).</span>
      </label>

      <label className="row-wrap" style={{ fontSize: '0.82rem', marginBottom: '0.75rem', cursor: 'pointer' }}>
        <input type="checkbox" checked={sendCoordsOptIn} onChange={(e) => setSendCoordsOptIn(e.target.checked)} />
        <span>Optional: include sample lat/lon in upload (unchecked = <strong>summary-only transfer</strong>, timestamps &amp; speed only).</span>
      </label>

      {statusMsg && <div className="notice notice--info">{statusMsg}</div>}

      <div className="row-wrap" style={{ marginBottom: '0.75rem' }}>
        {state === 'idle' && <button type="button" className="button button--primary button--small" disabled={!consented} onClick={handleStart}>Start</button>}
        {state === 'recording' && <button type="button" className="button button--secondary button--small" onClick={handlePause}>Pause</button>}
        {state === 'paused' && <button type="button" className="button button--sage button--small" onClick={handleResume}>Resume</button>}
        {(state === 'recording' || state === 'paused') && <button type="button" className="button button--primary button--small" onClick={handleStop}>Stop &amp; review</button>}
        {state === 'review' && (
          <>
            <button type="button" className="button button--sage button--small" disabled={saving} onClick={() => void handleSave()}>
              {saving ? 'Saving…' : sendCoordsOptIn ? 'Save reviewed journey (with coords)' : 'Save summary only'}
            </button>
            <button type="button" className="button button--sage button--small" disabled={!consented} onClick={handleResume}>Resume</button>
            <button type="button" className="button button--danger button--small" onClick={() => void handleDiscard()}>Discard</button>
          </>
        )}
        {(state === 'recording' || state === 'paused') && <button type="button" className="button button--danger button--small" onClick={() => void handleDiscard()}>Discard</button>}
      </div>

      {samples.length > 0 && (
        <p className="muted" style={{ fontSize: '0.84rem' }}>
          Stored locally: <strong>{samples.length}</strong> sample(s), <strong>{knownSpeeds.length}</strong> with reported speed (m/s converted to km/h once on save; null stays unknown).
        </p>
      )}

      {savedJourneys.length > 0 && (
        <div className="table-wrap" style={{ marginTop: '0.75rem' }}>
          <table className="table">
            <thead><tr><th>Samples</th><th>Known speed</th><th>Median</th><th>Mode</th><th>Gaps</th><th>Action</th></tr></thead>
            <tbody>
              {savedJourneys.map((j) => (
                <tr key={j.id}>
                  <td>{j.sample_count}</td>
                  <td>{j.speed_known_count}</td>
                  <td>{j.summary.median_kmh !== null ? `${j.summary.median_kmh.toFixed(1)} km/h` : 'unknown'}</td>
                  <td>{j.summary.summary_only === false ? 'coords opt-in' : 'summary-only'}</td>
                  <td>{j.gap_count}</td>
                  <td><button type="button" className="button button--small button--danger" onClick={() => void handleDelete(j.id)}>Delete</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
