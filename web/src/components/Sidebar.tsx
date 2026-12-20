import { useEffect, useRef } from 'react';
import { NavLink } from 'react-router-dom';
import { MODULE_NAV, PRIMARY_NAV } from '../app/navigation';
import type { CapabilitiesResponse } from '../api/types';
import { useI18n } from '../i18n';

export type CapabilitiesState =
  | { status: 'loading' }
  | { status: 'ready'; data: CapabilitiesResponse }
  | { status: 'error' };

interface SidebarProps {
  capabilities: CapabilitiesState;
  open: boolean;
  onNavigate: () => void;
}

export function Sidebar({ open, onNavigate }: SidebarProps) {
  const { t } = useI18n();
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    if (open) ref.current?.querySelector<HTMLElement>('a.nav-link')?.focus();
  }, [open]);

  return (
    <aside id="app-sidebar" ref={ref} className={`sidebar${open ? ' sidebar--open' : ''}`}>
      <div className="sidebar__brand">
        <span className="sidebar__logo" aria-hidden="true">R</span>
        <div>
          <p className="sidebar__title">{t('app.title')}</p>
          <p className="sidebar__tagline">{t('app.tagline')}</p>
        </div>
      </div>

      <nav aria-label={t('nav.label')}>
        <ul className="nav-list">
          {PRIMARY_NAV.map((item) => (
            <li key={item.to}>
              <NavLink
                to={item.to}
                end={item.end ?? false}
                className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
                onClick={onNavigate}
              >
                {t(item.labelKey)}
              </NavLink>
            </li>
          ))}
        </ul>

        <h2 className="nav-heading" id="workspace-modules-heading">
          {t('nav.modules')}
        </h2>
        <ul className="nav-list" aria-labelledby="workspace-modules-heading">
          {MODULE_NAV.map((item) => (
            <li key={item.key}>
              <NavLink
                to={item.path}
                className={({ isActive }) => `nav-link${isActive ? ' nav-link--active' : ''}`}
                onClick={onNavigate}
              >
                {t(item.labelKey)}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </aside>
  );
}
