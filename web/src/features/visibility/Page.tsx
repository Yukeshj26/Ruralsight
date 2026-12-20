import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiGet, apiPost } from '../../api/client';
import { useShell } from '../../app/Shell';
import type { Project, ResultEnvelope, Site } from '../../api/types';
import { EmptyState } from '../../components/EmptyState';
import { StatusBadge } from '../../components/StatusBadge';

interface ObstacleInput {
  id: string;
  side: 'left' | 'right';
  bounds: [number, number, number, number];
  label: string;
}

interface SideResult {
  lane_offset_m: number;
  window_m: number;
  first_block_m: number | null;
  uninterrupted_m: number;
  status: string;
  first_blocker_ids: string[];
  visible_intervals: { start_m: number; end_m: number }[];
  blocked_intervals: { start_m: number; end_m: number; blocker_ids: string[] }[];
}

interface AblationRow {
  removed_obstacle_id: string;
  label: string;
  side: string;
  added_left_m: number;
  added_right_m: number;
  total_added_m: number;
  masked_by_overlap: boolean;
  note: string;
}

interface SolveResult {
  input_hash: string;
  near_edge_m: number;
  right_lane_m: number;
  left_lane_m: number;
  window_m: number;
  left: SideResult;
  right: SideResult;
  limitations: string;
  ablation: AblationRow[];
  client_seq?: number;
}

interface SavedLayout {
  id: string;
  name: string;
  is_baseline: boolean;
  origin: string;
  near_edge_m: number;
  right_lane_m: number;
  left_lane_m: number;
  window_m: number;
  solved: SolveResult;
}

interface SavedComparison {
  id: string;
  name: string;
  delta_left_m: number;
  delta_right_m: number;
  created_at: string;
}

const DEMO_PRESETS: Record<string, ObstacleInput[]> = {
  pickup: [
    { id: 'bus', side: 'right', bounds: [9, 19, 2, 4.5], label: 'Stopped bus' },
    { id: 'hedge', side: 'right', bounds: [5, 8, 0.3, 1.4], label: 'Roadside hedge' },
  ],
  market: [
    { id: 'bus', side: 'right', bounds: [9, 19, 2, 4.5], label: 'Stopped bus' },
    { id: 'hedge', side: 'right', bounds: [5, 8, 0.3, 1.4], label: 'Roadside hedge' },
    { id: 'stall', side: 'left', bounds: [6, 9.6, 1, 3], label: 'Market stall' },
  ],
  bus_moved: [
    { id: 'bus', side: 'right', bounds: [22, 32, 2, 4.5], label: 'Bus moved (22 m)' },
    { id: 'hedge', side: 'right', bounds: [5, 8, 0.3, 1.4], label: 'Roadside hedge' },
  ],
  open: [],
};

