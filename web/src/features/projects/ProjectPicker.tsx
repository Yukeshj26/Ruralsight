import { useShell } from '../../app/Shell';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { StatusBadge } from '../../components/StatusBadge';
import { formatDateTime, useI18n } from '../../i18n';

export function ProjectPicker() {
  const { t, lang } = useI18n();
  const { projects, reloadProjects, activeProject, selectProject, staleSelection } = useShell();

  return (
    <section className="card" aria-labelledby="project-list-heading">
      <h2 id="project-list-heading" className="card__title">
        {t('projects.listTitle')}
      </h2>

      {staleSelection && (
        <p className="notice notice--warning" role="status">
          {t('projects.staleSelection')}
        </p>
      )}

      {projects.status === 'loading' && (
        <p className="muted" role="status">
          {t('projects.loading')}
        </p>
      )}
      {projects.status === 'error' && (
        <ErrorState message={t('projects.loadError')} onRetry={reloadProjects} />
      )}
      {projects.status === 'ready' && projects.items.length === 0 && (
        <EmptyState title={t('projects.emptyTitle')} body={t('projects.emptyBody')} />
      )}
      {projects.status === 'ready' && projects.items.length > 0 && (
        <ul className="project-list">
          {projects.items.map((project) => {
            const isActive = activeProject?.id === project.id;
            return (
              <li key={project.id} className={`project-list__item${isActive ? ' project-list__item--active' : ''}`}>
                <div className="project-list__info">
                  <span className="project-list__name">{project.name}</span>
                  <span className="project-list__meta">
                    <StatusBadge tone={project.mode === 'DEMO' ? 'demo' : 'field'}>
                      {t(`mode.${project.mode}`)}
                    </StatusBadge>
                    <time dateTime={project.created_at} className="muted">
                      {formatDateTime(project.created_at, lang)}
                    </time>
                  </span>
                </div>
                <button
                  type="button"
                  className={`button ${isActive ? 'button--selected' : 'button--secondary'}`}
                  aria-pressed={isActive}
                  aria-label={`${isActive ? t('projects.selected') : t('projects.select')}: ${project.name}`}
                  onClick={() => selectProject(project.id)}
                >
                  {isActive ? t('projects.selected') : t('projects.select')}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
