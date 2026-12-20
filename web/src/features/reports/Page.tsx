import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiGet } from '../../api/client';
import type { ResultEnvelope } from '../../api/types';
import { useShell } from '../../app/Shell';
import { EmptyState } from '../../components/EmptyState';
import { StatusBadge } from '../../components/StatusBadge';
import { useI18n } from '../../i18n';

interface ReportSnapshot {
  app_revision: string;
  generated_at_ist: string;
  project: { id: string; name: string; mode: string; revision: number; synthetic_notice: string | null };
  responsible_role: string;
  counts: Record<string, number>;
  known_gaps: string[];
  exclusions: string[];
  disclaimer: string;
}

interface FindingRow {
  id: string;
  subject: string;
  category: string;
  state: string;
}

interface PlanRow {
  id: string;
  name: string;
  state: string;
  budget_inr: number;
  selected_codes: string[];
}

function formatINR(val: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(val);
}

export function ReportsPage() {
  const { t } = useI18n();
  const { activeProject } = useShell();
  const [snap, setSnap] = useState<ReportSnapshot | null>(null);
  const [findings, setFindings] = useState<FindingRow[]>([]);
  const [plans, setPlans] = useState<PlanRow[]>([]);

  useEffect(() => {
    if (!activeProject) {
      setSnap(null);
      setFindings([]);
      setPlans([]);
      return;
    }
    const pid = activeProject.id;
    apiGet<ResultEnvelope<ReportSnapshot>>(`/projects/${pid}/reports/summary`)
      .then((r) => setSnap(r.data))
      .catch(() => setSnap(null));
    apiGet<ResultEnvelope<FindingRow[]>>(`/projects/${pid}/findings`)
      .then((r) => setFindings(r.data))
      .catch(() => setFindings([]));
    apiGet<ResultEnvelope<PlanRow[]>>(`/projects/${pid}/plans`)
      .then((r) => setPlans(r.data))
      .catch(() => setPlans([]));
  }, [activeProject]);

  if (!activeProject) {
    return (
      <div className="page page--narrow">
        <h1 className="page__title">{t('nav.reports')}</h1>
        <EmptyState
          title="No projects available"
          body="Create a project to view and export reports."
          action={<Link className="button button--primary" to="/settings">Create a project</Link>}
        />
      </div>
    );
  }

  return (
    <div className="page stack">
      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
        <h1 className="page__title" style={{ marginBottom: 0 }}>
          {t('nav.reports')}
        </h1>
        <div className="row-wrap no-print">
          <button type="button" className="button button--primary button--small" onClick={() => window.print()}>
            {t('common.print')}
          </button>
          <a className="button button--secondary button--small" href={`/api/v1/projects/${activeProject.id}/reports/export.json`}>
            JSON
          </a>
          <a className="button button--secondary button--small" href={`/api/v1/projects/${activeProject.id}/reports/export.csv`}>
            CSV
          </a>
        </div>
      </div>

      {!snap ? (
        <p className="muted">{t('common.loading')}</p>
      ) : (
        <article className="card stack">
          <div>
            <h2 className="card__title" style={{ marginBottom: '0.25rem' }}>{snap.project.name}</h2>
            <p className="muted" style={{ fontSize: '0.86rem', margin: 0 }}>
              Generated {snap.generated_at_ist}
            </p>
          </div>

          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Section</th><th>Count</th></tr></thead>
              <tbody>
                <tr><td>Survey locations</td><td>{snap.counts.sites ?? 0}</td></tr>
                <tr><td>Inspection findings</td><td>{snap.counts.findings ?? 0}</td></tr>
                <tr><td>Visibility assessments</td><td>{snap.counts.visibility_layouts ?? 0}</td></tr>
                <tr><td>Saved plans</td><td>{snap.counts.saved_plans ?? 0}</td></tr>
              </tbody>
            </table>
          </div>

          <div>
            <h3 style={{ fontSize: '1.05rem', marginBottom: '0.5rem' }}>Inspection history</h3>
            {findings.length === 0 ? (
              <p className="muted">No inspections recorded yet.</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Finding</th><th>Category</th><th>Status</th></tr></thead>
                  <tbody>
                    {findings.map((f) => (
                      <tr key={f.id}>
                        <td>{f.subject}</td>
                        <td className="muted">{f.category.replaceAll('_', ' ')}</td>
                        <td><StatusBadge tone={f.state === 'confirmed' || f.state === 'checked' ? 'success' : 'neutral'}>{f.state}</StatusBadge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div>
            <h3 style={{ fontSize: '1.05rem', marginBottom: '0.5rem' }}>Saved plans</h3>
            {plans.length === 0 ? (
              <p className="muted">No budget plans saved yet.</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Plan</th><th>Interventions</th><th>Budget</th><th>Status</th></tr></thead>
                  <tbody>
                    {plans.map((p) => (
                      <tr key={p.id}>
                        <td><strong>{p.name}</strong></td>
                        <td>{p.selected_codes.join(', ') || '—'}</td>
                        <td>{formatINR(p.budget_inr)}</td>
                        <td><StatusBadge tone={p.state === 'approved' ? 'success' : 'neutral'}>{p.state}</StatusBadge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {snap.known_gaps.length > 0 && (
            <details className="disclosure">
              <summary className="disclosure__summary">Data limitations &amp; privacy</summary>
              <div className="disclosure__body stack" style={{ fontSize: '0.86rem' }}>
                <ul style={{ margin: 0, paddingLeft: '1.2rem' }}>
                  {snap.known_gaps.map((g, i) => <li key={i}>{g}</li>)}
                </ul>
                <ul style={{ margin: 0, paddingLeft: '1.2rem' }}>
                  {snap.exclusions.map((e, i) => <li key={i}>{e}</li>)}
                </ul>
                <p className="muted" style={{ margin: 0 }}>{snap.disclaimer}</p>
              </div>
            </details>
          )}
        </article>
      )}
    </div>
  );
}
