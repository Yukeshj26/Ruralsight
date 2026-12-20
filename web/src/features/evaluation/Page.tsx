import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiGet, apiPatch, apiPost } from '../../api/client';
import type { Project, ResultEnvelope, Site } from '../../api/types';
import { useShell } from '../../app/Shell';
import { EmptyState } from '../../components/EmptyState';
import { StatusBadge } from '../../components/StatusBadge';

interface EvalSummary {
  work_order_count: number;
  follow_up_count: number;
  open_reopened_count: number;
  separate_visibility_model_outcomes: { id: string; name: string; treated_delta_m: number | null; warning: string }[];
  separate_speed_count_comparisons: {
    id: string;
    name: string;
    result: { treated_change_pp: number | null; comparison_change_pp: number | null; adjusted_pp: number | null };
  }[];
}

interface WorkOrderRow {
  id: string;
  option_code: string | null;
  title: string;
  state: string;
  estimated_cost_inr: number;
}

interface FollowUpRow {
  id: string;
  outcome_kind: string;
  status: string;
  measured_value: number | null;
  units: string;
  reopen_reason: string | null;
}

interface CalcResult {
  treated_change_pp: number | null;
  comparison_change_pp: number | null;
  adjusted_pp: number | null;
}

export function EvaluationPage() {
  const { activeProject, activeSite } = useShell();
  if (!activeProject) {
    return (
      <EmptyState
        title="No projects available"
        body="Create a project to record follow-up observations."
        action={<Link className="button button--primary" to="/settings">Create a project</Link>}
      />
    );
  }
  return <EvaluationEditor key={activeProject.id} project={activeProject} site={activeSite} />;
}

