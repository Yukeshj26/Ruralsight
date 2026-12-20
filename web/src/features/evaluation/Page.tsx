import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiGet, apiPatch, apiPost } from '../../api/client';
import { useShell } from '../../app/Shell';
import type { Project, ResultEnvelope, Site } from '../../api/types';
import { EmptyState } from '../../components/EmptyState';
import { StatusBadge } from '../../components/StatusBadge';

interface EvalSummary {
  work_order_count: number;
  follow_up_count: number;
  open_reopened_count: number;
  separate_visibility_model_outcomes: {
    id: string;
    name: string;
    treated_delta_m: number | null;
    label: string;
    warning: string;
  }[];
  separate_speed_count_comparisons: {
    id: string;
    name: string;
    label: string;
    origin: string;
    result: {
      treated_change_pp: number | null;
      comparison_change_pp: number | null;
      adjusted_pp: number | null;
      suppression_reasons?: string[];
      confidence_interval: { available: boolean; reason?: string };
    };
  }[];
  separation_notice: string;
}

interface WorkOrderRow {
  id: string;
  option_code: string | null;
  title: string;
  state: string;
  estimated_cost_inr: number;
  actual_cost_inr: number | null;
  responsible_role: string;
}

interface FollowUpRow {
  id: string;
  outcome_kind: string;
  status: string;
  measured_value: number | null;
  units: string;
  observer_role: string;
  reopen_reason: string | null;
}

interface CalcResult {
  treated_change_pp: number | null;
  comparison_change_pp: number | null;
  adjusted_pp: number | null;
  suppression_reasons: string[];
  confidence_interval: { reason?: string };
}

function parseNonNegInt(raw: string, label: string): number {
  const t = raw.trim();
  if (t === '') throw new Error(`${label} is required (blank is never treated as zero).`);
  const n = Number(t);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${label} must be a non-negative integer.`);
  return n;
}

function parsePositiveInt(raw: string, label: string): number {
  const t = raw.trim();
  if (t === '') throw new Error(`${label} is required (blank is never treated as zero).`);
  const n = Number(t);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${label} must be a positive integer.`);
  return n;
}

export function EvaluationPage() {
  const { activeProject, activeSite } = useShell();
  if (!activeProject) {
    return (
      <div className="page">
        <h1 className="page__title">
          Follow-up &amp; <span className="title-accent">outcomes</span>
        </h1>
        <EmptyState
          title="Select or create a project first"
          body="Evaluation forms wait for project mode so DEMO teaching values never leak into FIELD records."
          action={<Link className="button button--primary" to="/projects">Go to Projects</Link>}
        />
      </div>
    );
  }
  return <EvaluationEditor key={`${activeProject.id}:${activeProject.mode}`} project={activeProject} site={activeSite} />;
}

