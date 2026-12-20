import { Link, useLocation } from 'react-router-dom';
import { PRIMARY_NAV, SETTINGS_NAV, type NavIconKey, type PrimaryNavItem } from '../app/navigation';
import { LANGUAGES, useI18n } from '../i18n';
import { AnalysisIcon, HomeIcon, InspectIcon, MapIcon, ReportsIcon, SettingsIcon } from './Icons';

function NavIcon({ name, size = 19 }: { name: NavIconKey; size?: number }) {
  switch (name) {
    case 'home': return <HomeIcon size={size} />;
    case 'map': return <MapIcon size={size} />;
    case 'inspect': return <InspectIcon size={size} />;
    case 'analysis': return <AnalysisIcon size={size} />;
    case 'reports': return <ReportsIcon size={size} />;
    case 'settings': return <SettingsIcon size={size} />;
  }
}

export function isNavActive(item: PrimaryNavItem, pathname: string): boolean {
  if (item.end) return pathname === item.to;
  if (item.matchPrefixes) {
    return item.matchPrefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
  }
  return pathname === item.to || pathname.startsWith(`${item.to}/`);
}

export function Sidebar() {
  const { t, lang, setLang } = useI18n();
  const { pathname } = useLocation();

  return (
    <aside id="app-sidebar" className="sidebar">
      <Link to="/" className="sidebar__brand">
        <span className="sidebar__logo" aria-hidden="true">R</span>
        <span className="sidebar__title">{t('app.title')}</span>
      </Link>

      <nav className="sidebar__nav" aria-label={t('nav.label')}>
        <ul className="nav-list">
          {PRIMARY_NAV.map((item) => {
            const active = isNavActive(item, pathname);
            return (
              <li key={item.to}>
                <Link
                  to={item.to}
                  aria-current={active ? 'page' : undefined}
                  className={`nav-link${active ? ' nav-link--active' : ''}`}
                >
                  <NavIcon name={item.icon} />
                  <span>{t(item.labelKey)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="sidebar__footer">
        <Link
          to={SETTINGS_NAV.to}
          aria-current={isNavActive(SETTINGS_NAV, pathname) ? 'page' : undefined}
          className={`nav-link${isNavActive(SETTINGS_NAV, pathname) ? ' nav-link--active' : ''}`}
        >
          <NavIcon name="settings" />
          <span>{t(SETTINGS_NAV.labelKey)}</span>
        </Link>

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
    </aside>
  );
}

export { NavIcon };