function EvaluationEditor({ project, site }: { project: Project; site: Site | null }) {
  const [summary, setSummary] = useState<EvalSummary | null>(null);
  const [workOrders, setWorkOrders] = useState<WorkOrderRow[]>([]);
  const [followUps, setFollowUps] = useState<FollowUpRow[]>([]);
  const [measuredVal, setMeasuredVal] = useState('');
  const [fuSource, setFuSource] = useState('');
  const [notes, setNotes] = useState('');
  const [reopenReason, setReopenReason] = useState('');

  const [tbNum, setTbNum] = useState('');
  const [tbDen, setTbDen] = useState('');
  const [taNum, setTaNum] = useState('');
  const [taDen, setTaDen] = useState('');
  const [cbNum, setCbNum] = useState('');
  const [cbDen, setCbDen] = useState('');
  const [caNum, setCaNum] = useState('');
  const [caDen, setCaDen] = useState('');
  const [calcOut, setCalcOut] = useState<CalcResult | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(() => {
    apiGet<ResultEnvelope<EvalSummary>>(`/projects/${project.id}/evaluation/summary`).then((r) => setSummary(r.data)).catch(() => {});
    apiGet<ResultEnvelope<WorkOrderRow[]>>(`/projects/${project.id}/work-orders`).then((r) => setWorkOrders(r.data)).catch(() => {});
    apiGet<ResultEnvelope<FollowUpRow[]>>(`/projects/${project.id}/follow-ups`).then((r) => setFollowUps(r.data)).catch(() => {});
  }, [project.id]);

  useEffect(() => {
    load();
  }, [load]);

  const recordFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!site) return;
    setMsg(null);
    setErr(null);
    const val = Number(measuredVal);
    if (!measuredVal.trim() || !Number.isFinite(val) || val < 0) {
      setErr('Enter a valid measured distance.');
      return;
    }
    if (!fuSource.trim()) {
      setErr('Enter the measurement source.');
      return;
    }
    try {
      await apiPost(`/projects/${project.id}/follow-ups`, {
        site_id: site.id,
        outcome_kind: 'visibility_measured',
        observed_at: new Date().toISOString(),
        time_of_day: 'day',
        method: 'manual',
        measured_value: val,
        units: 'm',
        observer_role: 'independent_inspector',
        notes: [notes.trim(), `Source: ${fuSource.trim()}`].filter(Boolean).join(' | '),
        origin: 'measured',
      });
      setMsg('Follow-up saved.');
      setMeasuredVal('');
      setFuSource('');
      setNotes('');
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save follow-up.');
    }
  };

  const updateWorkOrder = async (wo: WorkOrderRow, nextState: string) => {
    await apiPatch(`/projects/${project.id}/work-orders/${wo.id}`, {
      state: nextState,
      implementation_date: nextState === 'implemented' ? new Date().toISOString().slice(0, 10) : undefined,
    });
    load();
  };

  const reopenFollowUp = async (id: string) => {
    if (!reopenReason.trim()) {
      setErr('Enter a reopen reason first.');
      return;
    }
    await apiPost(`/projects/${project.id}/follow-ups/${id}/reopen`, {
      actor_role: 'district_engineer',
      reason: reopenReason,
    });
    setReopenReason('');
    load();
  };

  const computeCalc = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      const res = await apiPost<ResultEnvelope<CalcResult>>(
        `/projects/${project.id}/comparisons/compute`,
        {
          treated_before: [Number(tbNum), Number(tbDen)],
          treated_after: [Number(taNum), Number(taDen)],
          comparison_before: [Number(cbNum), Number(cbDen)],
          comparison_after: [Number(caNum), Number(caDen)],
          save: false,
        },
      );
      setCalcOut(res.data);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Invalid counts.');
    }
  };

  return (
    <div className="stack">
      {err && <div className="notice notice--error">{err}</div>}
      {msg && <div className="notice notice--success">{msg}</div>}

      <section className="card stack">
        <h2 className="card__title" style={{ marginBottom: 0 }}>Follow-up comparison</h2>
        <form className="form" onSubmit={recordFollowUp}>
          <div className="form__row">
            <div className="form__field"><label className="form__label" htmlFor="fu-val">Measured sight distance (m)</label><input id="fu-val" type="number" step="0.1" className="input" value={measuredVal} onChange={(e) => setMeasuredVal(e.target.value)} required /></div>
            <div className="form__field"><label className="form__label" htmlFor="fu-src">Source</label><input id="fu-src" className="input" value={fuSource} onChange={(e) => setFuSource(e.target.value)} placeholder="e.g. steel tape" required /></div>
            <div className="form__field"><label className="form__label" htmlFor="fu-notes">Notes</label><input id="fu-notes" className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="optional" /></div>
          </div>
          <div><button type="submit" className="button button--primary" disabled={!site}>Save follow-up</button></div>
        </form>

        {followUps.length > 0 && (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Outcome</th><th>Measured</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                {followUps.map((f) => (
                  <tr key={f.id}>
                    <td>{f.outcome_kind}</td>
                    <td>{f.measured_value !== null ? `${f.measured_value} ${f.units}` : '—'}</td>
                    <td><StatusBadge tone={f.status === 'reopened' ? 'warning' : 'success'}>{f.status}</StatusBadge></td>
                    <td>{f.status !== 'reopened' && <button type="button" className="button button--small button--ghost" onClick={() => void reopenFollowUp(f.id)}>Reopen</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {summary && (summary.separate_visibility_model_outcomes.length > 0 || summary.separate_speed_count_comparisons.length > 0) && (
        <section className="card stack">
          <h3 style={{ margin: 0, fontSize: '1.05rem' }}>Recorded comparisons</h3>
          {summary.separate_visibility_model_outcomes.map((m) => (
            <p key={m.id} style={{ margin: 0 }}>
              <strong>{m.name}</strong>: {m.treated_delta_m !== null ? `${m.treated_delta_m >= 0 ? '+' : ''}${m.treated_delta_m.toFixed(1)} m` : '—'} <span className="muted">(modelled)</span>
            </p>
          ))}
          {summary.separate_speed_count_comparisons.map((c) => (
            <p key={c.id} style={{ margin: 0 }}>
              <strong>{c.name}</strong>: {c.result.adjusted_pp !== null ? `${c.result.adjusted_pp.toFixed(1)} pp` : '—'}
            </p>
          ))}
        </section>
      )}

      <details className="disclosure">
        <summary className="disclosure__summary">Advanced options</summary>
        <div className="disclosure__body stack">
          {followUps.length > 0 && (
            <input className="input" placeholder="Reason to reopen a follow-up" value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} />
          )}

          {workOrders.length > 0 && (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Work order</th><th>Cost</th><th>Status</th><th>Action</th></tr></thead>
                <tbody>
                  {workOrders.map((wo) => (
                    <tr key={wo.id}>
                      <td>{wo.title}</td>
                      <td>₹{wo.estimated_cost_inr.toLocaleString('en-IN')}</td>
                      <td><StatusBadge tone={wo.state === 'implemented' ? 'success' : 'neutral'}>{wo.state}</StatusBadge></td>
                      <td>
                        {wo.state === 'draft' && <button type="button" className="button button--small button--secondary" onClick={() => void updateWorkOrder(wo, 'approved')}>Approve</button>}
                        {wo.state === 'approved' && <button type="button" className="button button--small button--sage" onClick={() => void updateWorkOrder(wo, 'implemented')}>Mark done</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <form className="form" onSubmit={computeCalc}>
            <h4 style={{ margin: 0, fontSize: '0.95rem' }}>Before / after adjusted change</h4>
            <div className="form__row">
              <input className="input" placeholder="Treated before #" value={tbNum} onChange={(e) => setTbNum(e.target.value)} required />
              <input className="input" placeholder="Treated before total" value={tbDen} onChange={(e) => setTbDen(e.target.value)} required />
              <input className="input" placeholder="Treated after #" value={taNum} onChange={(e) => setTaNum(e.target.value)} required />
              <input className="input" placeholder="Treated after total" value={taDen} onChange={(e) => setTaDen(e.target.value)} required />
            </div>
            <div className="form__row">
              <input className="input" placeholder="Comparison before #" value={cbNum} onChange={(e) => setCbNum(e.target.value)} required />
              <input className="input" placeholder="Comparison before total" value={cbDen} onChange={(e) => setCbDen(e.target.value)} required />
              <input className="input" placeholder="Comparison after #" value={caNum} onChange={(e) => setCaNum(e.target.value)} required />
              <input className="input" placeholder="Comparison after total" value={caDen} onChange={(e) => setCaDen(e.target.value)} required />
            </div>
            <div><button type="submit" className="button button--secondary button--small">Calculate</button></div>
            {calcOut && (
              <p style={{ margin: 0, fontSize: '0.9rem' }}>
                Adjusted change: <strong>{calcOut.adjusted_pp !== null ? `${calcOut.adjusted_pp.toFixed(1)} pp` : 'Suppressed'}</strong>
              </p>
            )}
          </form>
        </div>
      </details>
    </div>
  );
}