function ClearCornerSvg({ obstacles, solved }: { obstacles: ObstacleInput[]; solved: SolveResult }) {
  const W = 800;
  const H = 315;
  const maxX = Math.max(42, solved.window_m + 2);
  const maxY = Math.max(13, solved.left_lane_m + 2);
  const sx = (x: number) => 400 + (x / maxX) * 380;
  const sy = (y: number) => 282 - (y / maxY) * 255;

  const drawSideCones = (side: 'left' | 'right', res: SideResult) => {
    const sign = side === 'right' ? 1 : -1;
    const laneY = res.lane_offset_m;
    return (
      <g>
        {res.visible_intervals.map((seg, i) => (
          <polygon
            key={`${side}-v-${i}`}
            points={`${sx(0)},${sy(0)} ${sx(sign * seg.start_m)},${sy(laneY)} ${sx(sign * seg.end_m)},${sy(laneY)}`}
            fill="#4e7a54"
            fillOpacity="0.22"
            stroke="#4e7a54"
            strokeWidth="1"
          />
        ))}
        {res.blocked_intervals.map((seg, i) => (
          <polygon
            key={`${side}-b-${i}`}
            points={`${sx(0)},${sy(0)} ${sx(sign * seg.start_m)},${sy(laneY)} ${sx(sign * seg.end_m)},${sy(laneY)}`}
            fill="url(#blockedHatch)"
            stroke="#99251b"
            strokeWidth="1"
          />
        ))}
      </g>
    );
  };

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`ClearCorner plan: left uninterrupted ${solved.left.uninterrupted_m.toFixed(1)} m, right uninterrupted ${solved.right.uninterrupted_m.toFixed(1)} m`}
      style={{ width: '100%', height: 'auto', borderRadius: '16px', background: '#faf7f2', border: '1px solid var(--color-border)' }}
    >
      <defs>
        <pattern id="blockedHatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="8" height="8" fill="#c4714a" fillOpacity="0.18" />
          <line x1="0" y1="0" x2="0" y2="8" stroke="#99251b" strokeWidth="2" strokeOpacity="0.45" />
        </pattern>
      </defs>
      <rect x={sx(-maxX)} y={sy(solved.left_lane_m + 1.5)} width={sx(maxX) - sx(-maxX)} height={sy(solved.near_edge_m) - sy(solved.left_lane_m + 1.5)} fill="#e8e2d7" />
      <line x1={sx(-maxX)} y1={sy(solved.near_edge_m)} x2={sx(maxX)} y2={sy(solved.near_edge_m)} stroke="#2c2c2c" strokeWidth="2" />
      <line x1={sx(-maxX)} y1={sy(solved.right_lane_m)} x2={sx(maxX)} y2={sy(solved.right_lane_m)} stroke="#4e7a54" strokeDasharray="6 4" strokeWidth="1.5" />
      <line x1={sx(-maxX)} y1={sy(solved.left_lane_m)} x2={sx(maxX)} y2={sy(solved.left_lane_m)} stroke="#665e53" strokeDasharray="6 4" strokeWidth="1.5" />
      {[-40, -30, -20, -10, 0, 10, 20, 30, 40].map((d) => (
        <g key={d}>
          <line x1={sx(d)} y1={sy(solved.near_edge_m)} x2={sx(d)} y2={sy(solved.left_lane_m + 1.5)} stroke="#cbbda8" strokeWidth="0.7" />
          <text x={sx(d)} y={18} textAnchor="middle" fontSize="10" fill="#665e53">{Math.abs(d)} m</text>
        </g>
      ))}
      {drawSideCones('left', solved.left)}
      {drawSideCones('right', solved.right)}
      {obstacles.map((o) => {
        const sign = o.side === 'right' ? 1 : -1;
        const x1 = sx(sign * o.bounds[0]);
        const x2 = sx(sign * o.bounds[1]);
        const rx = Math.min(x1, x2);
        const rw = Math.abs(x2 - x1);
        const ry = sy(o.bounds[3]);
        const rh = sy(o.bounds[2]) - sy(o.bounds[3]);
        return (
          <g key={o.id}>
            <rect x={rx} y={ry} width={rw} height={Math.max(rh, 6)} rx="3" fill={o.id === 'bus' ? '#ac5832' : o.id === 'hedge' ? '#4e7a54' : '#87470b'} stroke="#2c2c2c" strokeWidth="1.2" />
            <text x={rx + rw / 2} y={ry - 4} textAnchor="middle" fontSize="10" fontWeight="600" fill="#2c2c2c">{o.id}</text>
          </g>
        );
      })}
      <circle cx={sx(0)} cy={sy(0)} r="7" fill="#2c2c2c" stroke="#fff" strokeWidth="2" />
      <text x={sx(0)} y={sy(0) + 19} textAnchor="middle" fontSize="11" fontWeight="700" fill="#2c2c2c">Waiting rider (0, 0)</text>
      <text x={sx(-maxX + 1)} y={sy(solved.left_lane_m) - 5} fontSize="10" fill="#444">Left lane (y={solved.left_lane_m} m)</text>
      <text x={sx(maxX - 1)} y={sy(solved.right_lane_m) - 5} textAnchor="end" fontSize="10" fill="#444">Right lane (y={solved.right_lane_m} m)</text>
    </svg>
  );
}

