import { useEffect, useRef } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { safeSitePath } from '@tamas/shared';
import { useAuth } from '@web/store/auth';
import { PayState } from '../components/PayState';
import { startShopSignIn } from '../lib/handoff';
import { useSites } from '../lib/sites';

/**
 * Where the shop's "Tamas Pay" links land: straight to `next` when this browser
 * already has a Tamas Pay session, otherwise a quick round trip through the shop.
 */
export function StartPage() {
  const [params] = useSearchParams();
  const next = safeSitePath(params.get('next'));
  const { user, ready } = useAuth();
  const sites = useSites();
  const started = useRef(false);

  useEffect(() => {
    if (!ready || user || !sites.ready || started.current) return;
    started.current = true;
    void startShopSignIn(sites.shop, next);
  }, [ready, user, sites.ready, sites.shop, next]);

  if (ready && user) return <Navigate to={next} replace />;
  return <PayState kind="loading" title="در حال ورود با حساب تماس مارکت…" text="چند لحظه صبر کنید." />;
}
