import { Link, useLocation } from 'react-router-dom';
import { PRIMARY_NAV } from '../app/navigation';
import { useI18n } from '../i18n';
import { isNavActive, NavIcon } from './Sidebar';

export function BottomNav() {
  const { t } = useI18n();
  const { pathname } = useLocation();

  return (
    <nav className="bottom-nav" aria-label="Mobile navigation">
      {PRIMARY_NAV.map((item) => {
        const active = isNavActive(item, pathname);
        return (
          <Link
            key={item.to}
            to={item.to}
            aria-current={active ? 'page' : undefined}
            className={`bottom-nav__item${active ? ' bottom-nav__item--active' : ''}`}
          >
            <NavIcon name={item.icon} size={20} />
            <span className="bottom-nav__label">{t(item.labelKey)}</span>
          </Link>
        );
      })}
    </nav>
  );
}