function EvaluationEditor({ project, site }: { project: Project; site: Site | null }) {
  const isDemo = project.mode === 'DEMO';
  const [summary, setSummary] = useState<EvalSummary | null>(null);
  const [workOrders, setWorkOrders] = useState<WorkOrderRow[]>([]);
  const [followUps, setFollowUps] = useState<FollowUpRow[]>([]);

  const [measuredVal, setMeasuredVal] = useState(isDemo ? '25' : '');
  const [fuSource, setFuSource] = useState(isDemo ? 'DEMO example follow-up' : '');
  const [notes, setNotes] = useState('');
  const [reopenReason, setReopenReason] = useState('');

  const [tbNum, setTbNum] = useState(isDemo ? '40' : '');
  const [tbDen, setTbDen] = useState(isDemo ? '100' : '');
  const [taNum, setTaNum] = useState(isDemo ? '25' : '');
  const [taDen, setTaDen] = useState(isDemo ? '100' : '');
  const [cbNum, setCbNum] = useState(isDemo ? '30' : '');
  const [cbDen, setCbDen] = useState(isDemo ? '100' : '');
  const [caNum, setCaNum] = useState(isDemo ? '25' : '');
  const [caDen, setCaDen] = useState(isDemo ? '100' : '');
  const [calcOut, setCalcOut] = useState<CalcResult | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const epochRef = useRef(0);

  const load = useCallback(() => {
    const ep = ++epochRef.current;
    apiGet<ResultEnvelope<EvalSummary>>(`/projects/${project.id}/evaluation/summary`)
      .then((r) => { if (ep === epochRef.current) setSummary(r.data); })
      .catch(() => {});
    apiGet<ResultEnvelope<WorkOrderRow[]>>(`/projects/${project.id}/work-orders`)
      .then((r) => { if (ep === epochRef.current) setWorkOrders(r.data); })
      .catch(() => {});
    apiGet<ResultEnvelope<FollowUpRow[]>>(`/projects/${project.id}/follow-ups`)
      .then((r) => { if (ep === epochRef.current) setFollowUps(r.data); })
      .catch(() => {});
  }, [project.id]);

  useEffect(() => {
    load();
  }, [load]);

  const recordFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!site) return;
    setMsg(null);
    setErrMsg(null);
    const valTrim = measuredVal.trim();
    if (valTrim === '') {
      setErrMsg('Enter a freshly measured distance (blank is never treated as zero).');
      return;
    }
    const parsedVal = Number(valTrim);
    if (!Number.isFinite(parsedVal) || parsedVal < 0) {
      setErrMsg('Measured distance must be a valid non-negative number.');
      return;
    }
    if (!isDemo && !fuSource.trim()) {
      setErrMsg('Enter the fresh measurement source before saving.');
      return;
    }
    try {
      await apiPost(`/projects/${project.id}/follow-ups`, {
        site_id: site.id,
        outcome_kind: 'visibility_measured',
        observed_at: new Date().toISOString(),
        time_of_day: 'day',
        method: 'manual',
        measured_value: parsedVal,
        units: 'm',
        observer_role: 'independent_inspector',
        notes: [notes.trim(), fuSource.trim() ? `Source: ${fuSource.trim()}` : ''].filter(Boolean).join(' | '),
        origin: isDemo ? 'simulated' : 'measured',
      });
      setMsg('Fresh follow-up observation recorded separately from modelled views.');
      setMeasuredVal('');
      setNotes('');
      if (!isDemo) setFuSource('');
      load();
    } catch (error) {
      setErrMsg(error instanceof Error ? error.message : 'Failed to save follow-up check.');
    }
  };

  const reopenFollowUp = async (id: string) => {
    if (!reopenReason.trim()) {
      setErrMsg('Enter a reopen reason first.');
      return;
    }
    setErrMsg(null);
    await apiPost(`/projects/${project.id}/follow-ups/${id}/reopen`, {
      actor_role: 'district_engineer',
      reason: reopenReason,
    });
    setMsg('Follow-up reopened with recorded reason.');
    setReopenReason('');
    load();
  };

  const updateWorkOrderState = async (wo: WorkOrderRow, nextState: string) => {
    await apiPatch(`/projects/${project.id}/work-orders/${wo.id}`, {
      state: nextState,
      implementation_date: nextState === 'implemented' ? new Date().toISOString().slice(0, 10) : undefined,
    });
    setMsg(`Work order "${wo.title}" updated to ${nextState}.`);
    load();
  };

  const computeCalc = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    try {
      const tb = [parseNonNegInt(tbNum, 'Treated before numerator'), parsePositiveInt(tbDen, 'Treated before denominator')];
      const ta = [parseNonNegInt(taNum, 'Treated after numerator'), parsePositiveInt(taDen, 'Treated after denominator')];
      const cb = [parseNonNegInt(cbNum, 'Comparison before numerator'), parsePositiveInt(cbDen, 'Comparison before denominator')];
      const ca = [parseNonNegInt(caNum, 'Comparison after numerator'), parsePositiveInt(caDen, 'Comparison after denominator')];
      const res = await apiPost<ResultEnvelope<CalcResult>>(
        `/projects/${project.id}/comparisons/compute`,
        {
          treated_before: tb,
          treated_after: ta,
          comparison_before: cb,
          comparison_after: ca,
          save: false,
        },
      );
      setCalcOut(res.data);
    } catch (error) {
      setErrMsg(error instanceof Error ? error.message : 'Invalid comparison counts.');
    }
  };

  return (
    <div className="page">
      <h1 className="page__title">
        Follow-up &amp; <span className="title-accent">outcomes</span>
      </h1>
      <p className="page__lead">{summary?.separation_notice ?? 'Modelled views, field measurements and synthetic teaching examples remain strictly separate.'}</p>

      {msg && <div className="notice notice--success">{msg}</div>}
      {errMsg && <div className="notice notice--error">{errMsg}</div>}

      <div className="metrics-row">
        <div className="metric-tile"><div className="metric-tile__label">Work orders</div><div className="metric-tile__value">{summary?.work_order_count ?? 0}</div></div>
        <div className="metric-tile"><div className="metric-tile__label">Follow-up checks</div><div className="metric-tile__value">{summary?.follow_up_count ?? 0}</div></div>
        <div className="metric-tile"><div className="metric-tile__label">Reopened</div><div className="metric-tile__value">{summary?.open_reopened_count ?? 0}</div></div>
      </div>

      <div className="page__grid">
        <section className="card">
          <h2 className="card__title">{isDemo ? 'Separate speed-count teaching example' : 'Separate speed-count comparisons'}</h2>
          {summary?.separate_speed_count_comparisons.length ? (
            summary.separate_speed_count_comparisons.map((c) => (
              <div key={c.id} className="stack" style={{ gap: '0.5rem' }}>
                <div className="row-wrap"><StatusBadge tone={c.origin === 'simulated' ? 'demo' : 'info'}>{c.origin}</StatusBadge><strong>{c.name}</strong></div>
                <p className="muted" style={{ fontSize: '0.84rem', margin: 0 }}>{c.label}</p>
                <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th>Treated Δ</th><th>Comparison Δ</th><th>Adjusted Δ</th><th>95% CI</th></tr></thead>
                    <tbody>
                      <tr>
                        <td>{c.result.treated_change_pp?.toFixed(1) ?? '—'} pp</td>
                        <td>{c.result.comparison_change_pp?.toFixed(1) ?? '—'} pp</td>
                        <td><strong>{c.result.adjusted_pp?.toFixed(1) ?? 'Suppressed'} pp</strong></td>
                        <td>{c.result.confidence_interval.available ? 'Available' : c.result.confidence_interval.reason}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            ))
          ) : (
            <p className="muted">No count comparisons recorded in this project.</p>
          )}
        </section>

        <section className="card card--sand">
          <h2 className="card__title">Separate modelled sight-line delta</h2>
          {summary?.separate_visibility_model_outcomes.length ? (
            summary.separate_visibility_model_outcomes.map((m) => (
              <div key={m.id}>
                <p><strong>{m.name}</strong>: {m.treated_delta_m !== null ? `${m.treated_delta_m >= 0 ? '+' : ''}${m.treated_delta_m.toFixed(2)} m` : '—'} <StatusBadge tone="warning">Modelled only</StatusBadge></p>
                <p className="muted" style={{ fontSize: '0.82rem' }}>{m.warning}</p>
              </div>
            ))
          ) : (
            <p className="muted">No saved visibility comparisons yet.</p>
          )}
        </section>
      </div>

      <section className="card" style={{ marginTop: '1rem' }}>
        <h2 className="card__title">Interactive adjusted-change calculator (binary share)</h2>
        <p className="muted" style={{ fontSize: '0.82rem', marginTop: 0 }}>
          Enter observed numerator/denominator counts. Blank fields are never converted to zero.
        </p>
        <form className="form" onSubmit={computeCalc}>
          <div className="form__row">
            <div className="form__field"><label className="form__label">Treated before (num/den)</label><div className="row-wrap"><input aria-label="Treated before numerator" className="input" style={{ width: '5rem' }} value={tbNum} onChange={(e) => setTbNum(e.target.value)} placeholder="num" /><input aria-label="Treated before denominator" className="input" style={{ width: '5rem' }} value={tbDen} onChange={(e) => setTbDen(e.target.value)} placeholder="den" /></div></div>
            <div className="form__field"><label className="form__label">Treated after (num/den)</label><div className="row-wrap"><input aria-label="Treated after numerator" className="input" style={{ width: '5rem' }} value={taNum} onChange={(e) => setTaNum(e.target.value)} placeholder="num" /><input aria-label="Treated after denominator" className="input" style={{ width: '5rem' }} value={taDen} onChange={(e) => setTaDen(e.target.value)} placeholder="den" /></div></div>
            <div className="form__field"><label className="form__label">Comp before (num/den)</label><div className="row-wrap"><input aria-label="Comparison before numerator" className="input" style={{ width: '5rem' }} value={cbNum} onChange={(e) => setCbNum(e.target.value)} placeholder="num" /><input aria-label="Comparison before denominator" className="input" style={{ width: '5rem' }} value={cbDen} onChange={(e) => setCbDen(e.target.value)} placeholder="den" /></div></div>
            <div className="form__field"><label className="form__label">Comp after (num/den)</label><div className="row-wrap"><input aria-label="Comparison after numerator" className="input" style={{ width: '5rem' }} value={caNum} onChange={(e) => setCaNum(e.target.value)} placeholder="num" /><input aria-label="Comparison after denominator" className="input" style={{ width: '5rem' }} value={caDen} onChange={(e) => setCaDen(e.target.value)} placeholder="den" /></div></div>
          </div>
          <div><button type="submit" className="button button--secondary button--small">Compute DiD</button></div>
        </form>
        {calcOut && (
          <div className="notice notice--info" style={{ marginTop: '0.75rem', marginBottom: 0 }}>
            Treated Δ: <strong>{calcOut.treated_change_pp?.toFixed(1) ?? '—'} pp</strong> · Comp Δ: <strong>{calcOut.comparison_change_pp?.toFixed(1) ?? '—'} pp</strong> · Adjusted: <strong>{calcOut.adjusted_pp?.toFixed(1) ?? 'Suppressed'} pp</strong> ({calcOut.confidence_interval.reason}).
            {calcOut.suppression_reasons.length > 0 && ` Suppressed: ${calcOut.suppression_reasons.join(', ')}`}
          </div>
        )}
      </section>

      {workOrders.length > 0 && (
        <section className="card" style={{ marginTop: '1rem' }}>
          <h2 className="card__title">Work orders</h2>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Package</th><th>Title</th><th>Est. INR</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                {workOrders.map((wo) => (
                  <tr key={wo.id}>
                    <td>{wo.option_code ?? '—'}</td>
                    <td><strong>{wo.title}</strong></td>
                    <td>₹{wo.estimated_cost_inr.toLocaleString('en-IN')}</td>
                    <td><StatusBadge tone={wo.state === 'implemented' ? 'success' : 'neutral'}>{wo.state}</StatusBadge></td>
                    <td>
                      <div className="row-wrap">
                        {wo.state === 'draft' && <button type="button" className="button button--small button--secondary" onClick={() => void updateWorkOrderState(wo, 'approved')}>Mark approved</button>}
                        {wo.state === 'approved' && <button type="button" className="button button--small button--sage" onClick={() => void updateWorkOrderState(wo, 'implemented')}>Mark implemented</button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="card" style={{ marginTop: '1rem' }}>
        <h2 className="card__title">Record fresh follow-up observation</h2>
        <p className="muted" style={{ fontSize: '0.82rem', marginTop: 0 }}>
          Requires new field evidence after works — never copies a modelled ClearCorner delta.
        </p>
        <form className="form" onSubmit={recordFollowUp}>
          <div className="form__row">
            <div className="form__field"><label className="form__label" htmlFor="fu-val">Measured first obstruction distance (m)</label><input id="fu-val" type="number" step="0.1" className="input" value={measuredVal} onChange={(e) => setMeasuredVal(e.target.value)} placeholder="enter measured m" required /></div>
            <div className="form__field"><label className="form__label" htmlFor="fu-src">Measurement source</label><input id="fu-src" className="input" value={fuSource} onChange={(e) => setFuSource(e.target.value)} placeholder="e.g. steel tape + photo ref" required={!isDemo} /></div>
            <div className="form__field"><label className="form__label" htmlFor="fu-notes">Conditions &amp; notes</label><input id="fu-notes" className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Same point, daylight conditions" /></div>
          </div>
          <div><button type="submit" className="button button--primary" disabled={!site}>Save follow-up check</button></div>
        </form>
        {followUps.length > 0 && (
          <div style={{ marginTop: '1rem' }}>
            <input className="input" style={{ width: '18rem', marginBottom: '0.5rem', minHeight: '2.1rem', fontSize: '0.84rem' }} placeholder="Reason to reopen a check" value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} />
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Outcome</th><th>Measured</th><th>Status</th><th>Observer</th><th>Action</th></tr></thead>
                <tbody>
                  {followUps.map((f) => (
                    <tr key={f.id}>
                      <td>{f.outcome_kind}{f.reopen_reason && <div className="muted" style={{ fontSize: '0.78rem' }}>Reopened: {f.reopen_reason}</div>}</td>
                      <td>{f.measured_value !== null ? `${f.measured_value} ${f.units}` : 'Unavailable'}</td>
                      <td><StatusBadge tone={f.status === 'reopened' ? 'warning' : 'success'}>{f.status}</StatusBadge></td>
                      <td>{f.observer_role}</td>
                      <td>{f.status !== 'reopened' && <button type="button" className="button button--small button--danger" onClick={() => void reopenFollowUp(f.id)}>Reopen</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