function parseGeomPositive(raw: string): number | null {
  const t = raw.trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function VisibilityPage() {
  const { activeProject, activeSite } = useShell();
  if (!activeProject) {
    return (
      <div className="page">
        <h1 className="page__title">
          Junction <span className="title-accent">ClearCorner</span>
        </h1>
        <EmptyState
          title="Select or create a project first"
          body="ClearCorner waits for project mode before loading geometry so synthetic presets never appear in FIELD."
          action={<Link className="button button--primary" to="/projects">Go to Projects</Link>}
        />
      </div>
    );
  }
  return <VisibilityEditor key={`${activeProject.id}:${activeProject.mode}`} project={activeProject} site={activeSite} />;
}

function VisibilityEditor({ project, site }: { project: Project; site: Site | null }) {
  const isDemo = project.mode === 'DEMO';
  const [nearEdgeStr, setNearEdgeStr] = useState(isDemo ? '5' : '');
  const [rightLaneStr, setRightLaneStr] = useState(isDemo ? '7' : '');
  const [leftLaneStr, setLeftLaneStr] = useState(isDemo ? '11' : '');
  const [windowStr, setWindowStr] = useState('40');
  const [geomSource, setGeomSource] = useState(isDemo ? 'DEMO synthetic geometry' : '');
  const [layoutOrigin, setLayoutOrigin] = useState<'assumed' | 'measured'>(isDemo ? 'assumed' : 'measured');
  const [saveAsBaseline, setSaveAsBaseline] = useState(false);

  const [obstacles, setObstacles] = useState<ObstacleInput[]>(
    isDemo ? (DEMO_PRESETS.pickup ?? []).map((o) => ({ ...o, bounds: [...o.bounds] as [number, number, number, number] })) : [],
  );
  const [setbackM, setSetbackM] = useState(0);
  const [solved, setSolved] = useState<SolveResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [layouts, setLayouts] = useState<SavedLayout[]>([]);
  const [comparisons, setComparisons] = useState<SavedComparison[]>([]);
  const [saveName, setSaveName] = useState(isDemo ? 'Proposed scenario' : '');
  const [cmpBase, setCmpBase] = useState('');
  const [cmpProp, setCmpProp] = useState('');
  const [cmpName, setCmpName] = useState('');
  const [customId, setCustomId] = useState('');
  const [customSide, setCustomSide] = useState<'left' | 'right'>('right');
  const [customBounds, setCustomBounds] = useState<[string, string, string, string]>(['', '', '', '']);
  const [msg, setMsg] = useState<string | null>(null);
  const seqRef = useRef(0);
  const loadEpochRef = useRef(0);

  const nearVal = parseGeomPositive(nearEdgeStr);
  const rightVal = parseGeomPositive(rightLaneStr);
  const leftVal = parseGeomPositive(leftLaneStr);
  const windowVal = parseGeomPositive(windowStr);
  const geomReady = nearVal !== null && rightVal !== null && leftVal !== null && windowVal !== null;

  const solveNow = useCallback(
    async (obs: ObstacleInput[], setback: number) => {
      if (nearVal === null || rightVal === null || leftVal === null || windowVal === null) {
        setSolved(null);
        return;
      }
      const mySeq = ++seqRef.current;
      try {
        const res = await apiPost<ResultEnvelope<SolveResult>>(
          `/projects/${project.id}/visibility/solve`,
          {
            near_edge_m: nearVal,
            right_lane_m: rightVal,
            left_lane_m: leftVal,
            window_m: windowVal,
            setback_m: setback,
            obstacles: obs,
            client_seq: mySeq,
            include_ablation: true,
          },
        );
        if (mySeq !== seqRef.current) return;
        setSolved(res.data);
        setError(null);
      } catch (err) {
        if (mySeq !== seqRef.current) return;
        setError(err instanceof Error ? err.message : 'Invalid geometry.');
      }
    },
    [project.id, nearVal, rightVal, leftVal, windowVal],
  );

  useEffect(() => {
    if (!geomReady) {
      setSolved(null);
      return;
    }
    void solveNow(obstacles, setbackM);
  }, [geomReady, obstacles, setbackM, solveNow]);

  const loadLayouts = useCallback(async () => {
    if (!site) {
      setLayouts([]);
      setComparisons([]);
      return;
    }
    const ep = ++loadEpochRef.current;
    try {
      const [lRes, cRes] = await Promise.all([
        apiGet<ResultEnvelope<SavedLayout[]>>(`/projects/${project.id}/sites/${site.id}/layouts`),
        apiGet<ResultEnvelope<SavedComparison[]>>(`/projects/${project.id}/sites/${site.id}/layouts/comparisons`),
      ]);
      if (ep !== loadEpochRef.current) return;
      setLayouts(lRes.data);
      setComparisons(cRes.data);
      if (lRes.data[0]) setCmpBase((prev) => (lRes.data.some((l) => l.id === prev) ? prev : lRes.data[0]!.id));
      if (lRes.data[1]) setCmpProp((prev) => (lRes.data.some((l) => l.id === prev) ? prev : lRes.data[1]!.id));
    } catch {
      if (ep !== loadEpochRef.current) return;
      setLayouts([]);
      setComparisons([]);
    }
  }, [project.id, site]);

  useEffect(() => {
    void loadLayouts();
  }, [loadLayouts]);

  const applyPreset = (key: string) => {
    if (!isDemo) return;
    setNearEdgeStr('5');
    setRightLaneStr('7');
    setLeftLaneStr('11');
    setWindowStr('40');
    setObstacles((DEMO_PRESETS[key] ?? []).map((o) => ({ ...o, bounds: [...o.bounds] as [number, number, number, number] })));
    setSetbackM(0);
    setMsg(null);
  };

  const updateBusX = (newX: number) => {
    setObstacles((prev) => prev.map((o) => (o.id === 'bus' ? { ...o, bounds: [newX, newX + 10, o.bounds[2], o.bounds[3]] } : o)));
  };

  const toggleObstacle = (key: 'bus' | 'hedge' | 'stall') => {
    if (!isDemo) return;
    setObstacles((prev) => {
      if (prev.some((o) => o.id === key)) return prev.filter((o) => o.id !== key);
      const template = DEMO_PRESETS.market?.find((o) => o.id === key);
      return template ? [...prev, { ...template, bounds: [...template.bounds] as [number, number, number, number] }] : prev;
    });
  };

  const addCustomObstacle = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const id = customId.trim().replace(/\s+/g, '_');
    if (!id) {
      setError('Enter an obstacle ID.');
      return;
    }
    const nums = customBounds.map((v) => v.trim());
    if (nums.some((v) => v === '' || !Number.isFinite(Number(v)))) {
      setError('Enter all four measured obstacle bounds (x_min, x_max, y_min, y_max). Blank is never treated as zero.');
      return;
    }
    const b = nums.map(Number) as [number, number, number, number];
    setObstacles((prev) => [
      ...prev.filter((o) => o.id !== id),
      { id, side: customSide, bounds: b, label: id },
    ]);
    setCustomId('');
    setCustomBounds(['', '', '', '']);
  };

  const saveLayout = async () => {
    if (!site || !geomReady || nearVal === null || rightVal === null || leftVal === null || windowVal === null) {
      setError('Enter all road dimensions before saving a ClearCorner layout.');
      return;
    }
    if (!isDemo && !geomSource.trim()) {
      setError('Enter the geometry measurement source before saving in FIELD mode.');
      return;
    }
    if (!saveName.trim()) {
      setError('Enter a name for this scenario/layout.');
      return;
    }
    setMsg(null);
    setError(null);
    try {
      await apiPost(`/projects/${project.id}/sites/${site.id}/layouts`, {
        name: saveName.trim(),
        is_baseline: saveAsBaseline,
        near_edge_m: nearVal,
        right_lane_m: rightVal,
        left_lane_m: leftVal,
        window_m: windowVal,
        setback_m: setbackM,
        obstacles,
        origin: isDemo ? 'simulated' : layoutOrigin,
        source: geomSource.trim() || 'ClearCorner interactive editor',
      });
      setMsg(`Saved "${saveName.trim()}" to ${site.code}.`);
      setSaveName('');
      void loadLayouts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save layout.');
    }
  };

  const cloneLayout = async (layoutId: string, baseName: string) => {
    if (!site) return;
    try {
      await apiPost(`/projects/${project.id}/sites/${site.id}/layouts/${layoutId}/clone`, {
        name: `${baseName} (hypothetical copy)`,
      });
      setMsg(`Cloned "${baseName}" as a hypothetical scenario.`);
      void loadLayouts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Clone failed.');
    }
  };

  const saveComparison = async () => {
    if (!site || !cmpBase || !cmpProp) return;
    try {
      const label = cmpName.trim() || 'Hypothetical comparison';
      await apiPost(`/projects/${project.id}/sites/${site.id}/layouts/compare`, {
        name: label,
        baseline_layout_id: cmpBase,
        proposed_layout_id: cmpProp,
        actor_role: 'field_officer',
      });
      setMsg(`Saved comparison "${label}" linked to ${site.code}. Actual follow-up still requires fresh evidence.`);
      setCmpName('');
      void loadLayouts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Comparison failed.');
    }
  };

  const busObs = isDemo ? obstacles.find((o) => o.id === 'bus') : undefined;

  return (
    <div className="page">
      <h1 className="page__title">
        Junction <span className="title-accent">ClearCorner</span>
      </h1>
      <p className="page__lead">
        2D flat-plan sight-line analysis for {site ? `${site.code} — ${site.name}` : 'your site'}.
        No speed data required. Never produces a “safe to cross” decision.{' '}
        <StatusBadge tone="warning">Modelled scenario — even on measured sites</StatusBadge>
      </p>

      {isDemo && (
        <div className="row-wrap no-print" style={{ marginBottom: '1rem' }}>
          <button type="button" className="button button--secondary button--small" onClick={() => applyPreset('pickup')}>School pickup</button>
          <button type="button" className="button button--secondary button--small" onClick={() => applyPreset('market')}>Market day (all)</button>
          <button type="button" className="button button--secondary button--small" onClick={() => applyPreset('bus_moved')}>Bus moved (22 m + hedge)</button>
          <button type="button" className="button button--secondary button--small" onClick={() => applyPreset('open')}>Open roadside (none)</button>
          <button type="button" className="button button--ghost button--small" onClick={() => window.print()}>Print snapshot</button>
        </div>
      )}

      <section className="card card--sand no-print" style={{ marginBottom: '1rem' }}>
        <h2 className="card__title" style={{ marginBottom: '0.35rem' }}>
          {isDemo ? 'Road geometry (DEMO defaults editable)' : 'Measured road geometry (FIELD — required)'}
        </h2>
        <p className="muted" style={{ fontSize: '0.82rem', marginTop: 0 }}>
          Enter tape/survey distances from waiting rider (0, 0). The {windowStr || '—'} m view window is explicitly modelled. Never infer metres from an uncalibrated photo.
        </p>
        <div className="form__row">
          <div className="form__field">
            <label className="form__label" htmlFor="cc-near">Near road edge y (m)</label>
            <input id="cc-near" type="number" step="0.1" className="input" value={nearEdgeStr} onChange={(e) => setNearEdgeStr(e.target.value)} placeholder="e.g. measured m" />
          </div>
          <div className="form__field">
            <label className="form__label" htmlFor="cc-right">Right lane centre y (m)</label>
            <input id="cc-right" type="number" step="0.1" className="input" value={rightLaneStr} onChange={(e) => setRightLaneStr(e.target.value)} placeholder="e.g. measured m" />
          </div>
          <div className="form__field">
            <label className="form__label" htmlFor="cc-left">Left lane centre y (m)</label>
            <input id="cc-left" type="number" step="0.1" className="input" value={leftLaneStr} onChange={(e) => setLeftLaneStr(e.target.value)} placeholder="e.g. measured m" />
          </div>
          <div className="form__field">
            <label className="form__label" htmlFor="cc-win">Modelled view window (m)</label>
            <input id="cc-win" type="number" step="1" className="input" value={windowStr} onChange={(e) => setWindowStr(e.target.value)} placeholder="40" />
          </div>
          <div className="form__field">
            <label className="form__label" htmlFor="cc-src">Measurement source</label>
            <input id="cc-src" className="input" value={geomSource} onChange={(e) => setGeomSource(e.target.value)} placeholder="steel tape / survey sheet" />
          </div>
        </div>
      </section>

      {error && <div className="notice notice--error">{error}</div>}
      {msg && <div className="notice notice--success">{msg}</div>}

      {!geomReady && (
        <div className="notice notice--info">
          Enter near road edge, right lane centre, left lane centre, and modelled view window above to run ClearCorner geometry. No placeholder dimensions are assumed in FIELD mode.
        </div>
      )}

      {solved && (
        <>
          <div className="metrics-row">
            <div className="metric-tile">
              <div className="metric-tile__label">Left uninterrupted view</div>
              <div className="metric-tile__value">{solved.left.uninterrupted_m.toFixed(2)} m</div>
              <div className="metric-tile__sub">{solved.left.first_blocker_ids.length > 0 ? `First blocker: ${solved.left.first_blocker_ids.join(', ')}` : 'No block modelled in window'}</div>
            </div>
            <div className="metric-tile">
              <div className="metric-tile__label">Right uninterrupted view</div>
              <div className="metric-tile__value">{solved.right.uninterrupted_m.toFixed(2)} m</div>
              <div className="metric-tile__sub">{solved.right.first_blocker_ids.length > 0 ? `First blocker: ${solved.right.first_blocker_ids.join(', ')}` : 'No block modelled in window'}</div>
            </div>
            <div className="metric-tile">
              <div className="metric-tile__label">Modelled window</div>
              <div className="metric-tile__value">{solved.window_m} m</div>
              <div className="metric-tile__sub">Hash: <span className="mono">{solved.input_hash.slice(0, 8)}</span></div>
            </div>
          </div>

          <section className="card" style={{ marginBottom: '1rem' }}>
            <ClearCornerSvg obstacles={obstacles} solved={solved} />
            <p className="muted" style={{ fontSize: '0.82rem', marginTop: '0.6rem', marginBottom: 0 }}>{solved.limitations}</p>
          </section>
        </>
      )}

      <div className="page__grid">
        <section className="card no-print">
          <h2 className="card__title">Obstacles &amp; scenario controls</h2>
          <div className="form">
            {isDemo && (
              <div className="row-wrap">
                {(['bus', 'hedge', 'stall'] as const).map((k) => {
                  const active = obstacles.some((o) => o.id === k);
                  return (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={active}
                      className={`button button--small ${active ? 'button--sage' : 'button--secondary'}`}
                      onClick={() => toggleObstacle(k)}
                    >
                      {active ? '✓ ' : '+ '}{k}
                    </button>
                  );
                })}
              </div>
            )}
            {busObs && (
              <div className="form__field">
                <label className="form__label" htmlFor="bus-offset">Bus near offset x (m): <strong>{busObs.bounds[0]} m</strong></label>
                <input id="bus-offset" type="range" min="1" max="30" step="1" value={busObs.bounds[0]} onChange={(e) => updateBusX(Number(e.target.value))} />
              </div>
            )}
            <div className="form__field">
              <label className="form__label" htmlFor="rider-setback">Rider setback (m): <strong>{setbackM.toFixed(1)} m</strong></label>
              <input id="rider-setback" type="range" min="0" max="4" step="0.5" value={setbackM} onChange={(e) => setSetbackM(Number(e.target.value))} />
            </div>

            {site && (
              <div className="stack" style={{ gap: '0.45rem' }}>
                <div className="form__row">
                  <input className="input" aria-label="Layout name" value={saveName} onChange={(e) => setSaveName(e.target.value)} placeholder="Scenario / baseline name" />
                  <select className="select" aria-label="Layout origin" style={{ width: 'auto' }} value={layoutOrigin} onChange={(e) => setLayoutOrigin(e.target.value as 'assumed' | 'measured')}>
                    <option value="measured">Measured input</option>
                    <option value="assumed">Hypothetical scenario</option>
                  </select>
                </div>
                <label className="row-wrap" style={{ fontSize: '0.82rem', cursor: 'pointer' }}>
                  <input type="checkbox" checked={saveAsBaseline} onChange={(e) => setSaveAsBaseline(e.target.checked)} />
                  <span>Mark as baseline observation (do not invent a baseline if unsurveyed)</span>
                </label>
                <button type="button" className="button button--primary" disabled={!geomReady} onClick={() => void saveLayout()}>
                  Save scenario to {site.code}
                </button>
              </div>
            )}
          </div>

          <hr style={{ border: 0, borderTop: '1px solid var(--color-border)', margin: '1rem 0' }} />
          <h3 style={{ fontSize: '0.98rem' }}>Add custom rectangle obstacle</h3>
          <form className="form" onSubmit={addCustomObstacle}>
            <div className="form__row">
              <input className="input" aria-label="Obstacle ID" placeholder="e.g. signboard" value={customId} onChange={(e) => setCustomId(e.target.value)} required />
              <select className="select" aria-label="Obstacle side" value={customSide} onChange={(e) => setCustomSide(e.target.value as 'left' | 'right')}>
                <option value="right">right</option>
                <option value="left">left</option>
              </select>
            </div>
            <div className="form__row">
              {(['x_min', 'x_max', 'y_min', 'y_max'] as const).map((lbl, idx) => (
                <div key={lbl} className="form__field">
                  <label className="form__label" style={{ fontSize: '0.78rem' }}>{lbl} (m)</label>
                  <input
                    type="number"
                    step="0.1"
                    className="input"
                    value={customBounds[idx]}
                    placeholder="m"
                    onChange={(e) => {
                      const next = [...customBounds] as [string, string, string, string];
                      next[idx] = e.target.value;
                      setCustomBounds(next);
                    }}
                  />
                </div>
              ))}
            </div>
            <div className="row-wrap">
              <button type="submit" className="button button--secondary button--small">Add / replace obstacle</button>
              {obstacles.length > 0 && (
                <button type="button" className="button button--ghost button--small" onClick={() => setObstacles([])}>Clear obstacles</button>
              )}
            </div>
          </form>
        </section>

        <section className="card">
          <h2 className="card__title">Single-object removal impact</h2>
          <p className="card__subtitle">Recomputed removing one obstacle at a time to reveal overlapping blockers.</p>
          {!solved || solved.ablation.length === 0 ? (
            <p className="muted">No obstacles solved yet.</p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Remove</th><th>Added left</th><th>Added right</th><th>Overlap note</th></tr></thead>
                <tbody>
                  {solved.ablation.map((a) => (
                    <tr key={a.removed_obstacle_id}>
                      <td><strong>{a.removed_obstacle_id}</strong></td>
                      <td>+{a.added_left_m.toFixed(2)} m</td>
                      <td>+{a.added_right_m.toFixed(2)} m</td>
                      <td>{a.masked_by_overlap ? <StatusBadge tone="warning">Masked</StatusBadge> : <StatusBadge tone="success">Unblocks</StatusBadge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {solved && (
        <section className="card" style={{ marginTop: '1rem' }}>
          <h2 className="card__title">Text equivalent — sight-line intervals</h2>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Side</th><th>Type</th><th>Start (m)</th><th>End (m)</th><th>Blockers</th></tr></thead>
              <tbody>
                {(['left', 'right'] as const).map((side) => {
                  const sr = solved[side];
                  return (
                    <Fragment key={side}>
                      {sr.visible_intervals.map((v, i) => (
                        <tr key={`${side}-vis-${i}`}><td>{side}</td><td><StatusBadge tone="success">Visible</StatusBadge></td><td>{v.start_m.toFixed(4)}</td><td>{v.end_m.toFixed(4)}</td><td>—</td></tr>
                      ))}
                      {sr.blocked_intervals.map((b, i) => (
                        <tr key={`${side}-blk-${i}`}><td>{side}</td><td><StatusBadge tone="danger">Blocked</StatusBadge></td><td>{b.start_m.toFixed(4)}</td><td>{b.end_m.toFixed(4)}</td><td>{b.blocker_ids.join(', ')}</td></tr>
                      ))}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {layouts.length > 0 && (
        <section className="card card--sand" style={{ marginTop: '1rem' }}>
          <h2 className="card__title">Saved layouts &amp; hypothetical comparisons for {site?.code}</h2>
          <div className="table-wrap" style={{ marginBottom: '1rem' }}>
            <table className="table">
              <thead><tr><th>Name</th><th>Role / Origin</th><th>Geometry</th><th>Left (m)</th><th>Right (m)</th><th className="no-print">Action</th></tr></thead>
              <tbody>
                {layouts.map((l) => (
                  <tr key={l.id}>
                    <td><strong>{l.name}</strong></td>
                    <td><StatusBadge tone={l.is_baseline ? 'info' : 'neutral'}>{l.is_baseline ? 'Baseline' : 'Hypothetical'}</StatusBadge> <span className="muted" style={{ fontSize: '0.78rem' }}>({l.origin})</span></td>
                    <td className="muted" style={{ fontSize: '0.78rem' }}>{l.near_edge_m}/{l.right_lane_m}/{l.left_lane_m} m (win {l.window_m} m)</td>
                    <td>{l.solved.left.uninterrupted_m.toFixed(2)} m</td>
                    <td>{l.solved.right.uninterrupted_m.toFixed(2)} m</td>
                    <td className="no-print">
                      <button type="button" className="button button--small button--secondary" onClick={() => void cloneLayout(l.id, l.name)}>Clone</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {layouts.length >= 2 && (
            <div className="form__row no-print" style={{ marginBottom: '0.75rem', alignItems: 'end' }}>
              <div className="form__field">
                <label className="form__label">Reference layout</label>
                <select className="select" value={cmpBase} onChange={(e) => setCmpBase(e.target.value)}>
                  {layouts.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </div>
              <div className="form__field">
                <label className="form__label">Compared layout</label>
                <select className="select" value={cmpProp} onChange={(e) => setCmpProp(e.target.value)}>
                  {layouts.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </div>
              <div className="form__field">
                <label className="form__label">Comparison label</label>
                <input className="input" value={cmpName} onChange={(e) => setCmpName(e.target.value)} placeholder="e.g. Hedge trimmed (hypothetical)" />
              </div>
              <button type="button" className="button button--sage" onClick={() => void saveComparison()}>Save comparison</button>
            </div>
          )}

          {comparisons.length > 0 && (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Saved comparison (modelled only)</th><th>Left delta</th><th>Right delta</th></tr></thead>
                <tbody>
                  {comparisons.map((c) => (
                    <tr key={c.id}>
                      <td><strong>{c.name}</strong></td>
                      <td>{c.delta_left_m >= 0 ? '+' : ''}{c.delta_left_m.toFixed(2)} m</td>
                      <td>{c.delta_right_m >= 0 ? '+' : ''}{c.delta_right_m.toFixed(2)} m</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
