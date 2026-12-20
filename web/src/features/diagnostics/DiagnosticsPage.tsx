import { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPost } from '../../api/client';
import { useShell } from '../../app/Shell';
import { StatusBadge } from '../../components/StatusBadge';

interface DetectorDiagnostics {
  detector_ready: boolean;
  detector_status: string;
  core_opencv_installed: boolean;
  vision_environment_available: boolean;
  vision_python_version: string | null;
  vision_opencv_available: boolean;
  opencv_conflict_warning: string | null;
  pytorch_available: boolean;
  torchvision_available: boolean;
  yolo_available: boolean;
  bytetrack_available: boolean;
  video_decoder_available: boolean;
  model_file_present: boolean;
  model_checksum_valid: boolean;
  model_load_successful: boolean;
  inference_test_passed: boolean;
  active_model: string | null;
  failure_reason: string | null;
  last_self_test: {
    checked_at: string;
    model_name: string;
    model_version: string;
    device: string;
    inference_ms: number;
    vehicle_detections: { class: string; confidence: number }[];
    source_image: string;
  } | null;
}

interface DiagnosticsPayload {
  app_version: string;
  app_revision: string;
  core_python_version: string;
  host_mode: string;
  require_auth: boolean;
  port: number;
  detector: DetectorDiagnostics;
  recovery_steps: string[];
  checked_at: string;
}

