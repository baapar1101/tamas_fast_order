import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Icon, type IconName } from '@web/components/Icon';
import { useAuth } from '@web/store/auth';
import { shopLink, useSites } from '../lib/sites';

const NAV: Array<{ to: string; label: string; icon: IconName; end?: boolean }> = [
  { to: '/dashboard', label: 'پیشخوان', icon: 'home', end: true },
  { to: '/wallet', label: 'کیف پول', icon: 'wallet' },
  { to: '/credit', label: 'اعتبار، چک و اقساط', icon: 'card' },
];

export function PayShell() {
  const { user, logout } = useAuth();
  const { shop } = useSites();
  const navigate = useNavigate();
  const displayName = user ? `${user.name ?? ''} ${user.lastName ?? ''}`.trim() || user.storeName || user.phone : '';

  return (
    <div className="pay-app">
      <header className="pay-header">
        <div className="pay-header__inner">
          <NavLink to={user ? "/dashboard" : "/"} className="pay-brand" aria-label={user ? "تماس پی، پیشخوان" : "تماس پی، صفحهٔ اصلی"}>
            <img src="/brand/T-mark-white.svg" alt="" width={28} height={34} />
            <img className="pay-brand__type" src="/brand/logotype-fa-white.svg" alt="تماس پی" height={30} />
          </NavLink>
          {user && (
            <nav className="pay-nav" aria-label="بخش‌های تماس پی">
              {NAV.map((item) => (
                <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `pay-nav__link${isActive ? ' is-active' : ''}`}>
                  <Icon name={item.icon} />
                  <span>{item.label}</span>
                </NavLink>
              ))}
            </nav>
          )}
          <span className="pay-header__spacer" />
          <a className="pay-header__shop" href={shopLink(shop, '/')} aria-label="فروشگاه تماس مارکت">
            <Icon name="bag" />
            <span>فروشگاه تماس مارکت</span>
          </a>
          {user && (
            <div className="pay-account">
              <span className="pay-account__name" title={user.phone}>{displayName}</span>
              <button
                type="button"
                className="pay-icon-btn"
                aria-label="خروج از تماس پی"
                title="خروج از تماس پی"
                onClick={() => { void logout().then(() => navigate('/login', { replace: true })); }}
              >
                <Icon name="logout" />
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="pay-main">
        <Outlet />
      </main>

      <footer className="pay-footer">
        <img src="/brand/T-mark.svg" alt="" width={18} height={22} />
        <span>تماس پی، سامانهٔ پرداخت و اعتبار مشتریان تماس مارکت</span>
        <span className="pay-footer__sep" aria-hidden="true">·</span>
        <Link to="/guide">آموزش و محاسبهٔ کارمزد</Link>
        <span className="pay-footer__sep" aria-hidden="true">·</span>
        <Link to="/terms">قوانین و مقررات</Link>
      </footer>

      {user && (
        <nav className="pay-tabbar" aria-label="بخش‌های تماس پی">
          {NAV.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `pay-tabbar__link${isActive ? ' is-active' : ''}`}>
              <Icon name={item.icon} />
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>
      )}
    </div>
  );
}
