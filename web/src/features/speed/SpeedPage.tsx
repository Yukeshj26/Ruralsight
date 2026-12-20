import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiDelete, apiGet, apiPost, apiUpload } from '../../api/client';
import type { Project, ResultEnvelope, Site } from '../../api/types';
import { useShell } from '../../app/Shell';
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
  progress_pct?: number;
  model_available?: boolean;
  inference_completed?: boolean;
  result_provenance?: string | null;
  calibration_valid?: boolean;
  calibration?: CalibrationData | null;
  error_message?: string | null;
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

function parseRequiredPositive(raw: string, label: string): number {
  const trimmed = raw.trim();
  if (trimmed === '') throw new Error(`${label} is required.`);
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${label} must be positive.`);
  return n;
}

function parseRequiredNonNegative(raw: string, label: string): number {
  const trimmed = raw.trim();
  if (trimmed === '') throw new Error(`${label} is required.`);
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${label} must be zero or positive.`);
  return n;
}

function parseOptionalPositive(raw: string, label: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${label} must be positive.`);
  return n;
}

export function SpeedPage({ initialTab = 'video' }: { initialTab?: 'video' | 'fleet' }) {
  const { activeProject, activeSite } = useShell();
  if (!activeProject) {
    return (
      <EmptyState
        title="No projects available"
        body="Create a project to analyze road videos or journeys."
        action={<Link className="button button--primary" to="/settings">Create a project</Link>}
      />
    );
  }
  return <SpeedEditor key={activeProject.id} project={activeProject} site={activeSite} mode={initialTab} />;
}

function SpeedEditor({
  project,
  site,
  mode,
}: {
  project: Project;
  site: Site | null;
  mode: 'video' | 'fleet';
}) {
  const { sites, selectSite } = useShell();
  const [modelStatus, setModelStatus] = useState<ModelStatus | null>(null);
  const [jobs, setJobs] = useState<VideoJob[]>([]);
  const [fleet, setFleet] = useState<FleetSummary | null>(null);

  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [recordingCam, setRecordingCam] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [calibratingJobId, setCalibratingJobId] = useState<string | null>(null);

  // Advanced manual timing inputs (collapsed by default, no pre-filled demo values)
  const [jobLabel, setJobLabel] = useState('');
  const [dM, setDM] = useState('');
  const [dErr, setDErr] = useState('');
  const [tErr, setTErr] = useState('');
  const [targetKmh, setTargetKmh] = useState('');
  const [timingSource, setTimingSource] = useState('');
  const [eventsJson, setEventsJson] = useState('');

  // Optional bus GPS state
  const [csvText, setCsvText] = useState('');
  const [fleetDir, setFleetDir] = useState<'inbound' | 'outbound'>('inbound');
  const [bandMode, setBandMode] = useState<'all' | 'overnight'>('all');
  const [fleetMsg, setFleetMsg] = useState<string | null>(null);

  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const previewUrlRef = useRef<string | null>(null);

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

  useEffect(() => () => {
    stopCameraTracks();
    revokePreviewUrl();
  }, [stopCameraTracks, revokePreviewUrl]);

  const selectClipFile = (file: File | null) => {
    revokePreviewUrl();
    setVideoFile(file);
    setStatusMsg(null);
    setErrorMsg(null);
    if (file) {
      const url = URL.createObjectURL(file);
      previewUrlRef.current = url;
      setVideoPreviewUrl(url);
    }
  };

  const loadVideo = useCallback(() => {
    apiGet<ModelStatus>(`/projects/${project.id}/video/model-status`).then(setModelStatus).catch(() => {});
    apiGet<ResultEnvelope<VideoJob[]>>(`/projects/${project.id}/video/jobs`)
      .then((r) => setJobs(r.data))
      .catch(() => setJobs([]));
  }, [project.id]);

  const loadFleet = useCallback(() => {
    const params = new URLSearchParams();
    if (site) params.set('site_id', site.id);
    params.set('direction', fleetDir);
    if (bandMode === 'overnight') {
      params.set('band_start_ist', '22');
      params.set('band_end_ist', '2');
    }
    apiGet<ResultEnvelope<FleetSummary>>(`/projects/${project.id}/fleet/summary?${params.toString()}`)
      .then((r) => setFleet(r.data))
      .catch(() => setFleet(null));
  }, [project.id, site, fleetDir, bandMode]);

  useEffect(() => {
    if (mode === 'video') loadVideo();
    else loadFleet();
  }, [mode, loadVideo, loadFleet]);

  useEffect(() => {
    const active = jobs.some((j) => j.status === 'queued' || j.status === 'running');
    if (!active) return;
    const id = window.setInterval(() => loadVideo(), 1500);
    return () => window.clearInterval(id);
  }, [jobs, loadVideo]);

  const startRecording = async () => {
    setErrorMsg(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErrorMsg('Camera recording is unavailable on this browser. Upload a video file instead.');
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
        selectClipFile(new File([blob], `road-video.${ext}`, { type: blob.type }));
        stopCameraTracks();
      };
      rec.start();
      setRecordingCam(true);
    } catch {
      stopCameraTracks();
      setErrorMsg('Camera permission denied.');
    }
  };

  const uploadVideo = async () => {
    if (!site || !videoFile) return;
    setUploading(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const parsedTarget = parseOptionalPositive(targetKmh, 'Target speed');
      const job = await apiPost<{ id: string }>(`/projects/${project.id}/video/jobs`, {
        site_id: site.id,
        label: videoFile.name,
        source_mode: 'video_file',
        condition: 'day',
        direction: 'inbound',
        target_kmh: parsedTarget,
        origin: project.mode === 'FIELD' ? 'measured' : 'simulated',
        source: 'local road video upload',
      });
      const fd = new FormData();
      fd.append('file', videoFile);
      await apiUpload<VideoJob>(`/projects/${project.id}/video/jobs/${job.id}/upload`, fd);
      setStatusMsg('Video uploaded. Calibrate two lines to measure speeds.');
      selectClipFile(null);
      loadVideo();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Video cannot be processed.');
    } finally {
      setUploading(false);
    }
  };

  const runTimingBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!site) return;
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const labelTrim = jobLabel.trim();
      const sourceTrim = timingSource.trim();
      if (!labelTrim || !sourceTrim) throw new Error('Enter label and measurement source.');
      const parsed = JSON.parse(eventsJson);
      if (!Array.isArray(parsed) || parsed.length === 0) throw new Error('Enter valid crossing events JSON.');
      const distanceVal = parseRequiredPositive(dM, 'Distance (m)');
      const dErrVal = parseRequiredNonNegative(dErr, 'Distance error (m)');
      const tErrVal = parseRequiredNonNegative(tErr, 'Time error (s)');
      const targetVal = parseOptionalPositive(targetKmh, 'Target speed');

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
      setStatusMsg('Manual timing saved.');
      loadVideo();
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'Invalid timing input.');
    }
  };

  const handleAnalyze = async (jobId: string) => {
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      await apiPost(`/projects/${project.id}/video/jobs/${jobId}/analyze`, {});
      setStatusMsg('Analysis started.');
      loadVideo();
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'Analysis unavailable.');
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

  const importFleet = async () => {
    if (!csvText.trim()) return;
    setFleetMsg(null);
    try {
      const res = await apiPost<{ accepted_count: number; excluded_count: number }>(
        `/projects/${project.id}/fleet/imports/commit`,
        { csv_content: csvText, source: 'manual CSV upload', speed_unit: 'km/h' },
      );
      setFleetMsg(`Imported ${res.accepted_count} record(s); excluded ${res.excluded_count}.`);
      setCsvText('');
      loadFleet();
    } catch (e) {
      setFleetMsg(e instanceof Error ? e.message : 'Import failed.');
    }
  };

  const purgeRawTraces = async () => {
    if (!window.confirm('Delete all stored raw bus GPS traces in this project?')) return;
    const res = await apiDelete<{ purged_pings: number }>(`/projects/${project.id}/fleet/raw-traces`);
    setFleetMsg(`Removed ${res.purged_pings} record(s).`);
    loadFleet();
  };

  if (mode === 'fleet') {
    return (
      <div className="stack">
        <JourneyRecorder projectId={project.id} />

        <section className="card">
          <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: '0.75rem' }}>
            <h2 className="card__title" style={{ marginBottom: 0 }}>Bus GPS summary</h2>
            <div className="row-wrap">
              <select className="select" aria-label="Direction" style={{ width: 'auto', minHeight: '2.2rem' }} value={fleetDir} onChange={(e) => setFleetDir(e.target.value as 'inbound' | 'outbound')}>
                <option value="inbound">Inbound</option>
                <option value="outbound">Outbound</option>
              </select>
              <select className="select" aria-label="Time band" style={{ width: 'auto', minHeight: '2.2rem' }} value={bandMode} onChange={(e) => setBandMode(e.target.value as 'all' | 'overnight')}>
                <option value="all">All hours</option>
                <option value="overnight">Night (22:00–02:00)</option>
              </select>
            </div>
          </div>

          {fleet?.no_gps_data || !fleet?.filtered ? (
            <p className="muted" style={{ margin: 0 }}>No bus GPS data imported yet.</p>
          ) : (
            <div className="stack" style={{ gap: '0.75rem' }}>
              {fleet.filtered.insufficient && (
                <div className="notice notice--warning" style={{ marginBottom: 0 }}>
                  Insufficient data (fewer than {fleet.trip_minimum ?? 20} matched trips).
                </div>
              )}
              <div className="table-wrap">
                <table className="table">
                  <tbody>
                    <tr><td>Matched trips</td><td><strong>{fleet.filtered.matched_trips}</strong></td></tr>
                    <tr><td>Approach median</td><td>{fleet.filtered.approach_median_kmh !== null ? `${fleet.filtered.approach_median_kmh.toFixed(1)} km/h` : '—'}</td></tr>
                    <tr><td>Village core median</td><td>{fleet.filtered.core_median_kmh !== null ? `${fleet.filtered.core_median_kmh.toFixed(1)} km/h` : '—'}</td></tr>
                    <tr><td>Speed difference</td><td>{fleet.filtered.gap_kmh !== null ? `${fleet.filtered.gap_kmh.toFixed(1)} km/h` : '—'}</td></tr>
                  </tbody>
                </table>
              </div>
              {fleet.limitations && <p className="muted" style={{ fontSize: '0.84rem', margin: 0 }}>{fleet.limitations}</p>}
            </div>
          )}
        </section>

        <details className="disclosure">
          <summary className="disclosure__summary">Import bus GPS CSV</summary>
          <div className="disclosure__body stack">
            {fleetMsg && <div className="notice notice--info" style={{ marginBottom: 0 }}>{fleetMsg}</div>}
            <textarea
              className="textarea mono"
              aria-label="Bus GPS CSV"
              placeholder="ping_id,trip_token,time_utc,direction,chainage_m,speed_kmh,stop_distance_m,quality"
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
            />
            <div className="row-wrap">
              <button type="button" className="button button--primary button--small" onClick={() => void importFleet()}>Import CSV</button>
              <button type="button" className="button button--danger button--small" onClick={() => void purgeRawTraces()}>Delete raw traces</button>
            </div>
          </div>
        </details>
      </div>
    );
  }

  return (
    <div className="stack">
      {statusMsg && <div className="notice notice--success" role="status">{statusMsg}</div>}
      {errorMsg && <div className="notice notice--error" role="alert">{errorMsg}</div>}

      <section className="card stack">
        <div>
          <h2 className="card__title" style={{ marginBottom: '0.25rem' }}>Vehicle analysis</h2>
          <p className="muted" style={{ margin: 0, fontSize: '0.9rem' }}>
            Upload or record a stationary road video. Calibrate two measured lines to calculate speeds.
          </p>
        </div>

        {sites.length > 0 ? (
          <div className="form__field" style={{ maxWidth: '24rem' }}>
            <label className="form__label" htmlFor="vid-site">Location</label>
            <select
              id="vid-site"
              className="select"
              value={site?.id ?? ''}
              onChange={(e) => selectSite(e.target.value)}
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
        ) : (
          <p className="muted" style={{ margin: 0 }}>
            Add a location on the <Link to="/map">Map</Link> first.
          </p>
        )}

        <div className="row-wrap">
          <label className="button button--primary" style={{ cursor: 'pointer' }}>
            Upload video
            <input
              type="file"
              accept="video/mp4,video/webm,video/quicktime"
              hidden
              onChange={(e) => selectClipFile(e.target.files?.[0] ?? null)}
            />
          </label>
          {!recordingCam ? (
            <button type="button" className="button button--secondary" onClick={() => void startRecording()}>
              Record video
            </button>
          ) : (
            <button type="button" className="button button--danger" onClick={() => recorderRef.current?.stop()}>
              Stop recording
            </button>
          )}
        </div>

        {videoPreviewUrl && videoFile && (
          <div className="stack" style={{ gap: '0.75rem' }}>
            <video src={videoPreviewUrl} controls style={{ width: '100%', maxHeight: '18rem', borderRadius: '12px', background: '#111' }} />
            <div className="row-wrap">
              <button
                type="button"
                className="button button--primary"
                disabled={!site || uploading}
                onClick={() => void uploadVideo()}
              >
                {uploading ? 'Uploading…' : 'Upload and prepare'}
              </button>
              <button type="button" className="button button--ghost" onClick={() => selectClipFile(null)}>
                Remove
              </button>
            </div>
          </div>
        )}
      </section>

      {jobs.length === 0 ? (
        <EmptyState
          title="No videos uploaded"
          body="Upload a road video to begin."
        />
      ) : (
        jobs.map((job) => (
          <section key={job.id} className="card stack">
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.1rem' }}>{job.label}</h3>
                <span className="muted" style={{ fontSize: '0.82rem' }}>
                  {job.source_mode === 'timing_only' ? 'Manual timing' : 'Video analysis'}
                  {job.target_kmh !== null ? ` · Target ${job.target_kmh} km/h` : ''}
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
                    {job.calibration_valid ? 'Edit calibration' : 'Calibrate'}
                  </button>
                )}
                {job.source_mode === 'video_file' && (
                  <button
                    type="button"
                    className="button button--primary button--small"
                    disabled={!job.model_available || !job.has_uploaded_video || !job.calibration_valid || job.status === 'running' || job.status === 'queued'}
                    onClick={() => void handleAnalyze(job.id)}
                  >
                    Analyze vehicles
                  </button>
                )}
                {(job.status === 'running' || job.status === 'queued') && (
                  <button type="button" className="button button--secondary button--small" onClick={() => void handleCancelJob(job.id)}>Cancel</button>
                )}
                {(job.status === 'cancelled' || job.status === 'failed' || job.status === 'interrupted') && (
                  <button type="button" className="button button--secondary button--small" onClick={() => void handleRetryJob(job.id)}>Retry</button>
                )}
                <button type="button" className="button button--ghost button--small" onClick={() => void handleDeleteJob(job.id)}>Delete</button>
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

            {(job.error_message || job.video_error) && (
              <div className="notice notice--warning" style={{ marginBottom: 0 }}>{job.video_error || job.error_message}</div>
            )}

            {job.result && (
              <>
                <p style={{ margin: 0, fontSize: '0.94rem' }}>
                  <strong>{job.result.valid_count}</strong> vehicle{job.result.valid_count === 1 ? '' : 's'} counted
                  {job.result.summary.median_kmh !== null ? ` · Median ${job.result.summary.median_kmh.toFixed(1)} km/h` : ''}
                  {job.result.rejected_count > 0 ? ` · ${job.result.rejected_count} rejected` : ''}
                </p>
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>ID</th><th>Time (s)</th><th>Speed (km/h)</th><th>Range</th><th>Status</th></tr></thead>
                    <tbody>
                      {job.result.accepted.map((a) => (
                        <tr key={a.id}>
                          <td><strong>{a.id}</strong></td>
                          <td>{a.elapsed_s.toFixed(2)}</td>
                          <td>{a.v_central_kmh.toFixed(1)}</td>
                          <td className="muted">{a.v_low_kmh.toFixed(1)}–{a.v_high_kmh.toFixed(1)}</td>
                          <td><StatusBadge tone={a.classification === 'above' ? 'danger' : a.classification === 'uncertain' ? 'warning' : 'success'}>{a.classification}</StatusBadge></td>
                        </tr>
                      ))}
                      {job.result.rejected.map((r) => (
                        <tr key={r.id}>
                          <td>{r.id}</td>
                          <td colSpan={3} className="muted">{r.reason}</td>
                          <td><StatusBadge tone="neutral">rejected</StatusBadge></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="row-wrap">
                  <Link className="button button--secondary button--small" to="/reports">Download report</Link>
                </div>
              </>
            )}
          </section>
        ))
      )}

      <details className="disclosure">
        <summary className="disclosure__summary">Advanced details</summary>
        <div className="disclosure__body stack">
          <div className="table-wrap">
            <table className="table">
              <tbody>
                <tr><td>Detector available</td><td>{modelStatus?.ai_inference_available ? 'Yes' : 'No'}</td></tr>
                <tr><td>Model</td><td>{modelStatus?.active_model ?? 'Not installed'}</td></tr>
                <tr><td>Checksum valid</td><td>{modelStatus?.model_checksum_valid ? 'Yes' : 'No'}</td></tr>
                <tr><td>Supported classes</td><td>{modelStatus?.supported_classes.join(', ') ?? '—'}</td></tr>
                <tr><td>Plate reading</td><td>Disabled</td></tr>
              </tbody>
            </table>
          </div>
          {modelStatus?.opencv_conflict_warning && (
            <div className="notice notice--warning" style={{ marginBottom: 0 }}>{modelStatus.opencv_conflict_warning}</div>
          )}

          <h3 style={{ fontSize: '0.98rem', margin: '0.5rem 0 0' }}>Manual timing entry</h3>
          <form className="form" onSubmit={runTimingBatch}>
            <div className="form__row">
              <div className="form__field">
                <label className="form__label" htmlFor="tm-label">Label</label>
                <input id="tm-label" className="input" value={jobLabel} onChange={(e) => setJobLabel(e.target.value)} required />
              </div>
              <div className="form__field">
                <label className="form__label" htmlFor="tm-source">Source</label>
                <input id="tm-source" className="input" value={timingSource} onChange={(e) => setTimingSource(e.target.value)} required />
              </div>
            </div>
            <div className="form__row">
              <div className="form__field"><label className="form__label" htmlFor="tm-dist">Distance (m)</label><input id="tm-dist" type="number" step="0.1" className="input" value={dM} onChange={(e) => setDM(e.target.value)} required /></div>
              <div className="form__field"><label className="form__label" htmlFor="tm-derr">Distance error (m)</label><input id="tm-derr" type="number" step="0.01" className="input" value={dErr} onChange={(e) => setDErr(e.target.value)} required /></div>
              <div className="form__field"><label className="form__label" htmlFor="tm-terr">Time error (s)</label><input id="tm-terr" type="number" step="0.01" className="input" value={tErr} onChange={(e) => setTErr(e.target.value)} required /></div>
              <div className="form__field"><label className="form__label" htmlFor="tm-target">Target (km/h)</label><input id="tm-target" type="number" step="0.1" className="input" value={targetKmh} onChange={(e) => setTargetKmh(e.target.value)} /></div>
            </div>
            <textarea className="textarea mono" aria-label="Timing events JSON" placeholder='[{"id":"V1","entry_ms":0,"exit_ms":1500}]' value={eventsJson} onChange={(e) => setEventsJson(e.target.value)} />
            <div><button type="submit" className="button button--secondary button--small" disabled={!site}>Calculate manual timing</button></div>
          </form>
        </div>
      </details>
    </div>
  );
}
