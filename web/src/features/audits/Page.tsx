import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, apiDelete, apiGet, apiPost, apiUpload } from '../../api/client';
import type { ResultEnvelope } from '../../api/types';
import { useShell } from '../../app/Shell';
import { EmptyState } from '../../components/EmptyState';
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

const ISSUES: { key: string; category: string; en: string; ta: string; checklistKey: string }[] = [
  { key: 'visibility', category: 'visibility', en: 'Poor visibility', ta: 'குறைந்த பார்வை', checklistKey: 'visibility' },
  { key: 'road_surface', category: 'road_surface', en: 'Damaged road', ta: 'சேதமடைந்த சாலை', checklistKey: 'drainage_shoulder' },
  { key: 'signage', category: 'signage', en: 'Missing sign', ta: 'பலகை இல்லை', checklistKey: 'signs' },
  { key: 'crossing', category: 'walking_access', en: 'Unsafe crossing', ta: 'ஆபத்தான கடப்பு', checklistKey: 'crossing_access' },
  { key: 'obstruction', category: 'visibility', en: 'Roadside obstruction', ta: 'சாலையோர தடை', checklistKey: 'vegetation' },
  { key: 'lighting', category: 'lighting', en: 'Poor lighting', ta: 'குறைந்த வெளிச்சம்', checklistKey: 'lighting' },
  { key: 'other', category: 'other', en: 'Other', ta: 'மற்றவை', checklistKey: 'temporary_parking' },
];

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
  { key: 'signs', en: 'Signage', ta: 'எச்சரிக்கை பலகைகள்' },
  { key: 'crossing_access', en: 'Pedestrian crossing', ta: 'பாதசாரி கடப்பு' },
  { key: 'walking_space', en: 'Footpath / walking space', ta: 'நடைபாதை' },
  { key: 'drainage_shoulder', en: 'Road & shoulder condition', ta: 'சாலை / தோள்பட்டை' },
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
  const { lang, t } = useI18n();
  const { activeProject, sites, activeSite, selectSite, refreshSyncQueue, syncNow, auth } = useShell();

  const [step, setStep] = useState(1);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [findings, setFindings] = useState<Finding[]>([]);
  const [audits, setAudits] = useState<AuditRow[]>([]);
  const [queueItems, setQueueItems] = useState<QueuedInspection[]>([]);
  const [historyFinding, setHistoryFinding] = useState<{ id: string; subject: string; rows: HistoryEntry[] } | null>(null);

  const [selectedIssue, setSelectedIssue] = useState(ISSUES[0]!);
  const [subject, setSubject] = useState('');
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
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);

  const [packetJson, setPacketJson] = useState('');
  const [queuePreview, setQueuePreview] = useState<QueueImportPreview | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [uploadedMedia, setUploadedMedia] = useState<UploadedMedia[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (auth.role) setRole(auth.role);
  }, [auth.role]);

  useEffect(() => {
    if (!pendingPhoto) {
      setPhotoPreviewUrl(null);
      return;
    }
    let url: string | null = null;
    try {
      if (typeof URL.createObjectURL === 'function') {
        url = URL.createObjectURL(pendingPhoto);
        setPhotoPreviewUrl(url);
      }
    } catch {
      setPhotoPreviewUrl(null);
    }
    return () => {
      if (url && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
    };
  }, [pendingPhoto]);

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
      /* offline */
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
      setGpsMsg('GPS requires HTTPS or http://127.0.0.1.');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsMsg('Location unavailable on this device.');
      return;
    }
    setGpsMsg('Finding location…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(6));
        setLon(pos.coords.longitude.toFixed(6));
        setGpsAcc(pos.coords.accuracy.toFixed(1));
        setGpsMsg(
          pos.coords.accuracy > 20
            ? `Location accuracy is low (±${pos.coords.accuracy.toFixed(0)} m).`
            : `Location captured (±${pos.coords.accuracy.toFixed(0)} m).`,
        );
      },
      (e) => {
        setGpsMsg(
          e.code === 1
            ? 'Location permission denied.'
            : e.code === 2
              ? 'Position unavailable. Move outdoors or continue without GPS.'
              : 'Location timed out. Retry or continue without GPS.',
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
      throw new Error('Offline storage is unavailable on this browser.');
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

  const submitAudit = async () => {
    if (!activeProject || !activeSite) return;
    setMsg(null);
    setErr(null);

    const hasLat = lat.trim() !== '';
    const hasLon = lon.trim() !== '';
    if (hasLat !== hasLon) {
      setErr('Provide both latitude and longitude together.');
      return;
    }

    setSaving(true);
    const requestId = generateRequestId('aud');
    const photoToSave = pendingPhoto;
    const summary = subject.trim() || (lang === 'ta' ? selectedIssue.ta : selectedIssue.en);
    const mergedChecklist = {
      ...checklist,
      [selectedIssue.checklistKey]:
        checklist[selectedIssue.checklistKey] === 'not_assessed' ? 'defective' : checklist[selectedIssue.checklistKey]!,
    };

    const payload: Record<string, unknown> = {
      direction,
      observer_role: role.trim() || 'field_officer',
      observed_at: observedAt || new Date().toISOString(),
      observation_point: obsPoint.trim() || 'Safe off-carriageway point',
      conditions,
      people_exposed: activeSite.users,
      checklist: mergedChecklist,
      night_visibility: conditions === 'day' || conditions === 'rain_day' ? 'unknown' : 'not_assessed',
      lat: hasLat ? Number(lat) : null,
      lon: hasLon ? Number(lon) : null,
      gps_accuracy_m: gpsAcc.trim() !== '' ? Number(gpsAcc) : null,
      location_source: hasLat ? 'device_gps_or_manual' : null,
      category: selectedIssue.category,
      notes,
      origin: activeProject.mode === 'FIELD' ? 'measured' : 'simulated',
      source: 'mobile field inspection form',
      create_finding_subject: summary,
    };

    try {
      if (activeSite.id.startsWith('site_off_')) {
        await enqueueAuditAndOptionalPhoto(requestId, payload, photoToSave);
        resetFormAfterSave();
        setSavedBanner('Saved offline. Will sync automatically when connected.');
        void load();
        return;
      }

      const res = await apiPost<{ audit: AuditRow }>(
        `/projects/${activeProject.id}/sites/${activeSite.id}/audits`,
        payload,
        { requestId },
      );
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
        } catch {
          await enqueueAuditAndOptionalPhoto(requestId, payload, photoToSave, res.audit.id);
          resetFormAfterSave();
          setSavedBanner('Inspection saved. Photo queued offline for retry.');
          void load();
          return;
        }
      }
      resetFormAfterSave();
      setSavedBanner(
        conditions === 'day' || conditions === 'rain_day'
          ? 'Saved successfully. Night visibility remains unknown for daytime visits.'
          : 'Saved successfully.',
      );
      void load();
    } catch (error) {
      if (error instanceof ApiError && error.kind === 'unreachable') {
        try {
          await enqueueAuditAndOptionalPhoto(requestId, payload, photoToSave);
          resetFormAfterSave();
          setSavedBanner('Saved offline. Will sync automatically when connected.');
          void load();
        } catch (dbErr) {
          setErr(dbErr instanceof Error ? dbErr.message : 'Could not save offline.');
        }
      } else {
        setErr(error instanceof Error ? error.message : 'Could not save inspection.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSyncQueue = async () => {
    setMsg(null);
    setErr(null);
    const res = await syncNow();
    setMsg(res.remaining === 0 ? 'All pending items synced.' : `${res.synced} synced, ${res.remaining} remaining.`);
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
      setMsg('Photo deleted.');
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Delete failed.');
    }
  };

  const importPacketOrQueue = async () => {
    if (!activeProject || !packetJson.trim()) return;
    setMsg(null);
    setErr(null);
    setQueuePreview(null);
    try {
      const parsed = JSON.parse(packetJson) as Record<string, unknown>;
      if (parsed.schema_version === 'rs2-offline-queue-1') {
        const known = new Set<string>();
        for (const s of sites) {
          known.add(s.id);
          known.add(s.code);
        }
        setQueuePreview(await previewQueueImport(parsed, activeProject.id, known));
        return;
      }
      const res = await apiPost<{ idempotent_replay: boolean; survey_id: string }>(
        `/projects/${activeProject.id}/audits/packets/commit`,
        { packet: parsed },
      );
      setMsg(res.idempotent_replay ? 'Already imported.' : 'Imported inspection packet.');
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
    setMsg(`Queued ${res.queued} item(s).`);
    setQueuePreview(null);
    setPacketJson('');
    void load();
  };

  const reviewFinding = async (f: Finding, toState: string) => {
    if (!activeProject) return;
    setMsg(null);
    setErr(null);
    try {
      await apiPost(`/projects/${activeProject.id}/findings/${f.id}/review`, {
        to_state: toState,
        reviewer_role: auth.role ?? 'district_engineer',
        reason: actionReason || (toState === 'rejected' || toState === 'reopened' ? '' : `Moved to ${toState}`),
        expected_revision: f.revision,
      });
      setMsg(`Updated to ${toState}.`);
      setActionReason('');
      void load();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Update failed.');
    }
  };

  const viewHistory = async (f: Finding) => {
    if (!activeProject) return;
    try {
      const res = await apiGet<ResultEnvelope<HistoryEntry[]>>(`/projects/${activeProject.id}/findings/${f.id}/history`);
      setHistoryFinding({ id: f.id, subject: f.subject, rows: res.data });
    } catch {
      setErr('Could not load history.');
    }
  };

  if (!activeProject) {
    return (
      <div className="page page--narrow">
        <h1 className="page__title">{t('nav.inspect')}</h1>
        <EmptyState
          title="No projects available"
          body="Create a project to record inspections."
          action={<Link className="button button--primary" to="/settings">Create a project</Link>}
        />
      </div>
    );
  }

  if (savedBanner) {
    return (
      <div className="page page--narrow stack">
        <section className="card" style={{ textAlign: 'center', padding: '2.5rem 1.5rem' }}>
          <h1 className="page__title" style={{ marginBottom: '0.5rem' }}>
            {lang === 'ta' ? 'பதிவு சேமிக்கப்பட்டது' : 'Inspection saved'}
          </h1>
          <p className="muted">{savedBanner}</p>
          <div className="row-wrap" style={{ justifyContent: 'center', marginTop: '1.25rem' }}>
            <button
              type="button"
              className="button button--primary"
              onClick={() => {
                setSavedBanner(null);
                setStep(1);
              }}
            >
              {lang === 'ta' ? 'புதிய ஆய்வு' : 'New inspection'}
            </button>
            <Link className="button button--secondary" to="/">
              {t('nav.home')}
            </Link>
          </div>
        </section>
      </div>
    );
  }

  const STEP_LABELS = lang === 'ta'
    ? ['இடம்', 'புகைப்படம்', 'பிரச்சினை', 'குறிப்புகள்', 'சேமி']
    : ['Location', 'Photo', 'Issue', 'Observations', 'Review'];

  return (
    <div className="page page--narrow stack">
      <div>
        <h1 className="page__title" style={{ marginBottom: '0.25rem' }}>
          {lang === 'ta' ? 'கள ஆய்வு' : 'Inspect'}
        </h1>
        <p className="muted" style={{ margin: 0, fontSize: '0.9rem' }}>
          Step {step} of 5 · {STEP_LABELS[step - 1]}
        </p>
      </div>

      <div className="stepper" aria-hidden="true">
        {[1, 2, 3, 4, 5].map((n) => (
          <span key={n} className={`stepper__dot${n <= step ? ' stepper__dot--active' : ''}`} />
        ))}
      </div>

      {err && <div className="notice notice--error" role="alert">{err}</div>}
      {msg && <div className="notice notice--success" role="status">{msg}</div>}

      <section className="card">
        {step === 1 && (
          <div className="form">
            <h2 className="card__title" style={{ marginBottom: 0 }}>
              {lang === 'ta' ? 'இடத்தைத் தேர்ந்தெடுக்கவும்' : 'Select or capture location'}
            </h2>
            {sites.length > 0 ? (
              <div className="form__field">
                <label className="form__label" htmlFor="wiz-site">{t('common.site')}</label>
                <select
                  id="wiz-site"
                  className="select"
                  value={activeSite?.id ?? ''}
                  onChange={(e) => selectSite(e.target.value)}
                >
                  {sites.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
            ) : (
              <EmptyState
                title="No locations yet"
                body="Add a location on the Map first."
                action={<Link className="button button--secondary button--small" to="/map">Open Map</Link>}
              />
            )}

            <div className="row-wrap">
              <button type="button" className="button button--secondary button--small" onClick={captureGps}>
                {lang === 'ta' ? 'GPS பெறுக' : 'Use current GPS'}
              </button>
              {lat && lon && <StatusBadge tone="success">{lat}, {lon}</StatusBadge>}
            </div>
            {gpsMsg && <p className="muted" style={{ margin: 0, fontSize: '0.86rem' }}>{gpsMsg}</p>}

            <div className="form__actions" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="button button--primary" disabled={!activeSite} onClick={() => setStep(2)}>
                {t('common.next')}
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="form">
            <h2 className="card__title" style={{ marginBottom: 0 }}>
              {lang === 'ta' ? 'புகைப்படம் சேர்க்கவும்' : 'Add a photograph'}
            </h2>
            <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>
              Optional. Stand safely off the road before taking photos.
            </p>
            <div className="row-wrap">
              <label className="button button--primary" style={{ cursor: 'pointer' }}>
                {lang === 'ta' ? 'புகைப்படம் எடு' : 'Take photo'}
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  hidden
                  onChange={(e) => setPendingPhoto(e.target.files?.[0] ?? null)}
                />
              </label>
              <label className="button button--secondary" style={{ cursor: 'pointer' }}>
                {lang === 'ta' ? 'படம் பதிவேற்று' : 'Upload image'}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  aria-label="Upload inspection photo"
                  hidden
                  onChange={(e) => setPendingPhoto(e.target.files?.[0] ?? null)}
                />
              </label>
            </div>

            {pendingPhoto && (
              <div className="stack" style={{ gap: '0.5rem' }}>
                {photoPreviewUrl && (
                  <img
                    src={photoPreviewUrl}
                    alt="Selected inspection preview"
                    style={{ maxWidth: '100%', maxHeight: '16rem', borderRadius: '12px', objectFit: 'cover', border: '1px solid var(--color-border)' }}
                  />
                )}
                <div className="row-wrap">
                  <span className="muted" style={{ fontSize: '0.84rem' }}>{pendingPhoto.name}</span>
                  <button type="button" className="button button--ghost button--small" onClick={() => setPendingPhoto(null)}>
                    Remove
                  </button>
                </div>
              </div>
            )}

            <div className="form__actions" style={{ justifyContent: 'space-between' }}>
              <button type="button" className="button button--ghost" onClick={() => setStep(1)}>
                {t('common.back')}
              </button>
              <button type="button" className="button button--primary" onClick={() => setStep(3)}>
                {t('common.next')}
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="form">
            <h2 className="card__title" style={{ marginBottom: 0 }}>
              {lang === 'ta' ? 'கண்டறிந்த பிரச்சினை' : 'What did you observe?'}
            </h2>
            <div className="issue-grid">
              {ISSUES.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  className="issue-chip"
                  aria-pressed={selectedIssue.key === item.key}
                  onClick={() => setSelectedIssue(item)}
                >
                  {lang === 'ta' ? item.ta : item.en}
                </button>
              ))}
            </div>
            <div className="form__actions" style={{ justifyContent: 'space-between' }}>
              <button type="button" className="button button--ghost" onClick={() => setStep(2)}>
                {t('common.back')}
              </button>
              <button type="button" className="button button--primary" onClick={() => setStep(4)}>
                {t('common.next')}
              </button>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="form">
            <h2 className="card__title" style={{ marginBottom: 0 }}>
              {lang === 'ta' ? 'குறிப்புகள்' : 'Add observations'}
            </h2>
            <div className="form__field">
              <label className="form__label" htmlFor="wiz-subj">
                {lang === 'ta' ? 'சுருக்கம்' : 'Short summary'}
              </label>
              <input
                id="wiz-subj"
                className="input"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder={lang === 'ta' ? selectedIssue.ta : `e.g. ${selectedIssue.en} near crossing`}
              />
            </div>
            <div className="form__field">
              <label className="form__label" htmlFor="wiz-notes">
                {lang === 'ta' ? 'கூடுதல் குறிப்புகள்' : 'Observations'}
              </label>
              <textarea
                id="wiz-notes"
                className="textarea"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Describe what is affected and any uncertainty."
              />
            </div>

            <details className="disclosure">
              <summary className="disclosure__summary">Additional details</summary>
              <div className="disclosure__body form">
                <div className="form__row">
                  <div className="form__field">
                    <label className="form__label" htmlFor="aud-cond">Conditions</label>
                    <select id="aud-cond" className="select" value={conditions} onChange={(e) => setConditions(e.target.value)}>
                      <option value="day">Daylight</option>
                      <option value="rain_day">Rain (day)</option>
                      <option value="dusk">Dusk</option>
                      <option value="night">Night</option>
                      <option value="unknown">Unknown</option>
                    </select>
                  </div>
                  <div className="form__field">
                    <label className="form__label" htmlFor="aud-dir">Direction</label>
                    <select id="aud-dir" className="select" value={direction} onChange={(e) => setDirection(e.target.value)}>
                      <option value="inbound">Inbound</option>
                      <option value="outbound">Outbound</option>
                    </select>
                  </div>
                </div>
                <div className="form__row">
                  <div className="form__field">
                    <label className="form__label" htmlFor="aud-role">Observer role</label>
                    <input id="aud-role" className="input" value={role} onChange={(e) => setRole(e.target.value)} readOnly={Boolean(auth.authenticated)} />
                  </div>
                  <div className="form__field">
                    <label className="form__label" htmlFor="aud-point">Observation point</label>
                    <input id="aud-point" className="input" value={obsPoint} onChange={(e) => setObsPoint(e.target.value)} placeholder="Off-carriageway point" />
                  </div>
                </div>
                <div className="form__row">
                  <div className="form__field">
                    <label className="form__label" htmlFor="aud-lat">Latitude</label>
                    <input id="aud-lat" type="number" step="any" className="input" value={lat} onChange={(e) => setLat(e.target.value)} />
                  </div>
                  <div className="form__field">
                    <label className="form__label" htmlFor="aud-lon">Longitude</label>
                    <input id="aud-lon" type="number" step="any" className="input" value={lon} onChange={(e) => setLon(e.target.value)} />
                  </div>
                </div>
                <div className="form__row">
                  {CHECKLIST_ITEMS.map((item) => (
                    <div key={item.key} className="form__field">
                      <label className="form__label" style={{ fontSize: '0.8rem' }} htmlFor={`chk-${item.key}`}>
                        {lang === 'ta' ? item.ta : item.en}
                      </label>
                      <select
                        id={`chk-${item.key}`}
                        className="select"
                        style={{ minHeight: '2.25rem', fontSize: '0.84rem' }}
                        value={checklist[item.key] ?? 'not_assessed'}
                        onChange={(e) => setChecklist((prev) => ({ ...prev, [item.key]: e.target.value }))}
                      >
                        {CHECKLIST_OPTS.map((o) => <option key={o} value={o}>{o}</option>)}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            </details>

            <div className="form__actions" style={{ justifyContent: 'space-between' }}>
              <button type="button" className="button button--ghost" onClick={() => setStep(3)}>
                {t('common.back')}
              </button>
              <button type="button" className="button button--primary" onClick={() => setStep(5)}>
                {t('common.next')}
              </button>
            </div>
          </div>
        )}

        {step === 5 && (
          <div className="form">
            <h2 className="card__title" style={{ marginBottom: 0 }}>
              {lang === 'ta' ? 'சரிபார்த்துச் சேமிக்கவும்' : 'Review and save'}
            </h2>
            <dl className="details">
              <div><dt>Location</dt><dd><strong>{activeSite?.name ?? '—'}</strong>{lat && lon ? ` (${lat}, ${lon})` : ''}</dd></div>
              <div><dt>Issue</dt><dd>{subject.trim() || (lang === 'ta' ? selectedIssue.ta : selectedIssue.en)}</dd></div>
              <div><dt>Photo</dt><dd>{pendingPhoto ? pendingPhoto.name : 'None'}</dd></div>
              <div><dt>Conditions</dt><dd>{conditions === 'day' || conditions === 'rain_day' ? `${conditions} (night visibility stays unknown)` : conditions}</dd></div>
              {notes.trim() && <div><dt>Notes</dt><dd>{notes}</dd></div>}
            </dl>
            <div className="form__actions" style={{ justifyContent: 'space-between' }}>
              <button type="button" className="button button--ghost" onClick={() => setStep(4)}>
                {t('common.back')}
              </button>
              <button type="button" className="button button--primary" disabled={saving || !activeSite} onClick={() => void submitAudit()}>
                {saving ? 'Saving…' : 'Save inspection'}
              </button>
            </div>
          </div>
        )}
      </section>

      <details className="disclosure">
        <summary className="disclosure__summary">
          Saved inspections &amp; review ({findings.length})
          {queueItems.length > 0 ? ` · ${queueItems.length} pending` : ''}
        </summary>
        <div className="disclosure__body stack">
          {queueItems.length > 0 && (
            <div className="stack" style={{ gap: '0.5rem' }}>
              <div className="row-wrap">
                <button type="button" className="button button--primary button--small" onClick={() => void handleSyncQueue()}>
                  Sync pending ({queueItems.length})
                </button>
                <button type="button" className="button button--secondary button--small" onClick={() => exportQueueAsJson(queueItems, activeProject.id)}>
                  Export JSON
                </button>
              </div>
              {queueItems.map((q) => (
                <div key={q.requestId} className="row-wrap" style={{ justifyContent: 'space-between', fontSize: '0.84rem', borderBottom: '1px solid var(--color-border)', paddingBottom: '0.4rem' }}>
                  <span>{q.entityType ?? 'audit'} · {q.siteCode}</span>
                  <div className="row-wrap">
                    <StatusBadge tone={q.status === 'failed' || q.status === 'needs_review' ? 'danger' : 'warning'}>{q.status}</StatusBadge>
                    {q.status === 'needs_review' && (
                      <button type="button" className="button button--danger button--small" onClick={() => void handleDismissQueueItem(q)}>
                        Discard
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {uploadedMedia.map((m) => (
            <div key={m.id} className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <img src={m.preview_url} alt="Inspection preview" style={{ width: '4rem', height: '3rem', objectFit: 'cover', borderRadius: '8px' }} />
              <button type="button" className="button button--small button--danger" onClick={() => void handleDeleteMedia(m.id)}>Delete</button>
            </div>
          ))}

          {audits.length > 0 && (
            <p className="muted" style={{ fontSize: '0.84rem', margin: 0 }}>
              {audits.length} recorded visit(s) at {activeSite?.name}.
            </p>
          )}

          <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
            <input
              className="input"
              style={{ flex: 1, minHeight: '2.2rem', fontSize: '0.84rem' }}
              placeholder="Reason (required for reject / reopen)"
              value={actionReason}
              onChange={(e) => setActionReason(e.target.value)}
            />
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Finding</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                {findings.length === 0 ? (
                  <tr><td colSpan={3} className="muted">No inspections yet.</td></tr>
                ) : findings.map((f) => (
                  <tr key={f.id}>
                    <td>
                      <strong>{f.subject}</strong>
                      {f.rejection_reason && <div className="muted" style={{ fontSize: '0.8rem' }}>{f.rejection_reason}</div>}
                    </td>
                    <td><StatusBadge tone={f.state === 'confirmed' || f.state === 'checked' ? 'success' : f.state === 'rejected' ? 'danger' : 'warning'}>{f.state}</StatusBadge></td>
                    <td>
                      <div className="row-wrap">
                        {(NEXT_STATES[f.state] ?? []).map((ns) => (
                          <button
                            key={ns}
                            type="button"
                            className={`button button--small ${ns === 'rejected' ? 'button--danger' : 'button--secondary'}`}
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

          {historyFinding && (
            <div className="stack" style={{ gap: '0.35rem', paddingTop: '0.5rem' }}>
              <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                <strong>History: {historyFinding.subject}</strong>
                <button type="button" className="button button--small button--ghost" onClick={() => setHistoryFinding(null)}>Close</button>
              </div>
              {historyFinding.rows.map((h) => (
                <div key={h.id} className="muted" style={{ fontSize: '0.82rem' }}>
                  {h.from_state ?? 'new'} → {h.to_state} · {h.reason}
                </div>
              ))}
            </div>
          )}

          <details className="disclosure">
            <summary className="disclosure__summary">Offline packet tools</summary>
            <div className="disclosure__body stack">
              <a className="button button--secondary button--small" style={{ width: 'fit-content' }} href="/api/v1/field-form/download">
                Download standalone HTML form
              </a>
              <textarea
                className="textarea mono"
                aria-label="Offline packet JSON"
                placeholder="Paste offline packet JSON"
                value={packetJson}
                onChange={(e) => {
                  setPacketJson(e.target.value);
                  setQueuePreview(null);
                }}
              />
              <button type="button" className="button button--secondary button--small" onClick={() => void importPacketOrQueue()}>
                Validate JSON
              </button>
              {queuePreview && queuePreview.valid_items.length > 0 && (
                <button type="button" className="button button--primary button--small" onClick={() => void handleCommitQueuePreview()}>
                  Import {queuePreview.valid_items.length} item(s)
                </button>
              )}
            </div>
          </details>
        </div>
      </details>
    </div>
  );
}
