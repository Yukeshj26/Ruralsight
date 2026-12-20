import { lazy, Suspense } from 'react';
import { createBrowserRouter, Link, type RouteObject } from 'react-router-dom';
import { HomePage } from '../features/home/HomePage';
import { useI18n } from '../i18n';
import { Shell } from './Shell';

const MapPage = lazy(() => import('../features/map/MapPage').then((m) => ({ default: m.MapPage })));
const AuditsPage = lazy(() => import('../features/audits/Page').then((m) => ({ default: m.AuditsPage })));
const AnalysisPage = lazy(() => import('../features/analysis/AnalysisPage').then((m) => ({ default: m.AnalysisPage })));
const ReportsPage = lazy(() => import('../features/reports/Page').then((m) => ({ default: m.ReportsPage })));
const SettingsPage = lazy(() => import('../features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })));

function LoadingFallback() {
  const { t } = useI18n();
  return <p className="muted">{t('common.loading')}</p>;
}

function withSuspense(node: React.ReactNode) {
  return <Suspense fallback={<LoadingFallback />}>{node}</Suspense>;
}

function NotFoundPage() {
  const { t } = useI18n();
  return (
    <div className="page page--narrow">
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
      { index: true, element: <HomePage /> },
      { path: 'map', element: withSuspense(<MapPage />) },
      { path: 'village-map', element: withSuspense(<MapPage />) },
      { path: 'inspect', element: withSuspense(<AuditsPage />) },
      { path: 'infrastructure-audit', element: withSuspense(<AuditsPage />) },
      { path: 'analysis', element: withSuspense(<AnalysisPage />) },
      { path: 'speed', element: withSuspense(<AnalysisPage initialTab="vehicles" />) },
      { path: 'video-speed', element: withSuspense(<AnalysisPage initialTab="vehicles" />) },
      { path: 'bus-gps', element: withSuspense(<AnalysisPage initialTab="journeys" />) },
      { path: 'junction-visibility', element: withSuspense(<AnalysisPage initialTab="visibility" />) },
      { path: 'budget-planner', element: withSuspense(<AnalysisPage initialTab="planning" />) },
      { path: 'follow-up', element: withSuspense(<AnalysisPage initialTab="follow-up" />) },
      { path: 'reports', element: withSuspense(<ReportsPage />) },
      { path: 'settings', element: withSuspense(<SettingsPage />) },
      { path: 'projects', element: withSuspense(<SettingsPage />) },
      { path: 'diagnostics', element: withSuspense(<SettingsPage initialTab="diagnostics" />) },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

export const createAppRouter = () => createBrowserRouter(routes);
