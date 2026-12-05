import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { UserDTO } from '@tamas/shared';
import { api } from '@web/lib/api';
import { useAuth } from '@web/store/auth';
import { PayState } from '../components/PayState';
import { parseHandoffFragment, takePendingHandoff } from '../lib/handoff';

interface RedeemResponse {
  token: string;
  user: UserDTO;
  complete: boolean;
  missing: string[];
  isNew: boolean;
}

/** The shop sends the shopper back here with a one-time code in the fragment. */
export function ContinuePage() {
  const navigate = useNavigate();
  const applyLogin = useAuth((state) => state.applyLogin);
  const [error, setError] = useState('');
  const handled = useRef(false);

  useEffect(() => {
    if (handled.current) return;
    handled.current = true;
    const fragment = parseHandoffFragment(window.location.hash);
    // Never leave the code in the address bar or in history.
    window.history.replaceState(window.history.state, '', window.location.pathname);
    const pending = takePendingHandoff();
    if (!fragment || !pending) {
      setError('این لینک ورود در این مرورگر شروع نشده یا منقضی شده است.');
      return;
    }
    api.post<RedeemResponse>('/auth/handoff/redeem', { code: fragment.code, verifier: pending.verifier })
      .then((data) => {
        applyLogin(data);
        navigate(fragment.next, { replace: true });
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'ورود انجام نشد.'));
  }, [applyLogin, navigate]);

  if (!error) return <PayState kind="loading" title="در حال ورود به تماس پی…" />;
  return (
    <PayState kind="error" title="ورود انجام نشد" text={error}>
      <Link to="/login" className="pay-btn pay-btn--primary">ورود دوباره</Link>
    </PayState>
  );
}
