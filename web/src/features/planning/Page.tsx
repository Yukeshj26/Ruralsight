import { useCallback, useEffect, useState } from 'react';
import { apiGet, apiPost } from '../../api/client';
import { useShell } from '../../app/Shell';
import type { ResultEnvelope } from '../../api/types';
import { StatusBadge } from '../../components/StatusBadge';

interface OptionRow {
  id: string;
  code: string;
  site_code: string;
  name: string;
  upfront_inr: number;
  annual_inr: number;
  low_points: number;
  high_points: number;
  price_confirmed: boolean;
  origin: string;
}

interface SavedPlan {
  id: string;
  name: string;
  state: string;
  budget_inr: number;
  selected_codes: string[];
  reviewer_role: string | null;
  revision: number;
}

interface PlanSolveResult {
  status: string;
  solver: string;
  budget_inr: number;
  reserve_inr: number;
  horizon_years: number;
  selected_ids: string[];
  total_cost_inr: number;
  remaining_inr: number;
  low_points_total: number;
  high_points_total: number;
  binding_constraints: string[];
  minimum_extra_inr: number | null;
  alternatives: { selected_ids: string[]; total_cost_inr: number; low_points_total: number }[];
  zero_effect_sensitivity: { note: string };
}

interface CameraResult {
  selected: { sites: string; dry_score: number; stress_score: number; min_score: number } | null;
  all_candidates: { sites: string; dry_score: number; stress_score: number; min_score: number }[];
  disclaimer: string;
}

function formatINR(val: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(val);
}

