import { useEffect, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { LANDING_SETTING_KEY, yaldaOnlyUntil } from '@tamas/shared';
import { useBootstrap } from './hooks';
import { YALDA_PATH } from './pointsCampaign';

/** Still reachable while the storefront shows only Yalda: the admin panel, the terms and bank payment returns. */
const OPEN_PATHS = [YALDA_PATH, '/admin', '/terms', '/payment/result', '/pay-connect', '/pay-return'];

const isOpen = (pathname: string) => OPEN_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));

/**
 * While the admin's «فقط صفحهٔ یلدا» switch is on, every other storefront
 * address opens the Yalda page. It turns itself off at the chosen time.
 */
export function YaldaOnlyGate({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const bootstrap = useBootstrap();
  const until = yaldaOnlyUntil(bootstrap.data?.settings[LANDING_SETTING_KEY]);
  const [, setTick] = useState(0);

  useEffect(() => {
    const remaining = until === null ? 0 : until - Date.now();
    if (remaining <= 0) return;
    // setTimeout caps at about 24.8 days; a longer switch re-checks then.
    const timer = window.setTimeout(() => setTick((tick) => tick + 1), Math.min(remaining + 250, 2_000_000_000));
    return () => window.clearTimeout(timer);
  }, [until]);

  if (until !== null && Date.now() < until && !isOpen(pathname)) return <Navigate to={YALDA_PATH} replace />;
  return <>{children}</>;
}
