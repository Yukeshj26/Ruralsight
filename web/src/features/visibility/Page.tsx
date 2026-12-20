import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiGet, apiPost } from '../../api/client';
import type { Project, ResultEnvelope, Site } from '../../api/types';
import { useShell } from '../../app/Shell';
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

function ClearCornerSvg({ obstacles, solved }: { obstacles: ObstacleInput[]; solved: SolveResult }) {
  const W = 800;
  const H = 300;
  const maxX = Math.max(42, solved.window_m + 2);
  const maxY = Math.max(13, solved.left_lane_m + 2);
  const sx = (x: number) => 400 + (x / maxX) * 380;
  const sy = (y: number) => 270 - (y / maxY) * 240;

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

  const roadBottom = sy(solved.near_edge_m);
  const roadTop = sy(solved.left_lane_m + 2);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Junction visibility diagram" style={{ display: 'block', background: '#faf7f2', borderRadius: '12px', border: '1px solid #e0d7c9' }}>
      <defs>
        <pattern id="blockedHatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="8" height="8" fill="#fbe9e7" fillOpacity="0.65" />
          <line x1="0" y1="0" x2="0" y2="8" stroke="#99251b" strokeWidth="2" strokeOpacity="0.45" />
        </pattern>
      </defs>
      <rect x="0" y={roadTop} width={W} height={Math.max(12, roadBottom - roadTop)} fill="#e6e1d7" />
      <line x1="0" y1={sy(solved.right_lane_m)} x2={W} y2={sy(solved.right_lane_m)} stroke="#665e53" strokeDasharray="8 8" strokeWidth="1.5" />
      <line x1="0" y1={sy(solved.left_lane_m)} x2={W} y2={sy(solved.left_lane_m)} stroke="#665e53" strokeDasharray="8 8" strokeWidth="1.5" />
      {drawSideCones('left', solved.left)}
      {drawSideCones('right', solved.right)}
      {obstacles.map((o) => {
        const sign = o.side === 'right' ? 1 : -1;
        const x1 = sx(sign * o.bounds[0]);
        const x2 = sx(sign * o.bounds[1]);
        const leftX = Math.min(x1, x2);
        const w = Math.max(4, Math.abs(x2 - x1));
        const yTop = sy(o.bounds[3]);
        const h = Math.max(4, Math.abs(sy(o.bounds[2]) - yTop));
        return (
          <g key={o.id}>
            <rect x={leftX} y={yTop} width={w} height={h} fill="#c4714a" fillOpacity="0.9" stroke="#2c2c2c" strokeWidth="1.2" rx="3" />
            <text x={leftX + w / 2} y={yTop + h / 2 + 4} textAnchor="middle" fontSize="11" fill="#fff" fontWeight="600">
              {o.label || o.id}
            </text>
          </g>
        );
      })}
      <circle cx={sx(0)} cy={sy(0)} r="7" fill="#2c2c2c" stroke="#fff" strokeWidth="2" />
      <text x={sx(0)} y={sy(0) + 18} textAnchor="middle" fontSize="11" fontWeight="600" fill="#2c2c2c">Observer</text>
    </svg>
  );
}

