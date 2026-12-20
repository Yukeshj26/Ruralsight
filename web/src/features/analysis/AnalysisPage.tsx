import { lazy, Suspense } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useI18n } from '../../i18n';

const SpeedPage = lazy(() => import('../speed/SpeedPage').then((m) => ({ default: m.SpeedPage })));
const VisibilityPage = lazy(() => import('../visibility/Page').then((m) => ({ default: m.VisibilityPage })));
const PlanningPage = lazy(() => import('../planning/Page').then((m) => ({ default: m.PlanningPage })));
const EvaluationPage = lazy(() => import('../evaluation/Page').then((m) => ({ default: m.EvaluationPage })));

export type AnalysisTab = 'vehicles' | 'visibility' | 'journeys' | 'planning' | 'follow-up';

const TABS: { id: AnalysisTab; label: string }[] = [
  { id: 'vehicles', label: 'Vehicles' },
  { id: 'visibility', label: 'Visibility' },
  { id: 'journeys', label: 'Journeys' },
  { id: 'planning', label: 'Planning' },
  { id: 'follow-up', label: 'Follow-up' },
];

export function AnalysisPage({ initialTab = 'vehicles' }: { initialTab?: AnalysisTab }) {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const paramTab = params.get('tab') as AnalysisTab | null;
  const activeTab: AnalysisTab =
    paramTab && TABS.some((item) => item.id === paramTab) ? paramTab : initialTab;

  const setTab = (next: AnalysisTab) => {
    setParams({ tab: next }, { replace: true });
  };

  return (
    <div className="page">
      <div className="tabs" role="tablist" aria-label="Analysis sections">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={activeTab === item.id}
            className="tab"
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <Suspense fallback={<p className="muted">{t('common.loading')}</p>}>
        {activeTab === 'vehicles' && <SpeedPage initialTab="video" />}
        {activeTab === 'visibility' && <VisibilityPage />}
        {activeTab === 'journeys' && <SpeedPage initialTab="fleet" />}
        {activeTab === 'planning' && <PlanningPage />}
        {activeTab === 'follow-up' && <EvaluationPage />}
      </Suspense>
    </div>
  );
}
