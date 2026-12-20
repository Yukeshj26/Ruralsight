import { useEffect, useState } from 'react';
import { apiGet } from '../../api/client';
import { useShell } from '../../app/Shell';
import type { ResultEnvelope } from '../../api/types';
import { StatusBadge } from '../../components/StatusBadge';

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

export function ReportsPage() {
  const { activeProject } = useShell();
  const [snap, setSnap] = useState<ReportSnapshot | null>(null);
  const [demoChecks, setDemoChecks] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    if (!activeProject) return;
    apiGet<ResultEnvelope<ReportSnapshot>>(`/projects/${activeProject.id}/reports/summary`)
      .then((r) => setSnap(r.data))
      .catch(() => setSnap(null));
    setDemoChecks(null);
  }, [activeProject]);

  const runDemoChecks = async () => {
    if (!activeProject) return;
    try {
      const data = await apiGet<Record<string, unknown>>(`/projects/${activeProject.id}/demo-checks`);
      setDemoChecks(data);
    } catch {
      setDemoChecks({ error: 'DEMO-only endpoint unavailable or blocked for FIELD projects.' });
    }
  };

  if (!activeProject || !snap) {
    return (
      <div className="page">
        <h1 className="page__title">District <span className="title-accent">brief</span></h1>
        <p className="muted">Select an active project to view its redacted summary brief.</p>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: '0.75rem' }}>
        <h1 className="page__title" style={{ marginBottom: 0 }}>
          District <span className="title-accent">brief &amp; exports</span>
        </h1>
        <div className="row-wrap no-print">
          <button type="button" className="button button--primary button--small" onClick={() => window.print()}>Print / PDF</button>
          <a className="button button--secondary button--small" href={`/api/v1/projects/${activeProject.id}/reports/export.json`}>Export JSON</a>
          <a className="button button--secondary button--small" href={`/api/v1/projects/${activeProject.id}/reports/export.csv`}>Export CSV</a>
        </div>
      </div>

      {snap.project.synthetic_notice && (
        <div className="notice notice--warning">{snap.project.synthetic_notice}</div>
      )}

      <section className="card" style={{ marginBottom: '1rem' }}>
        <h2 className="card__title">{snap.project.name} — Snapshot rev {snap.project.revision}</h2>
        <p className="muted" style={{ fontSize: '0.86rem' }}>
          Generated: {snap.generated_at_ist} · Responsible role: {snap.responsible_role}
        </p>
        <div className="metrics-row">
          <div className="metric-tile"><div className="metric-tile__label">Sites</div><div className="metric-tile__value">{snap.counts.sites}</div></div>
          <div className="metric-tile"><div className="metric-tile__label">Findings</div><div className="metric-tile__value">{snap.counts.findings}</div></div>
          <div className="metric-tile"><div className="metric-tile__label">Visibility plans</div><div className="metric-tile__value">{snap.counts.visibility_layouts}</div></div>
          <div className="metric-tile"><div className="metric-tile__label">Saved budgets</div><div className="metric-tile__value">{snap.counts.saved_plans}</div></div>
        </div>
        <h3 style={{ fontSize: '1rem' }}>Known gaps</h3>
        <ul>
          {snap.known_gaps.map((g, i) => <li key={i}>{g}</li>)}
        </ul>
        <h3 style={{ fontSize: '1rem' }}>Privacy &amp; redaction exclusions</h3>
        <ul>
          {snap.exclusions.map((e, i) => <li key={i}>{e}</li>)}
        </ul>
        <p className="muted" style={{ fontSize: '0.84rem', marginBottom: 0 }}>{snap.disclaimer}</p>
      </section>

      {activeProject.mode === 'DEMO' && (
        <section className="card card--sand no-print">
          <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: '0.5rem' }}>
            <div>
              <h2 className="card__title" style={{ marginBottom: 0 }}>Live DEMO acceptance checks</h2>
              <span className="muted" style={{ fontSize: '0.82rem' }}>Recomputes all fixture checks via production backend services.</span>
            </div>
            <button type="button" className="button button--sage button--small" onClick={() => void runDemoChecks()}>Run live checks</button>
          </div>
          {demoChecks && (
            <pre className="mono" style={{ background: '#fff', padding: '0.85rem', borderRadius: '14px', border: '1px solid var(--color-border)', overflowX: 'auto' }}>
              {JSON.stringify(demoChecks, null, 2)}
            </pre>
          )}
          <div style={{ marginTop: '0.5rem' }}>
            <StatusBadge tone="demo">DEMO-only verification endpoint</StatusBadge>
          </div>
        </section>
      )}
    </div>
  );
}
