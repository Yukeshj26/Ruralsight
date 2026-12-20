import { useState } from 'react';
import { apiPost } from '../../api/client';
import { useShell } from '../../app/Shell';
import { useI18n } from '../../i18n';
import { CreateProjectForm } from './CreateProjectForm';
import { ProjectPicker } from './ProjectPicker';

export function ProjectsPage() {
  const { t } = useI18n();
  const { activeProject, reloadProjects, reloadSites } = useShell();
  const [resetMsg, setResetMsg] = useState<string | null>(null);

  const handleResetDemo = async () => {
    if (!activeProject || activeProject.mode !== 'DEMO') return;
    if (!window.confirm('Reset this DEMO project back to the baseline synthetic fixture? FIELD projects are never affected.')) return;
    setResetMsg(null);
    try {
      await apiPost(`/projects/${activeProject.id}/reset-demo`, { confirm: true, actor_role: 'district_operator' });
      setResetMsg('Selected DEMO project reset to synthetic baseline.');
      reloadProjects();
      reloadSites();
    } catch (err) {
      setResetMsg(err instanceof Error ? err.message : 'Reset failed.');
    }
  };

  return (
    <div className="page">
      <h1 className="page__title">
        Local <span className="title-accent">projects</span>
      </h1>
      <p className="page__lead">
        {t('projects.listTitle')} — DEMO and FIELD projects are completely isolated on disk.
      </p>
      {resetMsg && <div className="notice notice--info">{resetMsg}</div>}
      {activeProject?.mode === 'DEMO' && (
        <div className="row-wrap" style={{ marginBottom: '1rem' }}>
          <button type="button" className="button button--small button--secondary" onClick={() => void handleResetDemo()}>
            Reset selected DEMO
          </button>
        </div>
      )}
      <div className="page__grid">
        <ProjectPicker />
        <CreateProjectForm />
      </div>
    </div>
  );
}
