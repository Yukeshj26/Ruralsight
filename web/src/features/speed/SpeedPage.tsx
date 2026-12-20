import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiDelete, apiGet, apiPost, apiUpload } from '../../api/client';
import { useShell } from '../../app/Shell';
import type { Project, ResultEnvelope, Site } from '../../api/types';
import { EmptyState } from '../../components/EmptyState';
import { StatusBadge } from '../../components/StatusBadge';
import { CalibrationEditor, type CalibrationData } from './CalibrationEditor';
import { JourneyRecorder } from './JourneyRecorder';

interface VideoJob {
  id: string;
  label: string;
  source_mode: string;
  status: string;
  target_kmh: number | null;
  has_uploaded_video?: boolean;
  video_validated?: boolean;
  video_duration_s?: number | null;
  video_width?: number | null;
  video_height?: number | null;
  video_error?: string | null;
  active_worker_job_id?: string | null;
  progress_pct?: number;
  worker_status?: string | null;
  model_available?: boolean;
  inference_completed?: boolean;
  result_provenance?: string | null;
  calibration_valid?: boolean;
  calibration?: CalibrationData | null;
  error_message?: string | null;
  source?: string;
  result: {
    mode_label: string;
    result_provenance?: string;
    valid_count: number;
    rejected_count: number;
    decoded_frames?: number;
    processing_duration_s?: number;
    avg_fps_processed?: number | null;
    mean_detection_confidence?: number | null;
    frame_detection_counts?: Record<string, number>;
    model_name?: string;
    accepted: { id: string; elapsed_s: number; v_central_kmh: number; v_low_kmh: number; v_high_kmh: number; classification: string }[];
    rejected: { id: string; reason: string }[];
    summary: { median_kmh: number | null; p85_nearest_rank_kmh: number | null; conservative_share_range: [number, number] | null };
  } | null;
}

interface ModelStatus {
  ai_inference_available: boolean;
  detector_ready?: boolean;
  detector_status?: string;
  opencv_installed: boolean;
  vision_environment_available?: boolean;
  vision_python_version?: string | null;
  pytorch_available?: boolean;
  bytetrack_available?: boolean;
  ultralytics_installed: boolean;
  pyav_installed?: boolean;
  model_checksum_valid?: boolean;
  active_model?: string | null;
  opencv_conflict_warning?: string | null;
  status_message: string | null;
  supported_classes: string[];
  plate_ocr_enabled: boolean;
}

interface FleetPassMetrics {
  matched_trips: number;
  unique_trips: number;
  approach_median_kmh: number | null;
  core_median_kmh: number | null;
  gap_kmh: number | null;
  raw_share_above_target: number | null;
  weighted_share_above_target: number | null;
  dwell_filtered_count: number;
  insufficient: boolean;
  status_label: string;
  bootstrap_ci?: { gap_kmh_95ci: [number, number] } | null;
}

interface FleetSummary {
  site_code?: string;
  no_gps_data?: boolean;
  target_kmh?: number | null;
  trip_minimum?: number;
  filtered?: FleetPassMetrics;
  unfiltered?: FleetPassMetrics;
  limitations?: string;
}

interface TimingDraft {
  jobLabel: string;
  dM: string;
  dErr: string;
  tErr: string;
  targetKmh: string;
  timingSource: string;
  eventsJson: string;
}

const DEMO_TIMING_DRAFT: TimingDraft = {
  jobLabel: 'Manual timing batch (DEMO)',
  dM: '20',
  dErr: '0.2',
  tErr: '0.04',
  targetKmh: '40',
  timingSource: 'manual crossing timestamps (DEMO example)',
  eventsJson: '[{"id":"E1","entry_ms":0,"exit_ms":1600},{"id":"E2","entry_ms":3000,"exit_ms":5400}]',
};

const EMPTY_FIELD_DRAFT: TimingDraft = {
  jobLabel: '',
  dM: '',
  dErr: '',
  tErr: '',
  targetKmh: '',
  timingSource: '',
  eventsJson: '',
};

const draftStore = new Map<string, TimingDraft>();

function parseRequiredPositive(raw: string, label: string): number {
  const trimmed = raw.trim();
  if (trimmed === '') throw new Error(`${label} is required (blank is never treated as zero).`);
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${label} must be a positive number.`);
  return n;
}

function parseRequiredNonNegative(raw: string, label: string): number {
  const trimmed = raw.trim();
  if (trimmed === '') throw new Error(`${label} is required (blank is never treated as zero).`);
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${label} must be zero or positive.`);
  return n;
}

