import { createBrowserRouter, Link, type RouteObject } from 'react-router-dom';
import { AuditsPage } from '../features/audits/Page';
import { DiagnosticsPage } from '../features/diagnostics/DiagnosticsPage';
import { EvaluationPage } from '../features/evaluation/Page';
import { OverviewPage } from '../features/overview/OverviewPage';
import { PlanningPage } from '../features/planning/Page';
import { ProjectsPage } from '../features/projects/ProjectsPage';
import { ReportsPage } from '../features/reports/Page';
import { SpeedPage } from '../features/speed/SpeedPage';
import { VisibilityPage } from '../features/visibility/Page';
import { useI18n } from '../i18n';
import { Shell } from './Shell';

function NotFoundPage() {
  const { t } = useI18n();
  return (
    <div className="page">
      <h1 className="page__title">{t('notFound.title')}</h1>
      <p>{t('notFound.body')}</p>
      <Link className="button button--primary" to="/">
        {t('notFound.home')}
      </Link>
    </div>
  );
}

export const routes: RouteObject[] = [
  {
    path: '/',
    element: <Shell />,
    children: [
      { index: true, element: <OverviewPage /> },
      { path: 'village-map', element: <OverviewPage /> },
      { path: 'projects', element: <ProjectsPage /> },
      { path: 'junction-visibility', element: <VisibilityPage /> },
      { path: 'infrastructure-audit', element: <AuditsPage /> },
      { path: 'speed', element: <SpeedPage initialTab="video" /> },
      { path: 'video-speed', element: <SpeedPage initialTab="video" /> },
      { path: 'bus-gps', element: <SpeedPage initialTab="fleet" /> },
      { path: 'budget-planner', element: <PlanningPage /> },
      { path: 'follow-up', element: <EvaluationPage /> },
      { path: 'reports', element: <ReportsPage /> },
      { path: 'diagnostics', element: <DiagnosticsPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

export const createAppRouter = () => createBrowserRouter(routes);
