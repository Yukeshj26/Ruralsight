import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiGet } from '../../api/client';
import type { ResultEnvelope } from '../../api/types';
import { useShell } from '../../app/Shell';
import { EmptyState } from '../../components/EmptyState';
import { CameraIcon, MapIcon, VideoIcon } from '../../components/Icons';
import { useI18n } from '../../i18n';

interface ActivityItem {
  id: string;
  kind: 'inspection' | 'video' | 'report';
  title: string;
  subtitle: string;
  to: string;
  timestamp: string;
}

interface FindingBrief {
  id: string;
  subject: string;
  state: string;
  created_at?: string;
}

interface VideoJobBrief {
  id: string;
  label: string;
  status: string;
  created_at?: string;
}

interface PlanBrief {
  id: string;
  name: string;
  state: string;
  created_at?: string;
}

export function HomePage() {
  const { t } = useI18n();
  const { activeProject, activeSite, pendingSyncCount, syncError, syncNow } = useShell();
  const [recent, setRecent] = useState<ActivityItem[]>([]);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    if (!activeProject) {
      setRecent([]);
      return;
    }
    let cancelled = false;
    const pid = activeProject.id;

    Promise.all([
      apiGet<ResultEnvelope<FindingBrief[]>>(`/projects/${pid}/findings`).catch(() => ({ data: [] as FindingBrief[] })),
      apiGet<ResultEnvelope<VideoJobBrief[]>>(`/projects/${pid}/video/jobs`).catch(() => ({ data: [] as VideoJobBrief[] })),
      apiGet<ResultEnvelope<PlanBrief[]>>(`/projects/${pid}/plans`).catch(() => ({ data: [] as PlanBrief[] })),
    ]).then(([findingsRes, jobsRes, plansRes]) => {
      if (cancelled) return;
      const items: ActivityItem[] = [];
      const latestFinding = findingsRes.data[0];
      if (latestFinding) {
        items.push({
          id: `f-${latestFinding.id}`,
          kind: 'inspection',
          title: latestFinding.subject,
          subtitle: `Inspection · ${latestFinding.state}`,
          to: '/inspect',
          timestamp: latestFinding.created_at ?? '',
        });
      }
      const latestJob = jobsRes.data[0];
      if (latestJob) {
        items.push({
          id: `v-${latestJob.id}`,
          kind: 'video',
          title: latestJob.label,
          subtitle: `Video analysis · ${latestJob.status}`,
          to: '/analysis?tab=vehicles',
          timestamp: latestJob.created_at ?? '',
        });
      }
      const latestPlan = plansRes.data[0];
      if (latestPlan) {
        items.push({
          id: `p-${latestPlan.id}`,
          kind: 'report',
          title: latestPlan.name,
          subtitle: `Saved plan · ${latestPlan.state}`,
          to: '/reports',
          timestamp: latestPlan.created_at ?? '',
        });
      }
      setRecent(items.slice(0, 3));
    });

    return () => {
      cancelled = true;
    };
  }, [activeProject]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      await syncNow();
    } finally {
      setSyncing(false);
    }
  };

  if (!activeProject) {
    return (
      <div className="page page--narrow">
        <header className="home-head">
          <h1 className="page__title">{t('app.title')}</h1>
        </header>
        <EmptyState
          title={t('home.noProjectTitle')}
          body={t('home.noProjectBody')}
          action={
            <Link className="button button--primary" to="/settings">
              {t('home.createProject')}
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div className="page page--narrow">
      <header className="home-head">
        <h1 className="page__title">{t('app.title')}</h1>
        <p className="home-head__project">
          {activeProject.name}
          {activeSite ? ` · ${activeSite.name}` : ''}
        </p>
      </header>

      {(pendingSyncCount > 0 || syncError) && (
        <div className={`notice ${syncError ? 'notice--error' : 'notice--warning'} home-sync`} role="status">
          <span>
            {syncError ?? t('home.pendingSync', { count: String(pendingSyncCount) })}
          </span>
          <button
            type="button"
            className="button button--small button--secondary"
            disabled={syncing}
            onClick={() => void handleSync()}
          >
            {syncing ? t('header.syncing') : t('header.syncNow')}
          </button>
        </div>
      )}

      <section aria-labelledby="home-actions-heading" className="home-section">
        <h2 id="home-actions-heading" className="section-label">
          {t('home.prompt')}
        </h2>
        <div className="action-stack">
          <Link to="/inspect" className="action-tile action-tile--primary">
            <span className="action-tile__icon"><CameraIcon size={22} /></span>
            <span className="action-tile__label">{t('home.startInspection')}</span>
          </Link>
          <Link to="/analysis?tab=vehicles" className="action-tile">
            <span className="action-tile__icon"><VideoIcon size={22} /></span>
            <span className="action-tile__label">{t('home.analyzeVideo')}</span>
          </Link>
          <Link to="/map" className="action-tile">
            <span className="action-tile__icon"><MapIcon size={22} /></span>
            <span className="action-tile__label">{t('home.viewMap')}</span>
          </Link>
        </div>
      </section>

      <section aria-labelledby="home-recent-heading" className="home-section">
        <div className="section-row">
          <h2 id="home-recent-heading" className="section-label" style={{ margin: 0 }}>
            {t('home.recentTitle')}
          </h2>
          {recent.length > 0 && (
            <Link to="/reports" className="text-link">
              {t('home.viewAll')}
            </Link>
          )}
        </div>

        {recent.length === 0 ? (
          <p className="muted" style={{ marginTop: '0.5rem' }}>{t('home.emptyActivity')}</p>
        ) : (
          <ul className="plain-list activity-list">
            {recent.map((item) => (
              <li key={item.id} className="activity-list__item">
                <Link to={item.to} className="activity-list__link">
                  <span className="activity-list__title">{item.title}</span>
                  <span className="activity-list__meta muted">{item.subtitle}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