export function PlanningPage() {
  const { activeProject, activeSite } = useShell();
  const [options, setOptions] = useState<OptionRow[]>([]);
  const [savedPlans, setSavedPlans] = useState<SavedPlan[]>([]);
  const [budget, setBudget] = useState(activeProject?.mode === 'FIELD' ? 0 : 50000);
  const [reserve, setReserve] = useState(0);
  const [horizon, setHorizon] = useState(1);
  const [mandatory, setMandatory] = useState(activeProject?.mode === 'FIELD' ? '' : 'V01');
  const [plan, setPlan] = useState<PlanSolveResult | null>(null);
  const [requireAB, setRequireAB] = useState(false);
  const [camera, setCamera] = useState<CameraResult | null>(null);
  const isDemo = activeProject?.mode === 'DEMO';
  const [newCode, setNewCode] = useState(isDemo ? 'F' : '');
  const [newName, setNewName] = useState(isDemo ? 'Sign visibility study' : '');
  const [newUpfront, setNewUpfront] = useState(isDemo ? '9000' : '');
  const [newAnnual, setNewAnnual] = useState(isDemo ? '1000' : '');
  const [newLow, setNewLow] = useState(isDemo ? '3' : '');
  const [newHigh, setNewHigh] = useState(isDemo ? '5' : '');
  const [msg, setMsg] = useState<string | null>(null);

  const loadMeta = useCallback(() => {
    if (!activeProject) return;
    apiGet<ResultEnvelope<OptionRow[]>>(`/projects/${activeProject.id}/options`).then((r) => setOptions(r.data)).catch(() => setOptions([]));
    apiGet<ResultEnvelope<SavedPlan[]>>(`/projects/${activeProject.id}/plans`).then((r) => setSavedPlans(r.data)).catch(() => setSavedPlans([]));
  }, [activeProject]);

  const solve = useCallback(
    async (b: number, r: number, h: number, m: string, saveName?: string) => {
      if (!activeProject) return;
      const res = await apiPost<ResultEnvelope<PlanSolveResult>>(
        `/projects/${activeProject.id}/plans/solve`,
        {
          budget_inr: b,
          reserve_inr: r,
          horizon_years: h,
          mandatory_sites: m.split(',').map((s) => s.trim()).filter(Boolean),
          save_as_name: saveName,
        },
      );
      setPlan(res.data);
      if (saveName) {
        setMsg(`Saved proposed plan "${saveName}" and created draft work orders.`);
        loadMeta();
      }
    },
    [activeProject, loadMeta],
  );

  const runCamera = useCallback(
    async (reqAB: boolean) => {
      if (!activeProject) return;
      const res = await apiPost<ResultEnvelope<CameraResult>>(
        `/projects/${activeProject.id}/plans/camera-extension`,
        {
          sites: 'ABCDE', count: 3,
          pair_weights: { AB: 35, BC: 25, CD: 25, DE: 15 },
          dry: ['0.90', '0.90', '0.90', '0.90', '0.90'],
          stress: ['0.80', '0.35', '0.85', '0.80', '0.85'],
          required_pair: reqAB ? 'AB' : null,
        },
      );
      setCamera(res.data);
    },
    [activeProject],
  );

  useEffect(() => {
    if (!activeProject) return;
    loadMeta();
    if (activeProject.mode === 'DEMO') {
      setBudget(50000);
      setMandatory('V01');
      void solve(50000, reserve, horizon, 'V01');
      void runCamera(requireAB);
    } else {
      setBudget(0);
      setMandatory('');
      setNewCode('');
      setNewName('');
      setNewUpfront('');
      setNewAnnual('');
      setNewLow('');
      setNewHigh('');
      setPlan(null);
      setCamera(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProject?.id, activeProject?.mode]);

  const addOption = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !activeSite) return;
    setMsg(null);
    try {
      await apiPost(`/projects/${activeProject.id}/options`, {
        code: newCode,
        site_id: activeSite.id,
        name: newName,
        upfront_inr: Number(newUpfront),
        annual_inr: Number(newAnnual),
        low_points: Number(newLow),
        high_points: Number(newHigh),
        price_confirmed: true,
        origin: 'assumed',
      });
      setMsg(`Added option ${newCode} for ${activeSite.code}.`);
      loadMeta();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Could not add option.');
    }
  };

  const reviewSavedPlan = async (p: SavedPlan, state: 'approved' | 'deferred' | 'rejected') => {
    if (!activeProject) return;
    try {
      await apiPost(`/projects/${activeProject.id}/plans/${p.id}/review`, {
        state,
        reviewer_role: 'district_committee_chair',
        review_notes: `Reviewed as ${state}`,
        expected_revision: p.revision,
      });
      setMsg(`Plan "${p.name}" marked ${state}.`);
      loadMeta();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Plan review failed.');
    }
  };

  return (
    <div className="page">
      <h1 className="page__title">
        Intervention &amp; <span className="title-accent">budget planner</span>
      </h1>
      <p className="page__lead">
        Hard-cap INR planner with transparent committee priority points (unrelated to crash probability). Works with zero speed data.
      </p>

      {msg && <div className="notice notice--success">{msg}</div>}

      <section className="card" style={{ marginBottom: '1rem' }}>
        {activeProject?.mode === 'DEMO' && (
          <div className="row-wrap" style={{ marginBottom: '0.75rem' }}>
            <button type="button" className="button button--secondary button--small" onClick={() => { setBudget(50000); void solve(50000, reserve, horizon, mandatory); }}>₹50,000 demo</button>
            <button type="button" className="button button--secondary button--small" onClick={() => { setBudget(40000); void solve(40000, reserve, horizon, mandatory); }}>₹40,000 demo</button>
            <button type="button" className="button button--secondary button--small" onClick={() => { setBudget(14999); void solve(14999, reserve, horizon, mandatory); }}>₹14,999 infeasible</button>
          </div>
        )}

        <div className="form__row">
          <div className="form__field"><label className="form__label" htmlFor="pl-budget">Budget cap (INR)</label><input id="pl-budget" type="number" className="input" value={budget} onChange={(e) => setBudget(Number(e.target.value))} /></div>
          <div className="form__field"><label className="form__label" htmlFor="pl-reserve">Reserve (INR)</label><input id="pl-reserve" type="number" className="input" value={reserve} onChange={(e) => setReserve(Number(e.target.value))} /></div>
          <div className="form__field"><label className="form__label" htmlFor="pl-horizon">Horizon (years)</label><input id="pl-horizon" type="number" min="1" className="input" value={horizon} onChange={(e) => setHorizon(Math.max(1, Number(e.target.value)))} /></div>
          <div className="form__field"><label className="form__label" htmlFor="pl-mand">Mandatory sites</label><input id="pl-mand" className="input" value={mandatory} onChange={(e) => setMandatory(e.target.value)} /></div>
        </div>
        <div className="row-wrap" style={{ marginTop: '0.85rem' }}>
          <button type="button" className="button button--primary" onClick={() => void solve(budget, reserve, horizon, mandatory)}>Solve budget</button>
          <button type="button" className="button button--sage" onClick={() => void solve(budget, reserve, horizon, mandatory, `Plan ${formatINR(budget)}`)}>Save as draft work orders</button>
        </div>
      </section>

      {plan && (
        <section className="card" style={{ marginBottom: '1rem' }}>
          <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: '0.6rem' }}>
            <h2 className="card__title" style={{ marginBottom: 0 }}>Solver outcome</h2>
            <StatusBadge tone={plan.status === 'optimal' ? 'success' : 'danger'}>{plan.status} ({plan.solver})</StatusBadge>
          </div>
          {plan.status === 'infeasible' ? (
            <div className="notice notice--error" style={{ marginBottom: 0 }}>
              <strong>Infeasible under current constraints.</strong>{' '}
              {plan.minimum_extra_inr !== null && `Minimum additional budget needed: ${formatINR(plan.minimum_extra_inr)}. `}
              Binding: {plan.binding_constraints.join('; ')}.
            </div>
          ) : (
            <>
              <div className="metrics-row">
                <div className="metric-tile"><div className="metric-tile__label">Selected options</div><div className="metric-tile__value">{plan.selected_ids.join(' + ') || 'None'}</div></div>
                <div className="metric-tile"><div className="metric-tile__label">Total cost</div><div className="metric-tile__value">{formatINR(plan.total_cost_inr)}</div></div>
                <div className="metric-tile"><div className="metric-tile__label">Remaining</div><div className="metric-tile__value">{formatINR(plan.remaining_inr)}</div></div>
                <div className="metric-tile"><div className="metric-tile__label">Priority points (low–high)</div><div className="metric-tile__value">{plan.low_points_total}–{plan.high_points_total}</div></div>
              </div>
              {plan.alternatives.length > 0 && (
                <p className="muted" style={{ fontSize: '0.84rem' }}>
                  Top alternatives: {plan.alternatives.slice(0, 3).map((a) => `${a.selected_ids.join('+')} (${formatINR(a.total_cost_inr)}, ${a.low_points_total} pts)`).join(' · ')}
                </p>
              )}
              <p className="muted" style={{ fontSize: '0.84rem', marginBottom: 0 }}>{plan.zero_effect_sensitivity.note}</p>
            </>
          )}
        </section>
      )}

      <div className="page__grid">
        <section className="card">
          <h2 className="card__title">Option catalogue</h2>
          <div className="table-wrap" style={{ marginBottom: '1rem' }}>
            <table className="table">
              <thead><tr><th>ID</th><th>Site</th><th>Package</th><th>Cost ({horizon} yr)</th><th>Points</th></tr></thead>
              <tbody>
                {options.map((o) => {
                  const selected = plan?.selected_ids.includes(o.code);
                  return (
                    <tr key={o.id} className={selected ? 'is-selected' : undefined}>
                      <td><strong>{o.code}</strong></td>
                      <td>{o.site_code}</td>
                      <td>{o.name}</td>
                      <td>{formatINR(o.upfront_inr + horizon * o.annual_inr)}</td>
                      <td>{o.low_points}–{o.high_points}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {activeSite && (
            <form className="form" onSubmit={addOption}>
              <h3 style={{ fontSize: '0.96rem', margin: 0 }}>Add editable option ({activeSite.code})</h3>
              <div className="form__row">
                <input className="input" aria-label="Option code" value={newCode} onChange={(e) => setNewCode(e.target.value)} required />
                <input className="input" aria-label="Option name" value={newName} onChange={(e) => setNewName(e.target.value)} required />
              </div>
              <div className="form__row">
                <input type="number" min="0" className="input" aria-label="Upfront INR" placeholder="Upfront" value={newUpfront} onChange={(e) => setNewUpfront(e.target.value)} required />
                <input type="number" min="0" className="input" aria-label="Annual INR" placeholder="Annual" value={newAnnual} onChange={(e) => setNewAnnual(e.target.value)} required />
                <input type="number" min="0" className="input" aria-label="Low pts" value={newLow} onChange={(e) => setNewLow(e.target.value)} required />
                <input type="number" min="0" className="input" aria-label="High pts" value={newHigh} onChange={(e) => setNewHigh(e.target.value)} required />
              </div>
              <div><button type="submit" className="button button--secondary button--small">Add option</button></div>
            </form>
          )}
        </section>

        {activeProject?.mode === 'DEMO' && (
          <section className="card card--sand">
            <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: '0.5rem' }}>
              <h2 className="card__title" style={{ marginBottom: 0 }}>Separate camera scenario (ABCDE)</h2>
              <label className="row-wrap" style={{ fontSize: '0.85rem', cursor: 'pointer' }}>
                <input type="checkbox" checked={requireAB} onChange={(e) => { setRequireAB(e.target.checked); void runCamera(e.target.checked); }} />
                <span>Require pair AB</span>
              </label>
            </div>
            {camera?.selected && (
              <>
                <p>Selected: <strong>{camera.selected.sites}</strong> · Dry: <strong>{camera.selected.dry_score.toFixed(2)}</strong> · Stress: <strong>{camera.selected.stress_score.toFixed(4)}</strong></p>
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>Sites</th><th>Dry</th><th>Stress</th><th>Min (robust)</th></tr></thead>
                    <tbody>
                      {camera.all_candidates.slice(0, 6).map((c) => (
                        <tr key={c.sites} className={c.sites === camera.selected?.sites ? 'is-selected' : undefined}>
                          <td><strong>{c.sites}</strong></td>
                          <td>{c.dry_score.toFixed(2)}</td>
                          <td>{c.stress_score.toFixed(4)}</td>
                          <td>{c.min_score.toFixed(4)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="muted" style={{ fontSize: '0.8rem', marginTop: '0.6rem', marginBottom: 0 }}>{camera.disclaimer}</p>
              </>
            )}
          </section>
        )}
      </div>

      {savedPlans.length > 0 && (
        <section className="card" style={{ marginTop: '1rem' }}>
          <h2 className="card__title">Saved plans &amp; committee approval</h2>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Name</th><th>Selected</th><th>Budget</th><th>Status / Reviewer</th><th>Actions</th></tr></thead>
              <tbody>
                {savedPlans.map((p) => (
                  <tr key={p.id}>
                    <td><strong>{p.name}</strong> (rev {p.revision})</td>
                    <td>{p.selected_codes.join(' + ')}</td>
                    <td>{formatINR(p.budget_inr)}</td>
                    <td><StatusBadge tone={p.state === 'approved' ? 'success' : p.state === 'rejected' ? 'danger' : 'warning'}>{p.state}</StatusBadge> {p.reviewer_role ?? ''}</td>
                    <td>
                      <div className="row-wrap">
                        <button type="button" className="button button--small button--sage" onClick={() => void reviewSavedPlan(p, 'approved')}>Approve</button>
                        <button type="button" className="button button--small button--secondary" onClick={() => void reviewSavedPlan(p, 'deferred')}>Defer</button>
                        <button type="button" className="button button--small button--danger" onClick={() => void reviewSavedPlan(p, 'rejected')}>Reject</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
