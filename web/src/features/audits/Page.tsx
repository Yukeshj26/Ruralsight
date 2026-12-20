import { useCallback, useEffect, useState } from 'react';
import { ApiError, apiDelete, apiGet, apiPost, apiUpload } from '../../api/client';
import { useShell } from '../../app/Shell';
import type { ResultEnvelope } from '../../api/types';
import { StatusBadge } from '../../components/StatusBadge';
import { useI18n } from '../../i18n';
import {
  deleteAttachment,
  enqueueAtomicBundle,
  generateRequestId,
  isDurableStorageAvailable,
  listQueuedInspections,
  removeQueuedInspection,
  type QueuedInspection,
  type StoredAttachment,
} from '../../offline/db';
import {
  commitQueueImport,
  exportQueueAsJson,
  previewQueueImport,
  type QueueImportPreview,
} from '../../offline/sync';

interface Finding {
  id: string;
  site_id: string;
  subject: string;
  category: string;
  state: string;
  origin: string;
  night_status: string;
  reviewer_role: string | null;
  rejection_reason: string | null;
  revision: number;
}

interface HistoryEntry {
  id: string;
  from_state: string | null;
  to_state: string;
  actor_role: string;
  reason: string;
  created_at: string;
}

interface AuditRow {
  id: string;
  conditions: string;
  observer_role: string;
  observation_point: string;
  night_visibility: string;
  lat: number | null;
  lon: number | null;
  gps_accuracy_m: number | null;
  created_at: string;
}

interface UploadedMedia {
  id: string;
  audit_id: string;
  preview_url: string;
  mime_type: string;
  byte_size: number;
  warning: string;
}

const NEXT_STATES: Record<string, string[]> = {
  reported: ['confirmed', 'rejected'],
  confirmed: ['proposed', 'rejected', 'reopened'],
  proposed: ['approved', 'rejected', 'reopened'],
  approved: ['completed', 'reopened'],
  completed: ['checked', 'reopened'],
  checked: ['reopened'],
  reopened: ['confirmed', 'proposed', 'rejected'],
  rejected: ['reopened'],
};

const CHECKLIST_ITEMS: { key: string; en: string; ta: string }[] = [
  { key: 'visibility', en: 'Visibility / sight obstruction', ta: 'பார்வைத் தடைகள்' },
  { key: 'signs', en: 'Signage assessment', ta: 'எச்சரிக்கை பலகைகள்' },
  { key: 'crossing_access', en: 'Pedestrian safety / crossing', ta: 'பாதசாரி பாதுகாப்பு / கடப்பு' },
  { key: 'walking_space', en: 'Walking space / footpath', ta: 'நடைபாதை' },
  { key: 'drainage_shoulder', en: 'Road & shoulder condition', ta: 'சாலை / தோள்பட்டை நிலை' },
  { key: 'vegetation', en: 'Vegetation clearance', ta: 'செடி கொடி மறைப்பு' },
  { key: 'lane_markings', en: 'Lane & edge markings', ta: 'பாதை குறியீடுகள்' },
  { key: 'lighting', en: 'Street lighting', ta: 'தெரு விளக்கு' },
  { key: 'temporary_parking', en: 'Temporary parking / bus stop', ta: 'தற்காலிக நிறுத்தம்' },
];

const CHECKLIST_OPTS = ['not_assessed', 'present', 'defective', 'absent', 'yes', 'no', 'unknown', 'not_applicable'];

function defaultChecklist(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of CHECKLIST_ITEMS) out[item.key] = 'not_assessed';
  return out;
}

