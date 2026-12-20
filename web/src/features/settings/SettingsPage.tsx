import { lazy, Suspense, useState } from 'react';
import { useShell } from '../../app/Shell';
import { LANGUAGES, useI18n } from '../../i18n';
import { listQueuedInspections } from '../../offline/db';
import { exportQueueAsJson } from '../../offline/sync';
import { CreateProjectForm } from '../projects/CreateProjectForm';
import { ProjectPicker } from '../projects/ProjectPicker';

const DiagnosticsPage = lazy(() =>
  import('../diagnostics/DiagnosticsPage').then((m) => ({ default: m.DiagnosticsPage })),
);

export function SettingsPage({ initialTab = 'general' }: { initialTab?: 'general' | 'diagnostics' }) {
  const { t, lang, setLang } = useI18n();
  const { activeProject, pendingSyncCount, syncNow, syncError, offlineReadiness, auth } = useShell();
  const [showDiagnostics, setShowDiagnostics] = useState(initialTab === 'diagnostics');
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const handleSync = async () => {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const res = await syncNow();
      setSyncMsg(
        res.remaining === 0
          ? 'All items synced.'
          : `${res.synced} synced, ${res.remaining} remaining${res.conflicts > 0 ? `, ${res.conflicts} need review` : ''}.`,
      );
    } finally {
      setSyncing(false);
    }
  };

  const handleExportQueue = async () => {
    if (!activeProject) return;
    const items = await listQueuedInspections({
      projectId: activeProject.id,
      projectMode: activeProject.mode,
      operatorKey: auth.operatorKey,
    });
    exportQueueAsJson(items, activeProject.id);
  };

  if (showDiagnostics) {
    return (
      <div className="page">
        <div className="row-wrap" style={{ marginBottom: '0.75rem' }}>
          <button
            type="button"
            className="button button--ghost button--small"
            onClick={() => setShowDiagnostics(false)}
          >
            ← {t('nav.settings')}
          </button>
        </div>
        <Suspense fallback={<p className="muted">{t('common.loading')}</p>}>
          <DiagnosticsPage />
        </Suspense>
      </div>
    );
  }

  return (
    <div className="page stack">
      <h1 className="page__title" style={{ marginBottom: 0 }}>
        {t('nav.settings')}
      </h1>

      <div className="page__grid">
        <ProjectPicker />
        <CreateProjectForm />
      </div>

      <section className="card">
        <h2 className="card__title">Preferences</h2>
        <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
          <span>{t('header.language')}</span>
          <div className="lang-switch" role="group" aria-label={t('header.language')}>
            {LANGUAGES.map((option) => (
              <button
                key={option.code}
                type="button"
                lang={option.code}
                className="lang-switch__option"
                aria-pressed={lang === option.code}
                onClick={() => setLang(option.code)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="card">
        <h2 className="card__title">Offline storage &amp; sync</h2>
        <p className="muted" style={{ fontSize: '0.9rem' }}>
          {offlineReadiness.ready ? 'Ready for offline use on this device.' : 'Connect online once to cache this project offline.'}
          {pendingSyncCount > 0 ? ` · ${pendingSyncCount} item(s) waiting to sync.` : ' · Nothing pending.'}
        </p>
        {(syncMsg || syncError) && (
          <div className={`notice ${syncError ? 'notice--error' : 'notice--info'}`}>{syncError ?? syncMsg}</div>
        )}
        <div className="row-wrap">
          <button
            type="button"
            className="button button--primary button--small"
            disabled={syncing || pendingSyncCount === 0}
            onClick={() => void handleSync()}
          >
            {syncing ? t('header.syncing') : t('header.syncNow')}
          </button>
          {pendingSyncCount > 0 && activeProject && (
            <button type="button" className="button button--secondary button--small" onClick={() => void handleExportQueue()}>
              Export pending JSON
            </button>
          )}
        </div>
      </section>

      {auth.authenticated && (
        <section className="card">
          <h2 className="card__title">Account</h2>
          <p className="muted" style={{ fontSize: '0.9rem' }}>Signed in as {auth.role ?? 'field officer'}.</p>
          <button type="button" className="button button--secondary button--small" onClick={() => void auth.logout()}>
            Sign out
          </button>
        </section>
      )}

      <section className="card card--sand">
        <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
          <div>
            <h2 className="card__title" style={{ marginBottom: '0.15rem' }}>Advanced diagnostics</h2>
            <p className="muted" style={{ fontSize: '0.86rem', margin: 0 }}>
              System readiness, AI model checks, and offline cache status.
            </p>
          </div>
          <button type="button" className="button button--secondary button--small" onClick={() => setShowDiagnostics(true)}>
            Open diagnostics
          </button>
        </div>
      </section>
    </div>
  );
}