function parseOptionalPositive(raw: string, label: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${label} must be a positive number when entered.`);
  return n;
}

export function SpeedPage({ initialTab = 'video' }: { initialTab?: 'video' | 'fleet' }) {
  const { activeProject, activeSite } = useShell();
  if (!activeProject) {
    return (
      <div className="page">
        <h1 className="page__title">
          Speed <span className="title-accent">analysis</span>
        </h1>
        <EmptyState
          title="Select or create a project first"
          body="Speed inputs stay deferred until project mode (DEMO or FIELD) is known so synthetic examples never appear in FIELD."
          action={<Link className="button button--primary" to="/projects">Go to Projects</Link>}
        />
      </div>
    );
  }
  return (
    <SpeedEditor
      key={`${activeProject.id}:${activeProject.mode}`}
      project={activeProject}
      site={activeSite}
      initialTab={initialTab}
    />
  );
}

function SpeedEditor({
  project,
  site,
  initialTab,
}: {
  project: Project;
  site: Site | null;
  initialTab: 'video' | 'fleet';
}) {
  const draftKey = `${project.id}:${site?.id ?? 'none'}`;
  const defaultDraft = project.mode === 'DEMO' ? DEMO_TIMING_DRAFT : EMPTY_FIELD_DRAFT;
  const initialDraft = draftStore.get(draftKey) ?? defaultDraft;

  const [tab, setTab] = useState<'video' | 'fleet'>(initialTab);
  const [modelStatus, setModelStatus] = useState<ModelStatus | null>(null);
  const [jobs, setJobs] = useState<VideoJob[]>([]);
  const [fleet, setFleet] = useState<FleetSummary | null>(null);

  const [jobLabel, setJobLabel] = useState(initialDraft.jobLabel);
  const [dM, setDM] = useState(initialDraft.dM);
  const [dErr, setDErr] = useState(initialDraft.dErr);
  const [tErr, setTErr] = useState(initialDraft.tErr);
  const [targetKmh, setTargetKmh] = useState(initialDraft.targetKmh);
  const [timingSource, setTimingSource] = useState(initialDraft.timingSource);
  const [eventsJson, setEventsJson] = useState(initialDraft.eventsJson);
  const [videoMsg, setVideoMsg] = useState<string | null>(null);
  const [videoErr, setVideoErr] = useState<string | null>(null);

  const [csvText, setCsvText] = useState('');
  const [fleetDir, setFleetDir] = useState<'inbound' | 'outbound'>('inbound');
  const [bandMode, setBandMode] = useState<'all' | 'overnight'>('all');
  const [fleetMsg, setFleetMsg] = useState<string | null>(null);

  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [recordingCam, setRecordingCam] = useState(false);
  const [camMsg, setCamMsg] = useState<string | null>(null);
  const [calibratingJobId, setCalibratingJobId] = useState<string | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const videoReqEpoch = useRef(0);
  const fleetReqEpoch = useRef(0);

  // Persist unsaved timing draft strictly under its original project:site key.
  useEffect(() => {
    draftStore.set(draftKey, { jobLabel, dM, dErr, tErr, targetKmh, timingSource, eventsJson });
  }, [draftKey, jobLabel, dM, dErr, tErr, targetKmh, timingSource, eventsJson]);

  // Reload draft when active site changes within the same project.
  useEffect(() => {
    const saved = draftStore.get(draftKey) ?? (project.mode === 'DEMO' ? DEMO_TIMING_DRAFT : EMPTY_FIELD_DRAFT);
    setJobLabel(saved.jobLabel);
    setDM(saved.dM);
    setDErr(saved.dErr);
    setTErr(saved.tErr);
    setTargetKmh(saved.targetKmh);
    setTimingSource(saved.timingSource);
    setEventsJson(saved.eventsJson);
  }, [draftKey, project.mode]);

  const stopCameraTracks = useCallback(() => {
    mediaStreamRef.current?.getTracks().forEach((tr) => tr.stop());
    mediaStreamRef.current = null;
    recorderRef.current = null;
    setRecordingCam(false);
  }, []);

  const revokePreviewUrl = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setVideoPreviewUrl(null);
  }, []);

  useEffect(
    () => () => {
      stopCameraTracks();
      revokePreviewUrl();
    },
    [stopCameraTracks, revokePreviewUrl],
  );

  const selectClipFile = (file: File | null) => {
    revokePreviewUrl();
    setVideoFile(file);
    if (file) {
      const url = URL.createObjectURL(file);
      previewUrlRef.current = url;
      setVideoPreviewUrl(url);
    }
  };

  const startStationaryRecording = async () => {
    setCamMsg(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setCamMsg('Camera recording unsupported on this browser. Transfer a local video file and use Choose video file.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      mediaStreamRef.current = stream;
      const chunks: Blob[] = [];
      const rec = new MediaRecorder(stream);
      recorderRef.current = rec;
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      rec.onstop = () => {
        const blob = new Blob(chunks, { type: rec.mimeType || 'video/webm' });
        const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
        selectClipFile(new File([blob], `stationary-clip.${ext}`, { type: blob.type }));
        setCamMsg('Recording stopped and ready for review before upload (audio off).');
        stopCameraTracks();
      };
      rec.start();
      setRecordingCam(true);
      setCamMsg('Recording stationary camera video (audio OFF). Keep phone mounted safely off traffic.');
    } catch {
      stopCameraTracks();
      setCamMsg('Camera permission denied or unavailable. Use Choose video file instead.');
    }
  };

  const loadVideo = useCallback(() => {
    const epoch = ++videoReqEpoch.current;
    apiGet<ModelStatus>(`/projects/${project.id}/video/model-status`)
      .then((res) => {
        if (epoch === videoReqEpoch.current) setModelStatus(res);
      })
      .catch(() => {});
    apiGet<ResultEnvelope<VideoJob[]>>(`/projects/${project.id}/video/jobs`)
      .then((r) => {
        if (epoch === videoReqEpoch.current) setJobs(r.data);
      })
      .catch(() => {
        if (epoch === videoReqEpoch.current) setJobs([]);
      });
  }, [project.id]);

  const loadFleet = useCallback(() => {
    const epoch = ++fleetReqEpoch.current;
    const params = new URLSearchParams();
    if (site) params.set('site_id', site.id);
    params.set('direction', fleetDir);
    if (bandMode === 'overnight') {
      params.set('band_start_ist', '22');
      params.set('band_end_ist', '2');
    }
    apiGet<ResultEnvelope<FleetSummary>>(`/projects/${project.id}/fleet/summary?${params.toString()}`)
      .then((r) => {
        if (epoch === fleetReqEpoch.current) setFleet(r.data);
      })
      .catch(() => {
        if (epoch === fleetReqEpoch.current) setFleet(null);
      });
  }, [project.id, site, fleetDir, bandMode]);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    loadVideo();
    loadFleet();
  }, [loadVideo, loadFleet]);

  // Poll real worker progress only while a video job is queued or running.
  useEffect(() => {
    const active = jobs.some((j) => j.status === 'queued' || j.status === 'running');
    if (!active) return;
    const t = window.setInterval(() => loadVideo(), 1500);
    return () => window.clearInterval(t);
  }, [jobs, loadVideo]);

  const uploadVideoClip = async () => {
    if (!site || !videoFile) return;
    setCamMsg(null);
    let parsedTarget: number | null = null;
    try {
      parsedTarget = parseOptionalPositive(targetKmh, 'Planning target (km/h)');
    } catch (err) {
      setCamMsg(err instanceof Error ? err.message : 'Invalid planning target.');
      return;
    }
    try {
      const job = await apiPost<{ id: string }>(`/projects/${project.id}/video/jobs`, {
        site_id: site.id,
        label: `Video clip: ${videoFile.name}`,
        source_mode: 'video_file',
        condition: 'day',
        direction: 'inbound',
        target_kmh: parsedTarget,
        origin: project.mode === 'FIELD' ? 'measured' : 'simulated',
        source: timingSource.trim() || 'local stationary video upload',
      });
      const fd = new FormData();
      fd.append('file', videoFile);
      const uploaded = await apiUpload<VideoJob>(`/projects/${project.id}/video/jobs/${job.id}/upload`, fd);
      setCamMsg(
        uploaded.model_available
          ? 'Video saved privately outside web/dist. Add two-line calibration before running analysis.'
          : 'Video saved privately outside web/dist. AI inference stays disabled until verified local weights and CPU vision dependencies are installed.',
      );
      selectClipFile(null);
      loadVideo();
    } catch (err) {
      setCamMsg(err instanceof Error ? err.message : 'Video upload failed.');
    }
  };

  const runTimingBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!site) return;
    setVideoMsg(null);
    setVideoErr(null);
    try {
      const labelTrim = jobLabel.trim();
      if (!labelTrim) throw new Error('Enter a batch label.');
      const sourceTrim = timingSource.trim();
      if (!sourceTrim) throw new Error('Enter a measurement source before saving.');
      const distanceVal = parseRequiredPositive(dM, 'Distance d (m)');
      const dErrVal = parseRequiredNonNegative(dErr, 'Distance error e (m)');
      const tErrVal = parseRequiredNonNegative(tErr, 'Time error u (s)');
      const targetVal = parseOptionalPositive(targetKmh, 'Planning target (km/h)');
      if (!eventsJson.trim()) throw new Error('Enter crossing timing events JSON array.');
      const parsed = JSON.parse(eventsJson);
      if (!Array.isArray(parsed) || parsed.length === 0) {
        throw new Error('Timing events JSON must be a non-empty array of crossing events.');
      }

      const job = await apiPost<{ id: string }>(`/projects/${project.id}/video/jobs`, {
        site_id: site.id,
        label: labelTrim,
        source_mode: 'timing_only',
        condition: 'day',
        direction: 'inbound',
        target_kmh: targetVal,
        origin: project.mode === 'DEMO' ? 'simulated' : 'measured',
        source: sourceTrim,
      });
      await apiPost(`/projects/${project.id}/video/jobs/${job.id}/timing-events`, {
        d_m: distanceVal,
        distance_error_m: dErrVal,
        combined_time_error_s: tErrVal,
        target_kmh: targetVal,
        source: sourceTrim,
        events: parsed,
      });
      setVideoMsg(
        `Timing calculation job "${labelTrim}" saved (manual timing only — never claims AI execution).`,
      );
      loadVideo();
    } catch (error) {
      setVideoErr(error instanceof Error ? error.message : 'Timing submission failed.');
    }
  };

  const handleDeleteJob = async (jobId: string) => {
    await apiDelete(`/projects/${project.id}/video/jobs/${jobId}`);
    loadVideo();
  };

  const handleCancelJob = async (jobId: string) => {
    await apiPost(`/projects/${project.id}/video/jobs/${jobId}/cancel`, {});
    loadVideo();
  };

  const handleRetryJob = async (jobId: string) => {
    await apiPost(`/projects/${project.id}/video/jobs/${jobId}/retry`, {});
    loadVideo();
  };

  const handleRunAnalyze = async (jobId: string) => {
    setVideoMsg(null);
    setVideoErr(null);
    try {
      await apiPost(`/projects/${project.id}/video/jobs/${jobId}/analyze`, {});
      setVideoMsg('Started local pixel inference job.');
      loadVideo();
    } catch (error) {
      setVideoErr(error instanceof Error ? error.message : 'Analysis unavailable.');
      loadVideo();
    }
  };

  const importFleet = async () => {
    if (!csvText.trim()) return;
    setFleetMsg(null);
    try {
      const res = await apiPost<{ accepted_count: number; excluded_count: number }>(
        `/projects/${project.id}/fleet/imports/commit`,
        { csv_content: csvText, source: 'manual CSV upload', speed_unit: 'km/h' },
      );
      setFleetMsg(`Imported ${res.accepted_count} valid ping(s); excluded ${res.excluded_count}.`);
      setCsvText('');
      loadFleet();
    } catch (e) {
      setFleetMsg(e instanceof Error ? e.message : 'Fleet import failed.');
    }
  };

  const generateDemoFleet = async () => {
    if (project.mode !== 'DEMO') return;
    setFleetMsg(null);
    try {
      const gen = await apiPost<{ csv_content: string }>(`/projects/${project.id}/fleet/synthetic/generate?trips=25&seed=7`, {});
      setCsvText(gen.csv_content);
      setFleetMsg('Generated 25 synthetic DEMO trips in box below (click Import CSV to ingest).');
    } catch (e) {
      setFleetMsg(e instanceof Error ? e.message : 'Generator allowed in DEMO mode only.');
    }
  };

  const purgeRawTraces = async () => {
    if (!window.confirm('Delete all stored raw bus GPS pings and ephemeral trip tokens in this project?')) return;
    const res = await apiDelete<{ purged_pings: number }>(`/projects/${project.id}/fleet/raw-traces`);
    setFleetMsg(`Purged ${res.purged_pings} raw ping(s) and ephemeral tokens.`);
    loadFleet();
  };

  return (
    <div className="page">
      <h1 className="page__title">
        Speed <span className="title-accent">analysis</span>
      </h1>
      <p className="page__lead">
        Optional speed evidence kept strictly separate by method: manual video timing, local AI video tracking,
        bus GPS pings, and consented phone journeys. Planning targets are optional and distinct from verified legal limits.
      </p>

      <div className="tabs" role="tablist" aria-label="Speed evidence source">
        <button type="button" role="tab" aria-selected={tab === 'video'} className="tab" onClick={() => setTab('video')}>
          Phone video (timing &amp; detector)
        </button>
        <button type="button" role="tab" aria-selected={tab === 'fleet'} className="tab" onClick={() => setTab('fleet')}>
          Bus data (optional GPS)
        </button>
      </div>

      {tab === 'video' ? (
        <div className="stack">
          <section className="card card--sand">
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <div>
                <h2 className="card__title" style={{ marginBottom: '0.2rem' }}>Local vehicle detector status</h2>
                <p className="muted" style={{ margin: 0, fontSize: '0.88rem' }}>{modelStatus?.status_message ?? 'Checking local model manifest…'}</p>
              </div>
              <StatusBadge tone={modelStatus?.ai_inference_available ? 'success' : 'warning'}>
                {modelStatus?.ai_inference_available ? 'AI weights ready' : 'Weights unavailable — timing only'}
              </StatusBadge>
            </div>
            <p className="muted" style={{ fontSize: '0.82rem', marginTop: '0.5rem', marginBottom: 0 }}>
              Detector ready: <strong>{modelStatus?.ai_inference_available ? 'Yes' : 'No'}</strong>
              {modelStatus?.active_model && <> · Model: <strong>{modelStatus.active_model}</strong> (SHA-256 {modelStatus.model_checksum_valid ? 'verified' : 'invalid'})</>} ·
              Vision Python: <strong>{modelStatus?.vision_python_version ?? (modelStatus?.vision_environment_available ? 'active' : 'unavailable')}</strong> ·
              OpenCV: <strong>{modelStatus?.opencv_installed ? 'Yes' : 'No'}</strong> ·
              PyTorch: <strong>{modelStatus?.pytorch_available ? 'Yes' : 'No'}</strong> ·
              YOLO: <strong>{modelStatus?.ultralytics_installed ? 'Yes' : 'No'}</strong> ·
              ByteTrack: <strong>{modelStatus?.bytetrack_available ? 'Yes' : 'No'}</strong> ·
              PyAV: <strong>{modelStatus?.pyav_installed ? 'Yes' : 'No'}</strong> ·
              Plate OCR disabled.
            </p>
            {modelStatus?.opencv_conflict_warning && (
              <div className="notice notice--warning" style={{ marginTop: '0.5rem', marginBottom: 0 }}>{modelStatus.opencv_conflict_warning}</div>
            )}
            <div className="row-wrap" style={{ marginTop: '0.75rem' }}>
              {!recordingCam ? (
                <button type="button" className="button button--secondary button--small" onClick={() => void startStationaryRecording()}>
                  Record stationary video (audio off)
                </button>
              ) : (
                <button type="button" className="button button--danger button--small" onClick={() => recorderRef.current?.stop()}>
                  Stop recording
                </button>
              )}
              <label className="button button--secondary button--small" style={{ cursor: 'pointer' }}>
                Choose video file (.mp4/.webm)
                <input type="file" accept="video/mp4,video/webm,video/quicktime" hidden onChange={(e) => selectClipFile(e.target.files?.[0] ?? null)} />
              </label>
              {videoFile && (
                <>
                  <button type="button" className="button button--primary button--small" disabled={!site} onClick={() => void uploadVideoClip()}>
                    Upload {videoFile.name}
                  </button>
                  <button type="button" className="button button--ghost button--small" onClick={() => selectClipFile(null)}>
                    Clear clip
                  </button>
                </>
              )}
            </div>
            {videoPreviewUrl && (
              <video src={videoPreviewUrl} controls style={{ maxWidth: '100%', maxHeight: '14rem', marginTop: '0.6rem', borderRadius: '10px' }} />
            )}
            {camMsg && <div className="notice notice--info" style={{ marginTop: '0.6rem', marginBottom: 0 }}>{camMsg}</div>}
          </section>

          <section className="card">
            <h2 className="card__title">Create timing calculation batch (non-AI manual path)</h2>
            {videoMsg && <div className="notice notice--success">{videoMsg}</div>}
            {videoErr && <div className="notice notice--error">{videoErr}</div>}
            <form className="form" onSubmit={runTimingBatch}>
              <div className="form__row">
                <div className="form__field">
                  <label className="form__label" htmlFor="tm-label">Label</label>
                  <input id="tm-label" className="input" value={jobLabel} onChange={(e) => setJobLabel(e.target.value)} placeholder="e.g. Morning crossing check" required />
                </div>
                <div className="form__field">
                  <label className="form__label" htmlFor="tm-source">Measurement source</label>
                  <input id="tm-source" className="input" value={timingSource} onChange={(e) => setTimingSource(e.target.value)} placeholder="e.g. steel tape + video frame timestamps" required />
                </div>
              </div>
              <div className="form__row">
                <div className="form__field">
                  <label className="form__label" htmlFor="tm-dist">Distance d (m)</label>
                  <input id="tm-dist" type="number" step="0.1" className="input" value={dM} onChange={(e) => setDM(e.target.value)} placeholder="measured m" required />
                </div>
                <div className="form__field">
                  <label className="form__label" htmlFor="tm-derr">Distance err e (m)</label>
                  <input id="tm-derr" type="number" step="0.01" className="input" value={dErr} onChange={(e) => setDErr(e.target.value)} placeholder="e.g. 0.2" required />
                </div>
                <div className="form__field">
                  <label className="form__label" htmlFor="tm-terr">Time err u (s)</label>
                  <input id="tm-terr" type="number" step="0.01" className="input" value={tErr} onChange={(e) => setTErr(e.target.value)} placeholder="e.g. 0.04" required />
                </div>
                <div className="form__field">
                  <label className="form__label" htmlFor="tm-target">Target (km/h)</label>
                  <input id="tm-target" type="number" step="0.1" className="input" value={targetKmh} onChange={(e) => setTargetKmh(e.target.value)} placeholder="optional (not legal limit)" />
                </div>
              </div>
              <textarea
                className="textarea mono"
                aria-label="Timing events JSON"
                placeholder='[{"id":"V1","entry_ms":0,"exit_ms":1500}]'
                value={eventsJson}
                onChange={(e) => setEventsJson(e.target.value)}
              />
              <div><button type="submit" className="button button--primary" disabled={!site}>Compute timing batch</button></div>
            </form>
          </section>

          {jobs.map((job) => (
            <section key={job.id} className="card">
              <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: '0.75rem' }}>
                <div>
                  <h2 className="card__title" style={{ marginBottom: 0 }}>{job.label}</h2>
                  <span className="muted" style={{ fontSize: '0.82rem' }}>
                    Source mode: {job.source_mode} · Provenance: <strong>{job.result_provenance ?? 'none'}</strong> ·
                    AI completed: <strong>{job.inference_completed ? 'Yes' : 'No'}</strong> ·
                    Planning target (not legal limit): {job.target_kmh !== null ? `${job.target_kmh} km/h` : 'none (descriptive only)'}
                  </span>
                </div>
                <div className="row-wrap">
                  <StatusBadge tone={job.status === 'completed' ? 'success' : job.status === 'failed' ? 'danger' : 'warning'}>
                    {job.status}{(job.status === 'running' || job.status === 'queued') ? ` ${job.progress_pct ?? 0}%` : ''}
                  </StatusBadge>
                  {job.source_mode === 'video_file' && job.has_uploaded_video && (
                    <button
                      type="button"
                      className="button button--secondary button--small"
                      onClick={() => setCalibratingJobId(calibratingJobId === job.id ? null : job.id)}
                    >
                      {job.calibration_valid ? 'Edit calibration' : 'Calibrate lines'}
                    </button>
                  )}
                  {job.source_mode === 'video_file' && (
                    <button
                      type="button"
                      className="button button--primary button--small"
                      disabled={!job.model_available || !job.has_uploaded_video || !job.calibration_valid || job.status === 'running' || job.status === 'queued'}
                      onClick={() => void handleRunAnalyze(job.id)}
                    >
                      Analyze video
                    </button>
                  )}
                  {(job.status === 'running' || job.status === 'queued') && (
                    <button type="button" className="button button--secondary button--small" onClick={() => void handleCancelJob(job.id)}>Cancel</button>
                  )}
                  {(job.status === 'cancelled' || job.status === 'failed' || job.status === 'interrupted') && (
                    <button type="button" className="button button--secondary button--small" onClick={() => void handleRetryJob(job.id)}>Retry</button>
                  )}
                  <button type="button" className="button button--danger button--small" onClick={() => void handleDeleteJob(job.id)}>Delete</button>
                </div>
              </div>
              {calibratingJobId === job.id && (
                <CalibrationEditor
                  projectId={project.id}
                  jobId={job.id}
                  videoWidth={job.video_width ?? null}
                  videoHeight={job.video_height ?? null}
                  videoDurationS={job.video_duration_s ?? null}
                  initialCalibration={job.calibration ?? null}
                  onSaved={() => { setCalibratingJobId(null); loadVideo(); }}
                  onClose={() => setCalibratingJobId(null)}
                />
              )}
              {job.video_validated && (
                <p className="muted" style={{ fontSize: '0.8rem', marginTop: 0 }}>
                  Decoded clip: {job.video_width}×{job.video_height}, {job.video_duration_s?.toFixed(2) ?? '—'} s
                  {job.result?.decoded_frames ? ` · Analyzed ${job.result.decoded_frames} frames in ${job.result.processing_duration_s ?? '—'} s (${job.result.avg_fps_processed ?? '—'} fps CPU, mean conf ${job.result.mean_detection_confidence ?? '—'})` : ''}
                </p>
              )}
              {(job.error_message || job.video_error) && (
                <div className="notice notice--warning" style={{ marginBottom: '0.75rem' }}>{job.video_error || job.error_message}</div>
              )}
              {job.result && (
                <>
                  <div className="metrics-row">
                    <div className="metric-tile"><div className="metric-tile__label">Valid passages</div><div className="metric-tile__value">{job.result.valid_count}</div></div>
                    <div className="metric-tile"><div className="metric-tile__label">Rejected</div><div className="metric-tile__value">{job.result.rejected_count}</div></div>
                    <div className="metric-tile"><div className="metric-tile__label">Median</div><div className="metric-tile__value">{job.result.summary.median_kmh?.toFixed(1) ?? '—'} km/h</div></div>
                    <div className="metric-tile"><div className="metric-tile__label">Conservative share &gt; target</div><div className="metric-tile__value">{job.result.summary.conservative_share_range ? `${(job.result.summary.conservative_share_range[0] * 100).toFixed(0)}–${(job.result.summary.conservative_share_range[1] * 100).toFixed(0)}%` : '—'}</div></div>
                  </div>
                  <div className="table-wrap">
                    <table className="table">
                      <thead><tr><th>Event</th><th>Elapsed (s)</th><th>Central (km/h)</th><th>Sensitivity bounds</th><th>Classification</th></tr></thead>
                      <tbody>
                        {job.result.accepted.map((a) => (
                          <tr key={a.id}>
                            <td><strong>{a.id}</strong></td>
                            <td>{a.elapsed_s.toFixed(2)}</td>
                            <td>{a.v_central_kmh.toFixed(2)}</td>
                            <td>[{a.v_low_kmh.toFixed(2)}, {a.v_high_kmh.toFixed(2)}]</td>
                            <td><StatusBadge tone={a.classification === 'above' ? 'danger' : a.classification === 'uncertain' ? 'warning' : 'success'}>{a.classification}</StatusBadge></td>
                          </tr>
                        ))}
                        {job.result.rejected.map((r) => (
                          <tr key={r.id}>
                            <td><strong>{r.id}</strong></td>
                            <td colSpan={3} className="muted">Rejected: {r.reason}</td>
                            <td><StatusBadge tone="neutral">rejected</StatusBadge></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </section>
          ))}
        </div>
      ) : (
        <div className="stack">
          <section className="card">
            <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: '0.75rem' }}>
              <h2 className="card__title" style={{ marginBottom: 0 }}>Optional bus GPS summary ({fleet?.site_code ?? site?.code ?? '—'})</h2>
              <div className="row-wrap">
                <select className="select" aria-label="Direction" style={{ width: 'auto', minHeight: '2.1rem', fontSize: '0.84rem' }} value={fleetDir} onChange={(e) => setFleetDir(e.target.value as 'inbound' | 'outbound')}>
                  <option value="inbound">inbound</option>
                  <option value="outbound">outbound</option>
                </select>
                <select className="select" aria-label="IST time band" style={{ width: 'auto', minHeight: '2.1rem', fontSize: '0.84rem' }} value={bandMode} onChange={(e) => setBandMode(e.target.value as 'all' | 'overnight')}>
                  <option value="all">All hours</option>
                  <option value="overnight">Night band (22:00–02:00 IST)</option>
                </select>
                {fleet?.filtered?.insufficient && <StatusBadge tone="warning">Insufficient evidence (n &lt; {fleet.trip_minimum ?? 20})</StatusBadge>}
              </div>
            </div>
            {fleet?.no_gps_data ? (
              <div className="notice notice--info">No bus GPS data imported for this project. Site remains fully available for inspections and ClearCorner.</div>
            ) : fleet?.filtered ? (
              <>
                <div className="metrics-row">
                  <div className="metric-tile"><div className="metric-tile__label">Matched trips</div><div className="metric-tile__value">{fleet.filtered.matched_trips}</div><div className="metric-tile__sub">Minimum: {fleet.trip_minimum}</div></div>
                  <div className="metric-tile"><div className="metric-tile__label">Approach median</div><div className="metric-tile__value">{fleet.filtered.approach_median_kmh?.toFixed(1) ?? '—'} km/h</div></div>
                  <div className="metric-tile"><div className="metric-tile__label">Core median</div><div className="metric-tile__value">{fleet.filtered.core_median_kmh?.toFixed(1) ?? '—'} km/h</div></div>
                  <div className="metric-tile"><div className="metric-tile__label">Gap (App − Core)</div><div className="metric-tile__value">{fleet.filtered.gap_kmh?.toFixed(1) ?? '—'} km/h</div></div>
                </div>
                <p>
                  Raw share &gt; {fleet.target_kmh ?? '—'} km/h: <strong>{fleet.filtered.raw_share_above_target !== null ? `${(fleet.filtered.raw_share_above_target * 100).toFixed(2)}%` : '—'}</strong>
                  {' · '}Speed-weighted share: <strong>{fleet.filtered.weighted_share_above_target !== null ? `${(fleet.filtered.weighted_share_above_target * 100).toFixed(2)}%` : '—'}</strong>
                  {' · '}Dwell filtered (assumed): <strong>{fleet.filtered.dwell_filtered_count}</strong>
                  {fleet.filtered.bootstrap_ci && ` · 95% trip bootstrap gap CI: [${fleet.filtered.bootstrap_ci.gap_kmh_95ci[0].toFixed(1)}, ${fleet.filtered.bootstrap_ci.gap_kmh_95ci[1].toFixed(1)}] km/h`}
                </p>
                {fleet.unfiltered && (
                  <p className="muted" style={{ fontSize: '0.84rem' }}>
                    Unfiltered comparison (dwell retained): core median {fleet.unfiltered.core_median_kmh?.toFixed(1) ?? '—'} km/h, gap {fleet.unfiltered.gap_kmh?.toFixed(1) ?? '—'} km/h.
                  </p>
                )}
                {fleet.limitations && <div className="notice notice--warning" style={{ marginBottom: 0 }}>{fleet.limitations}</div>}
              </>
            ) : null}
          </section>

          <section className="card card--sand">
            <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: '0.5rem' }}>
              <div>
                <h2 className="card__title" style={{ marginBottom: 0 }}>Import normalized bus GPS CSV</h2>
                <p className="muted" style={{ margin: 0, fontSize: '0.82rem' }}>Temporary trip tokens only — no persistent vehicle/driver IDs are stored.</p>
              </div>
              <div className="row-wrap">
                {project.mode === 'DEMO' && (
                  <button type="button" className="button button--secondary button--small" onClick={() => void generateDemoFleet()}>Generate 25 synthetic trips</button>
                )}
                <button type="button" className="button button--danger button--small" onClick={() => void purgeRawTraces()}>Purge raw traces</button>
              </div>
            </div>
            {fleetMsg && <div className="notice notice--info">{fleetMsg}</div>}
            <div className="form">
              <textarea
                className="textarea mono"
                aria-label="Normalized fleet CSV"
                placeholder="ping_id,trip_token,time_utc,direction,chainage_m,speed_kmh,stop_distance_m,quality"
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
              />
              <div><button type="button" className="button button--primary" onClick={() => void importFleet()}>Import CSV</button></div>
            </div>
          </section>
          <JourneyRecorder projectId={project.id} />
        </div>
      )}
    </div>
  );
}
