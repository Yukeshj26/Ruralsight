import type { HealthState } from '../api/client';
import type { Project, Site } from '../api/types';
import { LANGUAGES, useI18n } from '../i18n';
import { StatusBadge, type BadgeTone } from './StatusBadge';

interface HeaderProps {
  activeProject: Project | null;
  sites: Site[];
  activeSiteId: string | null;
  onSelectSite: (siteId: string) => void;
  health: HealthState;
  onRetryHealth: () => void;
  pendingSyncCount: number;
  syncing: boolean;
  onSyncNow: () => void;
  offlineReady?: boolean;
  offlineReason?: string;
  authRole?: string | null;
  onLogout?: (() => void) | undefined;
  menuOpen: boolean;
  onToggleMenu: () => void;
  evidenceOpen: boolean;
  onToggleEvidence: () => void;
}

const HEALTH_TONE: Record<HealthState, BadgeTone> = {
  checking: 'neutral',
  ok: 'success',
  database_unavailable: 'danger',
  unreachable: 'danger',
};

export function Header({
  activeProject,
  sites,
  activeSiteId,
  onSelectSite,
  health,
  onRetryHealth,
  pendingSyncCount,
  syncing,
  onSyncNow,
  offlineReady = false,
  offlineReason,
  authRole = null,
  onLogout,
  menuOpen,
  onToggleMenu,
  evidenceOpen,
  onToggleEvidence,
}: HeaderProps) {
  const { t, lang, setLang } = useI18n();

  return (
    <header className="topbar">
      <button
        type="button"
        className="topbar__menu button button--ghost button--small"
        aria-expanded={menuOpen}
        aria-controls="app-sidebar"
        onClick={onToggleMenu}
      >
        <span aria-hidden="true" className="hamburger" />
        <span>{menuOpen ? t('nav.close') : t('nav.menu')}</span>
      </button>

      <span className="topbar__brand" aria-hidden="true">
        {t('app.title')}
      </span>

      <div className="topbar__project">
        <span className="topbar__label">{t('header.activeProject')}</span>
        {activeProject ? (
          <span className="topbar__project-name">
            <span className="truncate" title={activeProject.name}>
              {activeProject.name}
            </span>
            <StatusBadge
              tone={activeProject.mode === 'DEMO' ? 'demo' : 'field'}
              large
              title={t(`mode.${activeProject.mode}.hint`)}
            >
              {t(`mode.${activeProject.mode}`)}
            </StatusBadge>
            {sites.length > 0 && (
              <select
                aria-label={t('common.site')}
                className="select"
                style={{ width: 'auto', minHeight: '2.05rem', padding: '0 0.65rem', fontSize: '0.84rem' }}
                value={activeSiteId ?? sites[0]?.id ?? ''}
                onChange={(e) => onSelectSite(e.target.value)}
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>{s.code} — {s.name}</option>
                ))}
              </select>
            )}
          </span>
        ) : (
          <span className="topbar__project-none">{t('header.noProject')}</span>
        )}
      </div>

      <div className="topbar__tools">
        <div className="health" role="status" aria-live="polite" aria-label={t('status.label')}>
          <StatusBadge tone={HEALTH_TONE[health]} dot>
            {t(`status.${health}`)}
          </StatusBadge>
          {(health === 'unreachable' || health === 'database_unavailable') && (
            <button type="button" className="button button--small button--secondary" onClick={onRetryHealth}>
              {t('common.retry')}
            </button>
          )}
        </div>

        {pendingSyncCount > 0 ? (
          <button
            type="button"
            className="button button--small button--primary"
            disabled={syncing}
            onClick={onSyncNow}
          >
            {syncing ? 'Syncing…' : `Sync (${pendingSyncCount})`}
          </button>
        ) : (
          <StatusBadge tone="success" title="No pending offline inspections">Synced</StatusBadge>
        )}

        <StatusBadge
          tone={offlineReady ? 'success' : 'neutral'}
          title={offlineReason ?? (offlineReady ? 'Shell and active project verified offline' : 'Offline readiness pending')}
        >
          {offlineReady ? 'Ready offline' : 'Online only'}
        </StatusBadge>

        {authRole && onLogout && (
          <button type="button" className="button button--small button--ghost" onClick={onLogout} title={`Signed in as ${authRole}`}>
            Sign out ({authRole})
          </button>
        )}

        <button
          type="button"
          className={`button button--small ${evidenceOpen ? 'button--selected' : 'button--secondary'}`}
          aria-pressed={evidenceOpen}
          onClick={onToggleEvidence}
        >
          {t('header.evidence')}
        </button>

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
    </header>
  );
}
