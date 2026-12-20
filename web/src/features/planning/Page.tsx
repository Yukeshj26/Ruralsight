import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiGet, apiPost } from '../../api/client';
import type { ResultEnvelope } from '../../api/types';
import { useShell } from '../../app/Shell';
import { EmptyState } from '../../components/EmptyState';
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

function formatINR(val: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(val);
}

export function PlanningPage() {
  const { activeProject, activeSite } = useShell();
  const [options, setOptions] = useState<OptionRow[]>([]);
  const [savedPlans, setSavedPlans] = useState<SavedPlan[]>([]);
  const [budget, setBudget] = useState('');
  const [reserve, setReserve] = useState('0');
  const [horizon, setHorizon] = useState('1');
  const [mandatory, setMandatory] = useState('');
  const [plan, setPlan] = useState<PlanSolveResult | null>(null);

  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newUpfront, setNewUpfront] = useState('');
  const [newAnnual, setNewAnnual] = useState('');
  const [newLow, setNewLow] = useState('');
  const [newHigh, setNewHigh] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadMeta = useCallback(() => {
    if (!activeProject) return;
    apiGet<ResultEnvelope<OptionRow[]>>(`/projects/${activeProject.id}/options`).then((r) => setOptions(r.data)).catch(() => setOptions([]));
    apiGet<ResultEnvelope<SavedPlan[]>>(`/projects/${activeProject.id}/plans`).then((r) => setSavedPlans(r.data)).catch(() => setSavedPlans([]));
  }, [activeProject]);

  useEffect(() => {
    loadMeta();
    setPlan(null);
  }, [loadMeta]);

  const solve = async (saveName?: string) => {
    if (!activeProject) return;
    setErr(null);
    setMsg(null);
    const budgetNum = Number(budget);
    if (!budget.trim() || !Number.isFinite(budgetNum) || budgetNum < 0) {
      setErr('Enter an available budget.');
      return;
    }
    try {
      const res = await apiPost<ResultEnvelope<PlanSolveResult>>(
        `/projects/${activeProject.id}/plans/solve`,
        {
          budget_inr: budgetNum,
          reserve_inr: Number(reserve) || 0,
          horizon_years: Math.max(1, Number(horizon) || 1),
          mandatory_sites: mandatory.split(',').map((s) => s.trim()).filter(Boolean),
          save_as_name: saveName,
        },
      );
      setPlan(res.data);
      if (saveName) {
        setMsg('Plan saved.');
        loadMeta();
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not calculate plan.');
    }
  };

  const addOption = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject || !activeSite) return;
    setErr(null);
    setMsg(null);
    try {
      await apiPost(`/projects/${activeProject.id}/options`, {
        code: newCode.trim(),
        site_id: activeSite.id,
        name: newName.trim(),
        upfront_inr: Number(newUpfront),
        annual_inr: Number(newAnnual) || 0,
        low_points: Number(newLow) || 0,
        high_points: Number(newHigh) || 0,
        price_confirmed: true,
        origin: 'measured',
      });
      setNewCode('');
      setNewName('');
      setNewUpfront('');
      setNewAnnual('');
      setNewLow('');
      setNewHigh('');
      setMsg('Intervention option added.');
      loadMeta();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not add option.');
    }
  };

  const reviewSavedPlan = async (p: SavedPlan, state: 'approved' | 'deferred' | 'rejected') => {
    if (!activeProject) return;
    try {
      await apiPost(`/projects/${activeProject.id}/plans/${p.id}/review`, {
        state,
        reviewer_role: 'district_committee_chair',
        review_notes: `Marked ${state}`,
        expected_revision: p.revision,
      });
      loadMeta();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Update failed.');
    }
  };

  if (!activeProject) {
    return (
      <EmptyState
        title="No projects available"
        body="Create a project to plan interventions."
        action={<Link className="button button--primary" to="/settings">Create a project</Link>}
      />
    );
  }

  return (
    <div className="stack">
      {err && <div className="notice notice--error">{err}</div>}
      {msg && <div className="notice notice--success">{msg}</div>}

      <section className="card stack">
        <h2 className="card__title" style={{ marginBottom: 0 }}>Intervention planning</h2>
        <div className="form__row" style={{ alignItems: 'end' }}>
          <div className="form__field">
            <label className="form__label" htmlFor="pl-budget">Available budget (INR)</label>
            <input id="pl-budget" type="number" min="0" className="input" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="e.g. 50000" />
          </div>
          <button type="button" className="button button--primary" onClick={() => void solve()}>
            Calculate plan
          </button>
          <button type="button" className="button button--secondary" disabled={!budget.trim()} onClick={() => void solve(`Plan ${formatINR(Number(budget))}`)}>
            Save plan
          </button>
        </div>

        {plan && (
          plan.status === 'infeasible' ? (
            <div className="notice notice--error" style={{ marginBottom: 0 }}>
              Budget is insufficient under current constraints.
              {plan.minimum_extra_inr !== null ? ` Additional needed: ${formatINR(plan.minimum_extra_inr)}.` : ''}
            </div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <tbody>
                  <tr><td>Recommended interventions</td><td><strong>{plan.selected_ids.join(', ') || 'None'}</strong></td></tr>
                  <tr><td>Estimated cost</td><td>{formatINR(plan.total_cost_inr)}</td></tr>
                  <tr><td>Remaining budget</td><td>{formatINR(plan.remaining_inr)}</td></tr>
                </tbody>
              </table>
            </div>
          )
        )}
      </section>

      {savedPlans.length > 0 && (
        <section className="card stack">
          <h3 style={{ margin: 0, fontSize: '1.05rem' }}>Saved plans</h3>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Plan</th><th>Selected</th><th>Budget</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                {savedPlans.map((p) => (
                  <tr key={p.id}>
                    <td><strong>{p.name}</strong></td>
                    <td>{p.selected_codes.join(', ') || '—'}</td>
                    <td>{formatINR(p.budget_inr)}</td>
                    <td><StatusBadge tone={p.state === 'approved' ? 'success' : p.state === 'rejected' ? 'danger' : 'neutral'}>{p.state}</StatusBadge></td>
                    <td>
                      <div className="row-wrap">
                        <button type="button" className="button button--small button--secondary" onClick={() => void reviewSavedPlan(p, 'approved')}>Approve</button>
                        <button type="button" className="button button--small button--ghost" onClick={() => void reviewSavedPlan(p, 'rejected')}>Reject</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <details className="disclosure">
        <summary className="disclosure__summary">Advanced options</summary>
        <div className="disclosure__body stack">
          <div className="form__row">
            <div className="form__field"><label className="form__label" htmlFor="pl-reserve">Reserve (INR)</label><input id="pl-reserve" type="number" min="0" className="input" value={reserve} onChange={(e) => setReserve(e.target.value)} /></div>
            <div className="form__field"><label className="form__label" htmlFor="pl-horizon">Planning horizon (years)</label><input id="pl-horizon" type="number" min="1" className="input" value={horizon} onChange={(e) => setHorizon(e.target.value)} /></div>
            <div className="form__field"><label className="form__label" htmlFor="pl-mand">Mandatory sites</label><input id="pl-mand" className="input" value={mandatory} onChange={(e) => setMandatory(e.target.value)} placeholder="comma-separated" /></div>
          </div>

          {options.length > 0 && (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Code</th><th>Site</th><th>Intervention</th><th>Cost</th></tr></thead>
                <tbody>
                  {options.map((o) => (
                    <tr key={o.id}>
                      <td><strong>{o.code}</strong></td>
                      <td>{o.site_code}</td>
                      <td>{o.name}</td>
                      <td>{formatINR(o.upfront_inr + (Math.max(1, Number(horizon) || 1)) * o.annual_inr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {activeSite && (
            <form className="form" onSubmit={addOption}>
              <h4 style={{ margin: 0, fontSize: '0.95rem' }}>Add intervention quote ({activeSite.name})</h4>
              <div className="form__row">
                <input className="input" aria-label="Code" placeholder="Code" value={newCode} onChange={(e) => setNewCode(e.target.value)} required />
                <input className="input" aria-label="Name" placeholder="Description" value={newName} onChange={(e) => setNewName(e.target.value)} required />
              </div>
              <div className="form__row">
                <input type="number" min="0" className="input" aria-label="Upfront cost" placeholder="Upfront (INR)" value={newUpfront} onChange={(e) => setNewUpfront(e.target.value)} required />
                <input type="number" min="0" className="input" aria-label="Annual cost" placeholder="Annual (INR)" value={newAnnual} onChange={(e) => setNewAnnual(e.target.value)} />
                <input type="number" min="0" className="input" aria-label="Low priority" placeholder="Priority min" value={newLow} onChange={(e) => setNewLow(e.target.value)} />
                <input type="number" min="0" className="input" aria-label="High priority" placeholder="Priority max" value={newHigh} onChange={(e) => setNewHigh(e.target.value)} />
              </div>
              <div><button type="submit" className="button button--secondary button--small">Add option</button></div>
            </form>
          )}
        </div>
      </details>
    </div>
  );
}