function parsePos(s: string): number | null {
  const t = s.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function VisibilityPage() {
  const { activeProject, activeSite } = useShell();
  if (!activeProject) {
    return (
      <EmptyState
        title="No projects available"
        body="Create a project to assess junction visibility."
        action={<Link className="button button--primary" to="/settings">Create a project</Link>}
      />
    );
  }
  return <VisibilityEditor key={`${activeProject.id}:${activeSite?.id ?? 'none'}`} project={activeProject} site={activeSite} />;
}

function VisibilityEditor({ project, site }: { project: Project; site: Site | null }) {
  const [nearEdgeStr, setNearEdgeStr] = useState('');
  const [rightLaneStr, setRightLaneStr] = useState('');
  const [leftLaneStr, setLeftLaneStr] = useState('');
  const [windowStr, setWindowStr] = useState('40');
  const [geomSource, setGeomSource] = useState('');
  const [setbackM, setSetbackM] = useState(0);
  const [obstacles, setObstacles] = useState<ObstacleInput[]>([]);
  const [solved, setSolved] = useState<SolveResult | null>(null);
  const [layouts, setLayouts] = useState<SavedLayout[]>([]);
  const [comparisons, setComparisons] = useState<SavedComparison[]>([]);
  const [customId, setCustomId] = useState('');
  const [customSide, setCustomSide] = useState<'left' | 'right'>('right');
  const [customBounds, setCustomBounds] = useState<[string, string, string, string]>(['', '', '', '']);
  const [saveName, setSaveName] = useState('');
  const [saveAsBaseline, setSaveAsBaseline] = useState(true);
  const [layoutOrigin, setLayoutOrigin] = useState<'measured' | 'assumed'>('measured');
  const [cmpBase, setCmpBase] = useState('');
  const [cmpProp, setCmpProp] = useState('');
  const [cmpName, setCmpName] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const seqRef = useRef(0);

  const nearVal = parsePos(nearEdgeStr);
  const rightVal = parsePos(rightLaneStr);
  const leftVal = parsePos(leftLaneStr);
  const windowVal = parsePos(windowStr);
  const geomReady = nearVal !== null && rightVal !== null && leftVal !== null && windowVal !== null;

  const solveNow = useCallback(async (obs: ObstacleInput[], sb: number) => {
    if (nearVal === null || rightVal === null || leftVal === null || windowVal === null) return;
    const seq = ++seqRef.current;
    try {
      const res = await apiPost<ResultEnvelope<SolveResult>>(
        `/projects/${project.id}/visibility/solve`,
        {
          near_edge_m: nearVal,
          right_lane_m: rightVal,
          left_lane_m: leftVal,
          window_m: windowVal,
          setback_m: sb,
          obstacles: obs,
          client_seq: seq,
          include_ablation: true,
        },
      );
      if (seq === seqRef.current) {
        setSolved(res.data);
        setErr(null);
      }
    } catch (e) {
      if (seq === seqRef.current) setErr(e instanceof Error ? e.message : 'Invalid measurements.');
    }
  }, [project.id, nearVal, rightVal, leftVal, windowVal]);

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
    try {
      const [lRes, cRes] = await Promise.all([
        apiGet<ResultEnvelope<SavedLayout[]>>(`/projects/${project.id}/sites/${site.id}/layouts`),
        apiGet<ResultEnvelope<SavedComparison[]>>(`/projects/${project.id}/sites/${site.id}/layouts/comparisons`),
      ]);
      setLayouts(lRes.data);
      setComparisons(cRes.data);
      if (lRes.data[0]) setCmpBase((prev) => (lRes.data.some((l) => l.id === prev) ? prev : lRes.data[0]!.id));
      if (lRes.data[1]) setCmpProp((prev) => (lRes.data.some((l) => l.id === prev) ? prev : lRes.data[1]!.id));
    } catch {
      setLayouts([]);
      setComparisons([]);
    }
  }, [project.id, site]);

  useEffect(() => {
    void loadLayouts();
  }, [loadLayouts]);

  const addObstacle = (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const id = customId.trim().replace(/\s+/g, '_');
    if (!id) {
      setErr('Enter an obstruction name.');
      return;
    }
    if (customBounds.some((v) => v.trim() === '' || !Number.isFinite(Number(v)))) {
      setErr('Enter all four measured bounds (m).');
      return;
    }
    const b = customBounds.map(Number) as [number, number, number, number];
    setObstacles((prev) => [...prev.filter((o) => o.id !== id), { id, side: customSide, bounds: b, label: id }]);
    setCustomId('');
    setCustomBounds(['', '', '', '']);
  };

  const saveLayout = async () => {
    if (!site || !geomReady || nearVal === null || rightVal === null || leftVal === null || windowVal === null) return;
    if (!geomSource.trim()) {
      setErr('Enter the measurement source under Road dimensions.');
      return;
    }
    if (!saveName.trim()) {
      setErr('Enter a name for this assessment.');
      return;
    }
    setErr(null);
    setMsg(null);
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
        origin: layoutOrigin,
        source: geomSource.trim(),
      });
      setMsg('Assessment saved.');
      setSaveName('');
      void loadLayouts();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save assessment.');
    }
  };

  const saveComparison = async () => {
    if (!site || !cmpBase || !cmpProp) return;
    try {
      await apiPost(`/projects/${project.id}/sites/${site.id}/layouts/compare`, {
        name: cmpName.trim() || 'Before and after comparison',
        baseline_layout_id: cmpBase,
        proposed_layout_id: cmpProp,
        actor_role: 'field_officer',
      });
      setMsg('Comparison saved.');
      setCmpName('');
      void loadLayouts();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Comparison failed.');
    }
  };

  return (
    <div className="stack">
      {err && <div className="notice notice--error">{err}</div>}
      {msg && <div className="notice notice--success">{msg}</div>}

      <section className="card stack">
        <div>
          <h2 className="card__title" style={{ marginBottom: '0.2rem' }}>Junction visibility</h2>
          <p className="muted" style={{ margin: 0, fontSize: '0.9rem' }}>
            Enter measured distances to see left and right unobstructed sight lines.
          </p>
        </div>

        <div className="form__row">
          <div className="form__field"><label className="form__label" htmlFor="cc-near">Road edge (m)</label><input id="cc-near" type="number" step="0.1" className="input" value={nearEdgeStr} onChange={(e) => setNearEdgeStr(e.target.value)} placeholder="e.g. 5" /></div>
          <div className="form__field"><label className="form__label" htmlFor="cc-right">Right lane (m)</label><input id="cc-right" type="number" step="0.1" className="input" value={rightLaneStr} onChange={(e) => setRightLaneStr(e.target.value)} placeholder="e.g. 7" /></div>
          <div className="form__field"><label className="form__label" htmlFor="cc-left">Left lane (m)</label><input id="cc-left" type="number" step="0.1" className="input" value={leftLaneStr} onChange={(e) => setLeftLaneStr(e.target.value)} placeholder="e.g. 11" /></div>
          <div className="form__field"><label className="form__label" htmlFor="cc-src">Source</label><input id="cc-src" className="input" value={geomSource} onChange={(e) => setGeomSource(e.target.value)} placeholder="e.g. steel tape" /></div>
        </div>

        {solved ? (
          <>
            <div className="form__row">
              <div className="card card--sand" style={{ padding: '1rem' }}>
                <div className="muted" style={{ fontSize: '0.82rem' }}>Left visibility</div>
                <strong style={{ fontSize: '1.5rem' }}>{solved.left.uninterrupted_m.toFixed(1)} m</strong>
              </div>
              <div className="card card--sand" style={{ padding: '1rem' }}>
                <div className="muted" style={{ fontSize: '0.82rem' }}>Right visibility</div>
                <strong style={{ fontSize: '1.5rem' }}>{solved.right.uninterrupted_m.toFixed(1)} m</strong>
              </div>
            </div>
            <ClearCornerSvg obstacles={obstacles} solved={solved} />
          </>
        ) : (
          <p className="muted" style={{ margin: 0 }}>Enter measured road distances above to render the junction diagram.</p>
        )}
      </section>

      <section className="card stack">
        <h3 style={{ margin: 0, fontSize: '1.05rem' }}>Add obstruction</h3>
        <form className="form" onSubmit={addObstacle}>
          <div className="form__row">
            <input className="input" aria-label="Obstruction name" placeholder="e.g. hedge or parked bus" value={customId} onChange={(e) => setCustomId(e.target.value)} required />
            <select className="select" aria-label="Side" value={customSide} onChange={(e) => setCustomSide(e.target.value as 'left' | 'right')}>
              <option value="right">Right</option>
              <option value="left">Left</option>
            </select>
          </div>
          <div className="form__row">
            {(['Start x (m)', 'End x (m)', 'Near y (m)', 'Far y (m)'] as const).map((lbl, idx) => (
              <div key={lbl} className="form__field">
                <label className="form__label" style={{ fontSize: '0.78rem' }}>{lbl}</label>
                <input
                  type="number"
                  step="0.1"
                  className="input"
                  value={customBounds[idx]}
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
            <button type="submit" className="button button--secondary button--small">Add obstruction</button>
            {obstacles.length > 0 && (
              <button type="button" className="button button--ghost button--small" onClick={() => setObstacles([])}>Clear all</button>
            )}
          </div>
        </form>

        {site && (
          <div className="form__row" style={{ alignItems: 'end', borderTop: '1px solid var(--color-border)', paddingTop: '1rem' }}>
            <div className="form__field">
              <label className="form__label" htmlFor="cc-save-name">Save assessment</label>
              <input id="cc-save-name" className="input" value={saveName} onChange={(e) => setSaveName(e.target.value)} placeholder="e.g. Current junction" />
            </div>
            <select className="select" aria-label="Assessment type" value={layoutOrigin} onChange={(e) => setLayoutOrigin(e.target.value as 'measured' | 'assumed')}>
              <option value="measured">Measured condition</option>
              <option value="assumed">Hypothetical change</option>
            </select>
            <button type="button" className="button button--primary" disabled={!geomReady} onClick={() => void saveLayout()}>
              Save assessment
            </button>
          </div>
        )}
      </section>

      {layouts.length >= 2 && (
        <section className="card stack">
          <h3 style={{ margin: 0, fontSize: '1.05rem' }}>Compare changes</h3>
          <div className="form__row" style={{ alignItems: 'end' }}>
            <select className="select" aria-label="Before layout" value={cmpBase} onChange={(e) => setCmpBase(e.target.value)}>
              {layouts.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
            <select className="select" aria-label="After layout" value={cmpProp} onChange={(e) => setCmpProp(e.target.value)}>
              {layouts.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
            <input className="input" placeholder="Comparison label" value={cmpName} onChange={(e) => setCmpName(e.target.value)} />
            <button type="button" className="button button--sage" onClick={() => void saveComparison()}>Compare</button>
          </div>
          {comparisons.length > 0 && (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Comparison</th><th>Left change</th><th>Right change</th></tr></thead>
                <tbody>
                  {comparisons.map((c) => (
                    <tr key={c.id}>
                      <td>{c.name}</td>
                      <td>{c.delta_left_m >= 0 ? '+' : ''}{c.delta_left_m.toFixed(1)} m</td>
                      <td>{c.delta_right_m >= 0 ? '+' : ''}{c.delta_right_m.toFixed(1)} m</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <details className="disclosure">
        <summary className="disclosure__summary">Advanced details</summary>
        <div className="disclosure__body stack">
          <div className="form__row">
            <div className="form__field">
              <label className="form__label" htmlFor="cc-win">View window (m)</label>
              <input id="cc-win" type="number" step="1" className="input" value={windowStr} onChange={(e) => setWindowStr(e.target.value)} />
            </div>
            <div className="form__field">
              <label className="form__label" htmlFor="cc-setback">Observer setback (m)</label>
              <input id="cc-setback" type="number" step="0.5" min="0" max="4" className="input" value={setbackM} onChange={(e) => setSetbackM(Number(e.target.value))} />
            </div>
          </div>
          <label className="row-wrap" style={{ fontSize: '0.86rem' }}>
            <input type="checkbox" checked={saveAsBaseline} onChange={(e) => setSaveAsBaseline(e.target.checked)} />
            <span>Mark saved assessment as measured baseline</span>
          </label>
          {solved && (
            <>
              <p className="muted" style={{ fontSize: '0.84rem', margin: 0 }}>{solved.limitations}</p>
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Side</th><th>Segment</th><th>Start (m)</th><th>End (m)</th><th>Blockers</th></tr></thead>
                  <tbody>
                    {(['left', 'right'] as const).map((side) => (
                      <Fragment key={side}>
                        {solved[side].visible_intervals.map((v, i) => (
                          <tr key={`${side}-v-${i}`}><td>{side}</td><td><StatusBadge tone="success">Visible</StatusBadge></td><td>{v.start_m.toFixed(2)}</td><td>{v.end_m.toFixed(2)}</td><td>—</td></tr>
                        ))}
                        {solved[side].blocked_intervals.map((b, i) => (
                          <tr key={`${side}-b-${i}`}><td>{side}</td><td><StatusBadge tone="danger">Blocked</StatusBadge></td><td>{b.start_m.toFixed(2)}</td><td>{b.end_m.toFixed(2)}</td><td>{b.blocker_ids.join(', ')}</td></tr>
                        ))}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </details>
    </div>
  );
}