export function DiagnosticsPage() {
  const { activeProject, offlineReadiness, pendingSyncCount, auth } = useShell();
  const [diag, setDiag] = useState<DiagnosticsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [testing, setTesting] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [testImgKey, setTestImgKey] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      setDiag(await apiGet<DiagnosticsPayload>('/diagnostics'));
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Diagnostics unreachable.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runSelfTest = async () => {
    if (!activeProject) return;
    setTesting(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await apiPost<{ inference_ms: number; vehicle_detections: { class: string; confidence: number }[]; model_name: string }>(
        `/projects/${activeProject.id}/video/self-test`,
        {},
      );
      const summary = res.vehicle_detections.map((d) => `${d.class} (${(d.confidence * 100).toFixed(1)}%)`).join(', ') || 'none';
      setMsg(`CPU inference test completed (${res.model_name}, ${res.inference_ms} ms): detected ${summary}. Not measured rural accuracy.`);
      setTestImgKey((k) => k + 1);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Self-test failed.');
    } finally {
      setTesting(false);
    }
  };

  const flagBadge = (ok: boolean, label?: string) => (
    <StatusBadge tone={ok ? 'success' : 'warning'}>{label ?? (ok ? 'Yes' : 'No')}</StatusBadge>
  );

  return (
    <div className="page">
      <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: '0.75rem' }}>
        <h1 className="page__title" style={{ marginBottom: 0 }}>
          Settings &amp; <span className="title-accent">diagnostics</span>
        </h1>
        <div className="row-wrap">
          <button type="button" className="button button--secondary button--small" disabled={loading} onClick={() => void load()}>
            {loading ? 'Checking…' : 'Refresh diagnostics'}
          </button>
          {activeProject && diag?.detector.detector_ready && (
            <button type="button" className="button button--sage button--small" disabled={testing} onClick={() => void runSelfTest()}>
              {testing ? 'Running CPU test…' : 'Run YOLO self-test'}
            </button>
          )}
        </div>
      </div>
      <p className="page__lead">
        Live truth across core Python, isolated CPU vision environment, model checksum, offline shell cache, and sync queue. No private filesystem paths are exposed.
      </p>

      {msg && <div className="notice notice--success">{msg}</div>}
      {err && <div className="notice notice--error">{err}</div>}

      <div className="metrics-row">
        <div className="metric-tile">
          <div className="metric-tile__label">Detector readiness</div>
          <div className="metric-tile__value">{diag ? (diag.detector.detector_ready ? 'Ready' : 'Unavailable') : '—'}</div>
          <div className="metric-tile__sub">{diag?.detector.detector_status ?? 'Checking…'}</div>
        </div>
        <div className="metric-tile">
          <div className="metric-tile__label">Offline readiness</div>
          <div className="metric-tile__value">{offlineReadiness.ready ? 'Ready offline' : 'Online only'}</div>
          <div className="metric-tile__sub">{offlineReadiness.reason}</div>
        </div>
        <div className="metric-tile">
          <div className="metric-tile__label">Pending sync ops</div>
          <div className="metric-tile__value">{pendingSyncCount}</div>
          <div className="metric-tile__sub">Operator: {auth.operatorKey}</div>
        </div>
        <div className="metric-tile">
          <div className="metric-tile__label">Host / Auth</div>
          <div className="metric-tile__value">{diag?.host_mode ?? '—'}</div>
          <div className="metric-tile__sub">Port {diag?.port ?? '—'} · Auth {diag?.require_auth ? 'ON' : 'OFF'}</div>
        </div>
      </div>

      {diag && (
        <div className="page__grid">
          <section className="card">
            <h2 className="card__title">AI &amp; Computer Vision Readiness</h2>
            <div className="table-wrap">
              <table className="table">
                <tbody>
                  <tr><td>Core Python</td><td>{diag.core_python_version} (OpenCV in core: {flagBadge(diag.detector.core_opencv_installed)})</td></tr>
                  <tr><td>Isolated vision environment</td><td>{flagBadge(diag.detector.vision_environment_available)} {diag.detector.vision_python_version ? `Python ${diag.detector.vision_python_version}` : ''}</td></tr>
                  <tr><td>Vision OpenCV</td><td>{flagBadge(diag.detector.vision_opencv_available)}</td></tr>
                  <tr><td>PyTorch / Torchvision</td><td>{flagBadge(diag.detector.pytorch_available, diag.detector.pytorch_available ? 'torch OK' : 'No')} {flagBadge(diag.detector.torchvision_available, diag.detector.torchvision_available ? 'torchvision OK' : 'No')}</td></tr>
                  <tr><td>Ultralytics YOLO / ByteTrack</td><td>{flagBadge(diag.detector.yolo_available, diag.detector.yolo_available ? 'YOLO OK' : 'No')} {flagBadge(diag.detector.bytetrack_available, diag.detector.bytetrack_available ? 'ByteTrack OK' : 'No')}</td></tr>
                  <tr><td>Video decoder (PyAV)</td><td>{flagBadge(diag.detector.video_decoder_available)}</td></tr>
                  <tr><td>Model file present</td><td>{flagBadge(diag.detector.model_file_present)} {diag.detector.active_model ?? ''}</td></tr>
                  <tr><td>SHA-256 checksum valid</td><td>{flagBadge(diag.detector.model_checksum_valid)}</td></tr>
                  <tr><td>Last model load / inference test</td><td>{flagBadge(diag.detector.model_load_successful, diag.detector.model_load_successful ? 'Load OK' : 'Pending')} {flagBadge(diag.detector.inference_test_passed, diag.detector.inference_test_passed ? 'Test passed' : 'Pending')}</td></tr>
                </tbody>
              </table>
            </div>
            {diag.detector.opencv_conflict_warning && (
              <div className="notice notice--warning" style={{ marginTop: '0.75rem', marginBottom: 0 }}>
                {diag.detector.opencv_conflict_warning}
              </div>
            )}
            {diag.recovery_steps.length > 0 && (
              <div className="notice notice--info" style={{ marginTop: '0.75rem', marginBottom: 0 }}>
                <strong>Recovery steps:</strong>
                <ul style={{ margin: '0.25rem 0 0', paddingLeft: '1.2rem' }}>
                  {diag.recovery_steps.map((s, i) => <li key={i}>{s}</li>)}
                </ul>
              </div>
            )}
          </section>

          <section className="card card--sand">
            <h2 className="card__title">Last YOLO CPU Self-Test</h2>
            {diag.detector.last_self_test ? (
              <>
                <p style={{ fontSize: '0.86rem' }}>
                  Model: <strong>{diag.detector.last_self_test.model_name}</strong> ({diag.detector.last_self_test.model_version})<br />
                  Device: <strong>{diag.detector.last_self_test.device}</strong> · Latency: <strong>{diag.detector.last_self_test.inference_ms} ms</strong><br />
                  Source image: <strong>{diag.detector.last_self_test.source_image}</strong><br />
                  Detections: <strong>{diag.detector.last_self_test.vehicle_detections.map((d) => `${d.class} (${(d.confidence * 100).toFixed(1)}%)`).join(', ') || 'none'}</strong>
                </p>
                {activeProject && (
                  <img
                    src={`/api/v1/projects/${activeProject.id}/video/self-test/image?k=${testImgKey}`}
                    alt="YOLO self-test annotated output"
                    style={{ maxWidth: '100%', maxHeight: '18rem', borderRadius: '12px', border: '1px solid var(--color-border)' }}
                  />
                )}
                <p className="muted" style={{ fontSize: '0.78rem', marginTop: '0.5rem', marginBottom: 0 }}>
                  Reference image smoke test only — never reported as rural road accuracy.
                </p>
              </>
            ) : (
              <p className="muted">No self-test recorded yet. Click <strong>Run YOLO self-test</strong> above when a project is selected.</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
