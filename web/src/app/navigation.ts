import type { MessageKey } from '../i18n';

export type NavIconKey = 'home' | 'map' | 'inspect' | 'analysis' | 'reports' | 'settings';

export interface PrimaryNavItem {
  to: string;
  labelKey: MessageKey;
  icon: NavIconKey;
  end?: boolean;
  matchPrefixes?: string[];
}

export const PRIMARY_NAV: PrimaryNavItem[] = [
  { to: '/', labelKey: 'nav.home', icon: 'home', end: true },
  { to: '/map', labelKey: 'nav.map', icon: 'map', matchPrefixes: ['/map', '/village-map'] },
  { to: '/inspect', labelKey: 'nav.inspect', icon: 'inspect', matchPrefixes: ['/inspect', '/infrastructure-audit'] },
  {
    to: '/analysis',
    labelKey: 'nav.analysis',
    icon: 'analysis',
    matchPrefixes: ['/analysis', '/speed', '/video-speed', '/bus-gps', '/junction-visibility', '/budget-planner', '/follow-up'],
  },
  { to: '/reports', labelKey: 'nav.reports', icon: 'reports', matchPrefixes: ['/reports'] },
];

export const SETTINGS_NAV: PrimaryNavItem = {
  to: '/settings',
  labelKey: 'nav.settings',
  icon: 'settings',
  matchPrefixes: ['/settings', '/projects', '/diagnostics'],
};

export const ACTIVE_PROJECT_STORAGE_KEY = 'ruralsight.activeProjectId';
export const ACTIVE_SITE_STORAGE_KEY = 'ruralsight.activeSiteId';
