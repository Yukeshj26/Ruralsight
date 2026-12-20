import { useCallback, useEffect, useRef, useState } from 'react';
import { apiPut } from '../../api/client';
import { StatusBadge } from '../../components/StatusBadge';

export interface CalibrationData {
  measured_distance_m: number;
  distance_error_m: number;
  combined_time_error_s: number;
  entry_line: [[number, number], [number, number]];
  exit_line: [[number, number], [number, number]];
  lane?: string;
  direction?: string;
  fixed_camera_confirmed?: boolean;
  source: string;
}

interface CalibrationEditorProps {
  projectId: string;
  jobId: string;
  videoWidth: number | null;
  videoHeight: number | null;
  videoDurationS: number | null;
  initialCalibration: CalibrationData | null;
  onSaved: () => void;
  onClose: () => void;
}

type LineMode = 'entry' | 'exit';

export function CalibrationEditor({
  projectId,
  jobId,
  videoWidth,
  videoHeight,
  videoDurationS,
  initialCalibration,
  onSaved,
  onClose,
}: CalibrationEditorProps) {
  const [frameTimeS, setFrameTimeS] = useState(0);
  const [naturalW, setNaturalW] = useState(videoWidth || 640);
  const [naturalH, setNaturalH] = useState(videoHeight || 480);
  const [frameReady, setFrameReady] = useState(false);
  const [frameErr, setFrameErr] = useState<string | null>(null);

  const [mode, setMode] = useState<LineMode>('entry');
  const [entryPts, setEntryPts] = useState<[number, number][]>(
    initialCalibration?.entry_line ? [...initialCalibration.entry_line] : [],
  );
  const [exitPts, setExitPts] = useState<[number, number][]>(
    initialCalibration?.exit_line ? [...initialCalibration.exit_line] : [],
  );
  const [distanceM, setDistanceM] = useState(
    initialCalibration ? String(initialCalibration.measured_distance_m) : '',
  );
  const [distErrM, setDistErrM] = useState(
    initialCalibration ? String(initialCalibration.distance_error_m) : '',
  );
  const [timeErrS, setTimeErrS] = useState(
    initialCalibration ? String(initialCalibration.combined_time_error_s) : '0.04',
  );
  const [lane, setLane] = useState(initialCalibration?.lane ?? 'inbound_main');
  const [direction, setDirection] = useState<'inbound' | 'outbound'>(
    initialCalibration?.direction === 'outbound' ? 'outbound' : 'inbound',
  );
  const [source, setSource] = useState(initialCalibration?.source ?? '');
  const [fixedConfirmed, setFixedConfirmed] = useState(
    Boolean(initialCalibration?.fixed_camera_confirmed),
  );
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const svgRef = useRef<SVGSVGElement>(null);
  const frameUrl = `/api/v1/projects/${projectId}/video/jobs/${jobId}/preview-frame?t=${frameTimeS.toFixed(1)}`;

  useEffect(() => {
    setFrameErr(null);
    setFrameReady(false);
  }, [frameUrl]);

  const handleSvgClick = useCallback(
    (e: React.MouseEvent<SVGSVGElement>) => {
      const el = svgRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const px = Math.round(((e.clientX - rect.left) / rect.width) * naturalW);
      const py = Math.round(((e.clientY - rect.top) / rect.height) * naturalH);
      const clamped: [number, number] = [
        Math.max(0, Math.min(naturalW, px)),
        Math.max(0, Math.min(naturalH, py)),
      ];
      if (mode === 'entry') {
        setEntryPts((prev) => (prev.length >= 2 ? [clamped] : [...prev, clamped]));
      } else {
        setExitPts((prev) => (prev.length >= 2 ? [clamped] : [...prev, clamped]));
      }
      setMsg(null);
    },
    [mode, naturalW, naturalH],
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    if (entryPts.length !== 2 || exitPts.length !== 2) {
      setErr('Draw both Line A (entry) and Line B (exit) with 2 endpoints each on the reference frame.');
      return;
    }
    if (!fixedConfirmed) {
      setErr('Confirm that the camera was stationary during recording before saving calibration.');
      return;
    }
    const dRaw = distanceM.trim();
    const eRaw = distErrM.trim();
    const uRaw = timeErrS.trim();
    if (!dRaw || !eRaw || !uRaw) {
      setErr('Enter surveyed distance (m), distance error (m), and time error (s). Blank is never treated as zero.');
      return;
    }
    const d = Number(dRaw);
    const eM = Number(eRaw);
    const uS = Number(uRaw);
    if (!Number.isFinite(d) || d <= 0 || !Number.isFinite(eM) || eM < 0 || eM >= d || !Number.isFinite(uS) || uS < 0) {
      setErr('Check bounds: d > 0, 0 <= distance_error < d, and time_error >= 0.');
      return;
    }
    if (!source.trim()) {
      setErr('Enter the independent calibration source (e.g. steel tape measurement).');
      return;
    }
    setSaving(true);
    try {
      await apiPut(`/projects/${projectId}/video/jobs/${jobId}/calibration`, {
        measured_distance_m: d,
        distance_error_m: eM,
        combined_time_error_s: uS,
        entry_line: entryPts,
        exit_line: exitPts,
        lane: lane.trim() || 'inbound_main',
        direction,
        fixed_camera_confirmed: fixedConfirmed,
        source: source.trim(),
      });
      setMsg('Calibration saved. Any prior speed output is invalidated until reanalysis.');
      onSaved();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to save calibration.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card card--sand" style={{ marginTop: '0.75rem' }}>
      <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: '0.5rem' }}>
        <div>
          <h3 className="card__title" style={{ marginBottom: 0, fontSize: '1.05rem' }}>
            Interactive two-line calibration ({naturalW}×{naturalH} px)
          </h3>
          <p className="muted" style={{ margin: 0, fontSize: '0.8rem' }}>
            Click 2 points for Line A (entry) and 2 points for Line B (exit). Never infer metres from pixel gap alone.
          </p>
        </div>
        <button type="button" className="button button--ghost button--small" onClick={onClose}>Close</button>
      </div>

      <div className="row-wrap" style={{ marginBottom: '0.5rem' }}>
        <button
          type="button"
          className={`button button--small ${mode === 'entry' ? 'button--sage' : 'button--secondary'}`}
          onClick={() => setMode('entry')}
        >
          Draw Line A (entry: {entryPts.length}/2)
        </button>
        <button
          type="button"
          className={`button button--small ${mode === 'exit' ? 'button--primary' : 'button--secondary'}`}
          onClick={() => setMode('exit')}
        >
          Draw Line B (exit: {exitPts.length}/2)
        </button>
        <button
          type="button"
          className="button button--ghost button--small"
          onClick={() => { setEntryPts([]); setExitPts([]); }}
        >
          Reset lines
        </button>
        <label className="row-wrap" style={{ fontSize: '0.8rem', marginLeft: 'auto' }}>
          <span>Frame (s):</span>
          <input
            type="number"
            min="0"
            max={videoDurationS ? Math.floor(videoDurationS) : 180}
            step="0.5"
            className="input"
            style={{ width: '5rem', minHeight: '2rem', fontSize: '0.82rem' }}
            value={frameTimeS}
            onChange={(e) => setFrameTimeS(Math.max(0, Number(e.target.value) || 0))}
          />
        </label>
      </div>

      <div style={{ position: 'relative', maxWidth: '100%', background: '#222', borderRadius: '12px', overflow: 'hidden', border: '1px solid var(--color-border)' }}>
        <img
          src={frameUrl}
          alt="Video reference frame for calibration"
          style={{ width: '100%', display: frameReady ? 'block' : 'none', userSelect: 'none' }}
          onLoad={(ev) => {
            const img = ev.currentTarget;
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              setNaturalW(img.naturalWidth);
              setNaturalH(img.naturalHeight);
            }
            setFrameReady(true);
            setFrameErr(null);
          }}
          onError={() => {
            setFrameReady(false);
            setFrameErr('Preview frame unavailable (decoder may be missing). You can still enter exact pixel coordinates manually below.');
          }}
        />
        {!frameReady && (
          <div style={{ color: '#f2ede4', padding: '2rem 1rem', textAlign: 'center', fontSize: '0.84rem' }}>
            {frameErr ?? 'Loading reference frame from uploaded clip…'}
          </div>
        )}
        <svg
          ref={svgRef}
          viewBox={`0 0 ${naturalW} ${naturalH}`}
          onClick={handleSvgClick}
          role="img"
          aria-label="Interactive calibration line overlay"
          style={{
            position: frameReady ? 'absolute' : 'relative',
            inset: 0,
            width: '100%',
            height: frameReady ? '100%' : '12rem',
            cursor: 'crosshair',
            display: frameReady ? 'block' : 'none',
          }}
        >
          {entryPts.length === 2 && (
            <line x1={entryPts[0]![0]} y1={entryPts[0]![1]} x2={entryPts[1]![0]} y2={entryPts[1]![1]} stroke="#4e7a54" strokeWidth={Math.max(3, naturalW / 180)} />
          )}
          {entryPts.map((pt, i) => (
            <circle key={`a-${i}`} cx={pt[0]} cy={pt[1]} r={Math.max(5, naturalW / 100)} fill="#4e7a54" stroke="#fff" strokeWidth="2" />
          ))}
          {exitPts.length === 2 && (
            <line x1={exitPts[0]![0]} y1={exitPts[0]![1]} x2={exitPts[1]![0]} y2={exitPts[1]![1]} stroke="#c4714a" strokeWidth={Math.max(3, naturalW / 180)} />
          )}
          {exitPts.map((pt, i) => (
            <circle key={`b-${i}`} cx={pt[0]} cy={pt[1]} r={Math.max(5, naturalW / 100)} fill="#c4714a" stroke="#fff" strokeWidth="2" />
          ))}
        </svg>
      </div>

      <div className="row-wrap" style={{ marginTop: '0.5rem', fontSize: '0.78rem' }}>
        <StatusBadge tone={entryPts.length === 2 ? 'success' : 'neutral'}>
          Line A: {entryPts.length === 2 ? `(${entryPts[0]![0]},${entryPts[0]![1]}) → (${entryPts[1]![0]},${entryPts[1]![1]})` : 'unset'}
        </StatusBadge>
        <StatusBadge tone={exitPts.length === 2 ? 'success' : 'neutral'}>
          Line B: {exitPts.length === 2 ? `(${exitPts[0]![0]},${exitPts[0]![1]}) → (${exitPts[1]![0]},${exitPts[1]![1]})` : 'unset'}
        </StatusBadge>
      </div>

      {msg && <div className="notice notice--success" style={{ marginTop: '0.5rem' }}>{msg}</div>}
      {err && <div className="notice notice--error" style={{ marginTop: '0.5rem' }}>{err}</div>}

      <form className="form" style={{ marginTop: '0.65rem' }} onSubmit={handleSave}>
        <div className="form__row">
          <div className="form__field">
            <label className="form__label" htmlFor={`cal-d-${jobId}`}>Surveyed distance d (m)</label>
            <input id={`cal-d-${jobId}`} type="number" step="0.1" className="input" value={distanceM} onChange={(e) => setDistanceM(e.target.value)} placeholder="e.g. measured m" required />
          </div>
          <div className="form__field">
            <label className="form__label" htmlFor={`cal-e-${jobId}`}>Distance error e (m)</label>
            <input id={`cal-e-${jobId}`} type="number" step="0.01" className="input" value={distErrM} onChange={(e) => setDistErrM(e.target.value)} placeholder="e.g. 0.2" required />
          </div>
          <div className="form__field">
            <label className="form__label" htmlFor={`cal-u-${jobId}`}>Time error u (s)</label>
            <input id={`cal-u-${jobId}`} type="number" step="0.01" className="input" value={timeErrS} onChange={(e) => setTimeErrS(e.target.value)} placeholder="e.g. 0.04" required />
          </div>
          <div className="form__field">
            <label className="form__label" htmlFor={`cal-dir-${jobId}`}>Direction</label>
            <select id={`cal-dir-${jobId}`} className="select" value={direction} onChange={(e) => setDirection(e.target.value as 'inbound' | 'outbound')}>
              <option value="inbound">inbound</option>
              <option value="outbound">outbound</option>
            </select>
          </div>
        </div>
        <div className="form__row">
          <div className="form__field">
            <label className="form__label" htmlFor={`cal-lane-${jobId}`}>Lane label</label>
            <input id={`cal-lane-${jobId}`} className="input" value={lane} onChange={(e) => setLane(e.target.value)} />
          </div>
          <div className="form__field">
            <label className="form__label" htmlFor={`cal-src-${jobId}`}>Calibration source</label>
            <input id={`cal-src-${jobId}`} className="input" value={source} onChange={(e) => setSource(e.target.value)} placeholder="e.g. steel tape between road marks" required />
          </div>
        </div>
        <label className="row-wrap" style={{ fontSize: '0.82rem', cursor: 'pointer' }}>
          <input type="checkbox" checked={fixedConfirmed} onChange={(e) => setFixedConfirmed(e.target.checked)} />
          <span>I confirm the camera stayed fixed/stationary during recording (no handheld panning).</span>
        </label>
        <div>
          <button type="submit" className="button button--primary button--small" disabled={saving}>
            {saving ? 'Saving…' : 'Save calibration'}
          </button>
        </div>
      </form>
    </div>
  );
}
