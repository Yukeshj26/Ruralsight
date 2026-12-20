import { Link } from 'react-router-dom';
import type { Project } from '../api/types';
import { useI18n } from '../i18n';
import { SettingsIcon } from './Icons';

interface HeaderProps {
  activeProject: Project | null;
  pendingSyncCount: number;
  syncing: boolean;
  onSyncNow: () => void;
}

export function Header({
  activeProject,
  pendingSyncCount,
  syncing,
  onSyncNow,
}: HeaderProps) {
  const { t } = useI18n();

  return (
    <header className="topbar">
      <div className="topbar__left">
        <Link to="/" className="topbar__brand">
          {t('app.title')}
        </Link>
        {activeProject && (
          <span className="topbar__project truncate" title={activeProject.name}>
            {activeProject.name}
          </span>
        )}
      </div>

      <div className="topbar__right">
        {pendingSyncCount > 0 && (
          <button
            type="button"
            className="button button--small button--secondary"
            disabled={syncing}
            onClick={onSyncNow}
          >
            {syncing ? t('header.syncing') : t('home.pendingSync', { count: String(pendingSyncCount) })}
          </button>
        )}
        <Link
          to="/settings"
          className="icon-button topbar__settings"
          aria-label={t('nav.settings')}
          title={t('nav.settings')}
        >
          <SettingsIcon size={20} />
        </Link>
      </div>
    </header>
  );
}