export function AuditsPage() {
  const { lang } = useI18n();
  const { activeProject, sites, activeSite, refreshSyncQueue, syncNow, auth } = useShell();
  const [findings, setFindings] = useState<Finding[]>([]);
  const [audits, setAudits] = useState<AuditRow[]>([]);
  const [queueItems, setQueueItems] = useState<QueuedInspection[]>([]);
  const [historyFinding, setHistoryFinding] = useState<{ id: string; subject: string; rows: HistoryEntry[] } | null>(null);

  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('visibility');
  const [direction, setDirection] = useState('inbound');
  const [conditions, setConditions] = useState('day');
  const [obsPoint, setObsPoint] = useState('');
  const [observedAt, setObservedAt] = useState(() => new Date().toISOString());
  const [role, setRole] = useState(() => auth.role ?? 'field_officer');
  const [notes, setNotes] = useState('');
  const [checklist, setChecklist] = useState<Record<string, string>>(defaultChecklist);
  const [lat, setLat] = useState('');
  const [lon, setLon] = useState('');
  const [gpsAcc, setGpsAcc] = useState('');
  const [gpsMsg, setGpsMsg] = useState<string | null>(null);
  const [pendingPhoto, setPendingPhoto] = useState<File | null>(null);

  const [packetJson, setPacketJson] = useState('');
  const [queuePreview, setQueuePreview] = useState<QueueImportPreview | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [uploadedMedia, setUploadedMedia] = useState<UploadedMedia[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (auth.role) setRole(auth.role);
  }, [auth.role]);

  const load = useCallback(async () => {
    if (!activeProject) return;
    try {
      const qs = activeSite ? `?site_id=${encodeURIComponent(activeSite.id)}` : '';
      const fRes = await apiGet<ResultEnvelope<Finding[]>>(`/projects/${activeProject.id}/findings${qs}`);
      setFindings(fRes.data);
      if (activeSite && !activeSite.id.startsWith('site_off_')) {
        const aRes = await apiGet<ResultEnvelope<AuditRow[]>>(`/projects/${activeProject.id}/sites/${activeSite.id}/audits`);
        setAudits(aRes.data);
      } else {
        setAudits([]);
      }
    } catch {
      /* offline: keep cached UI state */
    }
    try {
      const items = await listQueuedInspections({
        projectId: activeProject.id,
        projectMode: activeProject.mode,
        operatorKey: auth.operatorKey,
      });
      setQueueItems(items);
    } catch {
      setQueueItems([]);
    }
  }, [activeProject, activeSite, auth.operatorKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const captureGps = () => {
    setGpsMsg(null);
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setGpsMsg('GPS requires HTTPS or http://127.0.0.1. Enter coordinates manually.');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsMsg('Geolocation unavailable on this device. Enter coordinates manually.');
      return;
    }
    setGpsMsg('Requesting GPS fix…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(6));
        setLon(pos.coords.longitude.toFixed(6));
        setGpsAcc(pos.coords.accuracy.toFixed(1));
        setGpsMsg(`GPS captured (±${pos.coords.accuracy.toFixed(1)} m).`);
      },
      (e) => {
        setGpsMsg(
          e.code === 1
            ? 'GPS permission denied. Allow location access or enter coordinates manually.'
            : e.code === 2
              ? 'GPS position unavailable. Move outdoors or enter manually.'
              : 'GPS timed out. Retry or enter manually.',
        );
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
    );
  };

  const resetFormAfterSave = () => {
    setSubject('');
    setNotes('');
    setObservedAt(new Date().toISOString());
    setChecklist(defaultChecklist());
    // Clear selected photo immediately so it can NEVER attach to the next audit.
    setPendingPhoto(null);
  };

  const enqueueAuditAndOptionalPhoto = async (
    auditRequestId: string,
    payload: Record<string, unknown>,
    photoFile: File | null,
    resolvedAuditServerId?: string,
  ) => {
    if (!activeProject || !activeSite) return;
    if (!isDurableStorageAvailable()) {
      throw new Error('Durable IndexedDB storage is unavailable on this browser. Record was NOT saved to disk.');
    }
    const nowIso = new Date().toISOString();
    const bundle: QueuedInspection[] = [];
    let attachment: StoredAttachment | null = null;

    if (!resolvedAuditServerId) {
      bundle.push({
        requestId: auditRequestId,
        projectId: activeProject.id,
        projectMode: activeProject.mode,
        siteId: activeSite.id,
        siteCode: activeSite.code,
        entityType: 'audit',
        parentRequestId: activeSite.id.startsWith('site_off_') ? activeSite.id : undefined,
        operatorKey: auth.operatorKey,
        payload,
        createdAt: nowIso,
        status: 'pending',
      });
    }

    if (photoFile) {
      const mediaReqId = generateRequestId('med');
      const attId = `att_${mediaReqId}`;
      attachment = {
        id: attId,
        projectId: activeProject.id,
        parentRequestId: auditRequestId,
        operatorKey: auth.operatorKey,
        fileName: photoFile.name || 'field-photo.png',
        mimeType: photoFile.type || 'image/png',
        byteSize: photoFile.size,
        blob: photoFile,
        createdAt: nowIso,
      };
      bundle.push({
        requestId: mediaReqId,
        projectId: activeProject.id,
        projectMode: activeProject.mode,
        siteId: activeSite.id,
        siteCode: activeSite.code,
        entityType: 'media',
        parentRequestId: resolvedAuditServerId ? undefined : auditRequestId,
        attachmentId: attId,
        operatorKey: auth.operatorKey,
        payload: {
          audit_id: resolvedAuditServerId ?? null,
          attachment_id: attId,
          retention_days: 30,
          file_name: photoFile.name || 'field-photo.png',
        },
        createdAt: nowIso,
        status: 'pending',
      });
    }

    await enqueueAtomicBundle(bundle, attachment);
    await refreshSyncQueue();
  };

  const submitAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !activeSite) return;
    setMsg(null); setErr(null);

    const requestId = generateRequestId('aud');
    const photoToSave = pendingPhoto;
    const hasLat = lat.trim() !== '';
    const hasLon = lon.trim() !== '';
    if (hasLat !== hasLon) {
      setErr('Provide both latitude and longitude together.');
      return;
    }

    const payload: Record<string, unknown> = {
      direction,
      observer_role: role.trim() || 'field_officer',
      observed_at: observedAt || new Date().toISOString(),
      observation_point: obsPoint.trim() || 'Safe off-carriageway point',
      conditions,
      people_exposed: activeSite.users,
      checklist,
      night_visibility: conditions === 'day' || conditions === 'rain_day' ? 'unknown' : 'not_assessed',
      lat: hasLat ? Number(lat) : null,
      lon: hasLon ? Number(lon) : null,
      gps_accuracy_m: gpsAcc.trim() !== '' ? Number(gpsAcc) : null,
      location_source: hasLat ? 'device_gps_or_manual' : null,
      category,
      notes,
      origin: activeProject.mode === 'FIELD' ? 'measured' : 'simulated',
      source: 'mobile field inspection form',
      create_finding_subject: subject.trim() || undefined,
    };

    // If the active site itself only exists in the offline queue, queue atomically without a doomed network call.
    if (activeSite.id.startsWith('site_off_')) {
      try {
        await enqueueAuditAndOptionalPhoto(requestId, payload, photoToSave);
        resetFormAfterSave();
        setMsg(
          `Saved inspection${photoToSave ? ' + photo Blob' : ''} offline linked to pending site ${activeSite.code}. ` +
          'Will sync in order (site → audit → photo) once connected.',
        );
        void load();
      } catch (dbErr) {
        setErr(dbErr instanceof Error ? dbErr.message : 'Offline save failed — nothing lost from form.');
      }
      return;
    }

    try {
      const res = await apiPost<{ audit: AuditRow }>(
        `/projects/${activeProject.id}/sites/${activeSite.id}/audits`,
        payload,
        { requestId },
      );
      let photoOutcomeMsg = '';
      if (photoToSave && res.audit?.id) {
        const mediaReqId = generateRequestId('med');
        try {
          const fd = new FormData();
          fd.append('file', photoToSave);
          fd.append('retention_days', '30');
          const mRes = await apiUpload<UploadedMedia>(
            `/projects/${activeProject.id}/audits/${res.audit.id}/media`,
            fd,
            { requestId: mediaReqId },
          );
          setUploadedMedia((prev) => [mRes, ...prev]);
          photoOutcomeMsg = ' Photo validated, EXIF stripped, and saved as redacted preview.';
        } catch (photoErr) {
          // Keep photo pending separately without losing the already-saved audit!
          await enqueueAuditAndOptionalPhoto(requestId, payload, photoToSave, res.audit.id);
          photoOutcomeMsg = ` Photo upload failed (${photoErr instanceof Error ? photoErr.message : 'error'}) — photo kept safely in pending queue.`;
        }
      }
      resetFormAfterSave();
      setMsg(
        (conditions === 'day' || conditions === 'rain_day'
          ? 'Inspection saved to database. Night visibility remains "unknown" for daylight visits.'
          : 'Inspection saved to database.') + photoOutcomeMsg,
      );
      void load();
    } catch (error) {
      if (error instanceof ApiError && error.kind === 'unreachable') {
        try {
          await enqueueAuditAndOptionalPhoto(requestId, payload, photoToSave);
          resetFormAfterSave();
          setMsg(
            `Server unreachable — saved inspection${photoToSave ? ' and photo Blob atomically' : ''} in IndexedDB (ID ${requestId.slice(0, 12)}). ` +
            'Will auto-sync on reconnection without duplicates.',
          );
          void load();
        } catch (dbErr) {
          setErr(dbErr instanceof Error ? dbErr.message : 'Offline storage write failed.');
        }
      } else {
        setErr(error instanceof Error ? error.message : 'Failed to save inspection.');
      }
    }
  };

  const handleSyncQueue = async () => {
    setMsg(null); setErr(null);
    const res = await syncNow();
    setMsg(
      `Sync complete: ${res.synced} uploaded, ${res.failed} failed, ${res.conflicts} needs review, ${res.remaining} remaining.` +
      (res.authExpired ? ' Session expired — re-pair to continue.' : ''),
    );
    void load();
  };

  const handleDismissQueueItem = async (q: QueuedInspection) => {
    await removeQueuedInspection(q.requestId);
    if (q.attachmentId) await deleteAttachment(q.attachmentId);
    await refreshSyncQueue();
    void load();
  };

  const handleDeleteMedia = async (mediaId: string) => {
    if (!activeProject) return;
    try {
      await apiDelete(`/projects/${activeProject.id}/media/${mediaId}`);
      setUploadedMedia((prev) => prev.filter((m) => m.id !== mediaId));
      setMsg('Media deleted from local storage.');
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Delete failed.');
    }
  };

  const importPacketOrQueue = async () => {
    if (!activeProject || !packetJson.trim()) return;
    setMsg(null); setErr(null); setQueuePreview(null);
    try {
      const parsed = JSON.parse(packetJson) as Record<string, unknown>;
      if (parsed.schema_version === 'rs2-offline-queue-1') {
        const known = new Set<string>();
        for (const s of sites) { known.add(s.id); known.add(s.code); }
        const prev = await previewQueueImport(parsed, activeProject.id, known);
        setQueuePreview(prev);
        return;
      }
      const res = await apiPost<{ idempotent_replay: boolean; survey_id: string }>(
        `/projects/${activeProject.id}/audits/packets/commit`,
        { packet: parsed },
      );
      setMsg(res.idempotent_replay ? `Packet ${res.survey_id} already imported (no duplicate).` : `Imported offline packet ${res.survey_id}.`);
      setPacketJson('');
      void load();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Invalid JSON.');
    }
  };

  const handleCommitQueuePreview = async () => {
    if (!activeProject || !queuePreview) return;
    const res = await commitQueueImport(queuePreview, auth.operatorKey, activeProject.mode);
    await refreshSyncQueue();
    setMsg(
      `Queued ${res.queued} item(s) for sync (${res.skippedDuplicates} duplicate(s) skipped).` +
      (res.mediaExcluded > 0 ? ` ${res.mediaExcluded} media item(s) must be transferred separately (Blobs excluded from JSON).` : ''),
    );
    setQueuePreview(null);
    setPacketJson('');
    void load();
  };

  const reviewFinding = async (f: Finding, toState: string) => {
    if (!activeProject) return;
    setMsg(null); setErr(null);
    try {
      await apiPost(`/projects/${activeProject.id}/findings/${f.id}/review`, {
        to_state: toState,
        reviewer_role: auth.role ?? 'district_engineer',
        reason: actionReason || (toState === 'rejected' || toState === 'reopened' ? '' : `Moved to ${toState}`),
        expected_revision: f.revision,
      });
      setMsg(`Finding moved to "${toState}".`);
      setActionReason('');
      void load();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Review update failed.');
    }
  };

  const viewHistory = async (f: Finding) => {
    if (!activeProject) return;
    try {
      const res = await apiGet<ResultEnvelope<HistoryEntry[]>>(`/projects/${activeProject.id}/findings/${f.id}/history`);
      setHistoryFinding({ id: f.id, subject: f.subject, rows: res.data });
    } catch {
      setErr('Could not load finding history.');
    }
  };

  const pendingCount = queueItems.filter((q) => q.status === 'pending' || q.status === 'syncing' || q.status === 'failed').length;
  const reviewCount = queueItems.filter((q) => q.status === 'needs_review').length;

  return (
    <div className="page">
      <h1 className="page__title">
        Field <span className="title-accent">inspections</span>
      </h1>
      <p className="page__lead">
        {lang === 'ta'
          ? 'பாதுகாப்பான இடத்தில் இருந்தே கள ஆய்வுப் படிவத்தை நிரப்பவும். பகல் நேர ஆய்வில் இரவுப் பார்வை "unknown" என இருக்கும்.'
          : 'Mobile-first inspection capture with camera, GPS tagging, English/Tamil checklist, human verification, and atomic IndexedDB offline sync.'}
      </p>

      <div className="row-wrap" style={{ marginBottom: '1rem' }}>
        <a className="button button--sage button--small" href="/api/v1/field-form/download">
          Download standalone offline HTML form
        </a>
        {queueItems.length > 0 && (
          <>
            <button type="button" className="button button--primary button--small" onClick={() => void handleSyncQueue()}>
              Sync pending queue ({queueItems.length})
            </button>
            <button type="button" className="button button--secondary button--small" onClick={() => exportQueueAsJson(queueItems, activeProject?.id)}>
              Export pending JSON
            </button>
          </>
        )}
      </div>

      {msg && <div className="notice notice--success">{msg}</div>}
      {err && <div className="notice notice--error">{err}</div>}

      <div className="page__grid">
        <section className="card">
          <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: '0.5rem' }}>
            <h2 className="card__title" style={{ marginBottom: 0 }}>
              {lang === 'ta' ? 'கள ஆய்வுப் பதிவு' : `Record field audit (${activeSite?.code ?? 'select a site'})`}
            </h2>
            <button type="button" className="button button--sage button--small" onClick={captureGps}>
              {lang === 'ta' ? 'GPS பெறுக' : 'Tag GPS'}
            </button>
          </div>
          {gpsMsg && <div className="notice notice--info">{gpsMsg}</div>}

          <form className="form" onSubmit={submitAudit}>
            <div className="form__row">
              <div className="form__field">
                <label className="form__label" htmlFor="aud-role">{lang === 'ta' ? 'ஆய்வாளர் பொறுப்பு' : 'Observer role'}</label>
                <input id="aud-role" className="input" value={role} onChange={(e) => setRole(e.target.value)} readOnly={Boolean(auth.authenticated)} required />
              </div>
              <div className="form__field">
                <label className="form__label" htmlFor="aud-dir">{lang === 'ta' ? 'திசை' : 'Direction'}</label>
                <select id="aud-dir" className="select" value={direction} onChange={(e) => setDirection(e.target.value)}>
                  <option value="inbound">inbound</option>
                  <option value="outbound">outbound</option>
                </select>
              </div>
              <div className="form__field">
                <label className="form__label" htmlFor="aud-cond">{lang === 'ta' ? 'சூழ்நிலை' : 'Conditions'}</label>
                <select id="aud-cond" className="select" value={conditions} onChange={(e) => setConditions(e.target.value)}>
                  <option value="day">day (night stays unknown)</option>
                  <option value="rain_day">rain_day (night stays unknown)</option>
                  <option value="dusk">dusk</option>
                  <option value="night">night</option>
                  <option value="unknown">unknown</option>
                </select>
              </div>
            </div>

            <div className="form__row">
              <div className="form__field">
                <label className="form__label" htmlFor="aud-lat">Lat</label>
                <input id="aud-lat" type="number" step="any" className="input" value={lat} onChange={(e) => setLat(e.target.value)} placeholder="optional GPS" />
              </div>
              <div className="form__field">
                <label className="form__label" htmlFor="aud-lon">Lon</label>
                <input id="aud-lon" type="number" step="any" className="input" value={lon} onChange={(e) => setLon(e.target.value)} placeholder="optional GPS" />
              </div>
              <div className="form__field">
                <label className="form__label" htmlFor="aud-acc">Accuracy (±m)</label>
                <input id="aud-acc" type="number" step="0.1" min="0" className="input" value={gpsAcc} onChange={(e) => setGpsAcc(e.target.value)} />
              </div>
            </div>

            <div className="form__row">
              <div className="form__field">
                <label className="form__label" htmlFor="aud-time">{lang === 'ta' ? 'நேரம்' : 'Timestamp (auto)'}</label>
                <input id="aud-time" className="input mono" value={observedAt} onChange={(e) => setObservedAt(e.target.value)} required />
              </div>
              <div className="form__field">
                <label className="form__label" htmlFor="aud-point">{lang === 'ta' ? 'கவனிக்கும் இடம்' : 'Safe observation point'}</label>
                <input id="aud-point" className="input" value={obsPoint} onChange={(e) => setObsPoint(e.target.value)} placeholder="e.g. West shoulder off carriageway" required />
              </div>
            </div>

            <div className="form__row">
              <div className="form__field">
                <label className="form__label" htmlFor="aud-cat">Category</label>
                <select id="aud-cat" className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
                  <option value="visibility">visibility</option>
                  <option value="walking_access">walking_access</option>
                  <option value="signage">signage</option>
                  <option value="lighting">lighting</option>
                  <option value="road_surface">road_surface</option>
                </select>
              </div>
              <div className="form__field">
                <label className="form__label" htmlFor="aud-subj">{lang === 'ta' ? 'கண்டறிதல் சுருக்கம்' : 'Finding summary (optional)'}</label>
                <input id="aud-subj" className="input" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Overgrown hedge blocking right view" />
              </div>
            </div>

            <fieldset className="form__fieldset">
              <legend className="form__label" style={{ marginBottom: '0.4rem' }}>
                {lang === 'ta' ? 'உள்கட்டமைப்பு சரிபார்ப்பு பட்டியல்' : 'Road-safety checklist (English / தமிழ்)'}
              </legend>
              <div className="form__row">
                {CHECKLIST_ITEMS.map((item) => (
                  <div key={item.key} className="form__field">
                    <label className="form__label" style={{ fontSize: '0.8rem' }} htmlFor={`chk-${item.key}`}>
                      {lang === 'ta' ? item.ta : item.en}
                    </label>
                    <select
                      id={`chk-${item.key}`}
                      className="select"
                      style={{ minHeight: '2.3rem', fontSize: '0.84rem' }}
                      value={checklist[item.key] ?? 'not_assessed'}
                      onChange={(e) => setChecklist((prev) => ({ ...prev, [item.key]: e.target.value }))}
                    >
                      {CHECKLIST_OPTS.map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  </div>
                ))}
              </div>
            </fieldset>

            <div className="row-wrap">
              <label className="button button--secondary button--small" style={{ cursor: 'pointer' }}>
                {lang === 'ta' ? 'புகைப்படம் எடு' : 'Camera capture'}
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  hidden
                  onChange={(e) => setPendingPhoto(e.target.files?.[0] ?? null)}
                />
              </label>
              <label className="button button--secondary button--small" style={{ cursor: 'pointer' }}>
                {lang === 'ta' ? 'படம் பதிவேற்று' : 'Upload photo'}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  aria-label="Upload inspection photo"
                  hidden
                  onChange={(e) => setPendingPhoto(e.target.files?.[0] ?? null)}
                />
              </label>
              {pendingPhoto && (
                <>
                  <StatusBadge tone="info">{pendingPhoto.name} (EXIF stripped on upload)</StatusBadge>
                  <button type="button" className="button button--ghost button--small" onClick={() => setPendingPhoto(null)}>Remove photo</button>
                </>
              )}
            </div>

            <div className="form__field">
              <label className="form__label" htmlFor="aud-notes">{lang === 'ta' ? 'குறிப்புகள் & நிச்சயமற்ற தன்மை' : 'Notes & uncertainty'}</label>
              <textarea id="aud-notes" className="textarea" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>

            <button type="submit" className="button button--primary" disabled={!activeSite}>
              {activeSite ? (lang === 'ta' ? 'ஆய்வைச் சேமி' : 'Save inspection (online or offline queue)') : 'Create/select a site first'}
            </button>
          </form>
        </section>

        <section className="card card--sand">
          <h2 className="card__title">Offline queue &amp; packet import</h2>
          <p className="card__subtitle">
            Pending: <strong>{pendingCount}</strong> · Needs review: <strong>{reviewCount}</strong> · Committed audits on site: <strong>{audits.length}</strong>
          </p>
          {queueItems.length > 0 && (
            <ul className="plain-list stack" style={{ gap: '0.4rem', marginBottom: '0.75rem' }}>
              {queueItems.map((q) => (
                <li key={q.requestId} style={{ background: '#fff', padding: '0.5rem 0.75rem', borderRadius: '12px', border: '1px solid var(--color-border)', fontSize: '0.82rem' }}>
                  <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                    <span>
                      <strong>{q.entityType ?? 'audit'}</strong> · {q.siteCode} · <span className="mono">{q.requestId.slice(0, 12)}</span>
                    </span>
                    <StatusBadge tone={q.status === 'failed' || q.status === 'needs_review' ? 'danger' : 'warning'}>{q.status}</StatusBadge>
                  </div>
                  {q.lastError && <div className="muted" style={{ marginTop: '0.2rem' }}>{q.lastError}</div>}
                  {q.status === 'needs_review' && (
                    <button type="button" className="button button--danger button--small" style={{ marginTop: '0.35rem' }} onClick={() => void handleDismissQueueItem(q)}>
                      Discard invalid item
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          <div className="form">
            <textarea
              className="textarea mono"
              aria-label="Offline packet JSON"
              placeholder='Paste rs2-field-packet-1 or rs2-offline-queue-1 JSON'
              value={packetJson}
              onChange={(e) => { setPacketJson(e.target.value); setQueuePreview(null); }}
            />
            <button type="button" className="button button--secondary" onClick={() => void importPacketOrQueue()}>Preview / import JSON</button>
          </div>
          {queuePreview && (
            <div className="notice notice--info" style={{ marginTop: '0.6rem' }}>
              <div>Queue preview: <strong>{queuePreview.valid_items.length}</strong> valid, <strong>{queuePreview.skipped_duplicates}</strong> duplicate(s) skipped, <strong>{queuePreview.media_items_count}</strong> photo(s) must transfer separately.</div>
              {queuePreview.errors.length > 0 && (
                <ul style={{ margin: '0.3rem 0', paddingLeft: '1.2rem' }}>
                  {queuePreview.errors.slice(0, 5).map((e, i) => <li key={i}>{e}</li>)}
                </ul>
              )}
              {queuePreview.valid_items.length > 0 && (
                <button type="button" className="button button--primary button--small" onClick={() => void handleCommitQueuePreview()}>
                  Queue {queuePreview.valid_items.length} validated item(s)
                </button>
              )}
            </div>
          )}

          {audits.length > 0 && (
            <div style={{ marginTop: '1rem' }}>
              <h3 style={{ fontSize: '0.96rem' }}>Recent committed site audits ({audits.length})</h3>
              <ul className="plain-list stack" style={{ gap: '0.4rem', marginBottom: '0.75rem' }}>
                {audits.slice(0, 5).map((a) => (
                  <li key={a.id} style={{ background: '#fff', padding: '0.5rem 0.75rem', borderRadius: '12px', border: '1px solid var(--color-border)', fontSize: '0.8rem' }}>
                    <strong>{a.conditions}</strong> · night: {a.night_visibility} · {a.observer_role}
                    {a.lat !== null && a.lon !== null && ` · GPS ${a.lat.toFixed(5)}, ${a.lon.toFixed(5)}${a.gps_accuracy_m ? ` (±${a.gps_accuracy_m}m)` : ''}`}
                  </li>
                ))}
              </ul>
              {uploadedMedia.map((m) => (
                <div key={m.id} className="row-wrap" style={{ marginTop: '0.5rem', background: '#fff', padding: '0.5rem', borderRadius: '12px', border: '1px solid var(--color-border)' }}>
                  <img src={m.preview_url} alt="Redacted blurred preview" style={{ width: '4.5rem', height: '3.2rem', objectFit: 'cover', borderRadius: '8px' }} />
                  <div style={{ flex: 1, fontSize: '0.78rem' }}>Redacted preview ({Math.round(m.byte_size / 1024)} KB)</div>
                  <button type="button" className="button button--small button--danger" onClick={() => void handleDeleteMedia(m.id)}>Delete</button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <section className="card" style={{ marginTop: '1rem' }}>
        <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: '0.75rem' }}>
          <h2 className="card__title" style={{ marginBottom: 0 }}>Findings review lifecycle (human verification)</h2>
          <input
            className="input"
            style={{ width: '19rem', minHeight: '2.2rem', fontSize: '0.84rem' }}
            placeholder="Reason (required for reject / reopen)"
            value={actionReason}
            onChange={(e) => setActionReason(e.target.value)}
          />
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Subject</th><th>State</th><th>Origin / Night</th><th>Actions</th></tr></thead>
            <tbody>
              {findings.length === 0 ? (
                <tr><td colSpan={4} className="muted">No findings recorded for this site yet.</td></tr>
              ) : findings.map((f) => (
                <tr key={f.id}>
                  <td>
                    <strong>{f.subject}</strong>
                    {f.rejection_reason && <div className="muted" style={{ fontSize: '0.8rem' }}>Rejected: {f.rejection_reason}</div>}
                  </td>
                  <td><StatusBadge tone={f.state === 'confirmed' || f.state === 'checked' ? 'success' : f.state === 'rejected' ? 'danger' : 'warning'}>{f.state}</StatusBadge></td>
                  <td><StatusBadge tone={f.origin === 'simulated' ? 'demo' : 'info'}>{f.origin}</StatusBadge> · night: {f.night_status}</td>
                  <td>
                    <div className="row-wrap">
                      {(NEXT_STATES[f.state] ?? []).map((ns) => (
                        <button
                          key={ns}
                          type="button"
                          className={`button button--small ${ns === 'rejected' ? 'button--danger' : ns === 'confirmed' || ns === 'approved' || ns === 'checked' ? 'button--sage' : 'button--secondary'}`}
                          onClick={() => void reviewFinding(f, ns)}
                        >
                          {ns}
                        </button>
                      ))}
                      <button type="button" className="button button--small button--ghost" onClick={() => void viewHistory(f)}>History</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {historyFinding && (
        <section className="card card--sand" style={{ marginTop: '1rem' }}>
          <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
            <h2 className="card__title" style={{ marginBottom: 0 }}>Immutable history: {historyFinding.subject}</h2>
            <button type="button" className="button button--small button--secondary" onClick={() => setHistoryFinding(null)}>Close</button>
          </div>
          <ul className="plain-list stack" style={{ gap: '0.4rem', marginTop: '0.75rem' }}>
            {historyFinding.rows.map((h) => (
              <li key={h.id} style={{ background: '#fff', padding: '0.55rem 0.8rem', borderRadius: '12px', border: '1px solid var(--color-border)', fontSize: '0.86rem' }}>
                <strong>{h.from_state ?? 'new'} → {h.to_state}</strong> · {h.actor_role} · <span className="muted">{h.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
