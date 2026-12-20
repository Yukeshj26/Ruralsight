import type { MessageKey } from '../i18n';

export interface PrimaryNavItem {
  to: string;
  labelKey: MessageKey;
  end?: boolean;
}

export interface ModuleNavItem {
  key: string;
  labelKey: MessageKey;
  path: string;
}

export const PRIMARY_NAV: PrimaryNavItem[] = [
  { to: '/', labelKey: 'nav.overview', end: true },
  { to: '/projects', labelKey: 'nav.projects' },
  { to: '/diagnostics', labelKey: 'nav.diagnostics' },
];

export const MODULE_NAV: ModuleNavItem[] = [
  { key: 'visibility', labelKey: 'modules.visibility', path: '/junction-visibility' },
  { key: 'audits', labelKey: 'modules.audits', path: '/infrastructure-audit' },
  { key: 'speed', labelKey: 'modules.speed', path: '/speed' },
  { key: 'planning', labelKey: 'modules.planning', path: '/budget-planner' },
  { key: 'evaluation', labelKey: 'modules.evaluation', path: '/follow-up' },
  { key: 'reports', labelKey: 'modules.reports', path: '/reports' },
];

export const IMPLEMENTED_MODULE_PATHS: ReadonlySet<string> = new Set<string>([
  '/village-map',
  '/junction-visibility',
  '/infrastructure-audit',
  '/speed',
  '/video-speed',
  '/bus-gps',
  '/budget-planner',
  '/follow-up',
  '/reports',
  '/diagnostics',
]);

export const ACTIVE_PROJECT_STORAGE_KEY = 'ruralsight.activeProjectId';
export const ACTIVE_SITE_STORAGE_KEY = 'ruralsight.activeSiteId';
