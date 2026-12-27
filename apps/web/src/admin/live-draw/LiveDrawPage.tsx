import { useEffect, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { formatNumber, ticketOwner, type LiveDrawEntrant, type LiveDrawView } from '@tamas/shared';
import { api } from '../../lib/api';
import { useAuth } from '../../store/auth';
import { buildReel, WINNER_INDEX } from './reel';
import './live-draw.css';

type Stage = 'intro' | 'first' | 'pool' | 'spinning' | 'result';
/** rehearsal: nothing is stored; real: the one recorded draw; replay: show the recorded result again. */
type Mode = 'rehearsal' | 'real' | 'replay';

interface Outcome {
  name: string;
  phone: string;
  points: number;
  ticket: number | null;
  totalTickets: number | null;
  /** Null in a rehearsal: the prize is only worked out for the real winner. */
  creditAmount: number | null;
}

const SPIN_MS = 12_000;

function randomTicket(total: number): number {
  // Rehearsal only; the real ticket is drawn on the server.
  return 1 + Math.floor(Math.random() * total);
}

/** The strip of names that slows down and stops on the winner. */
function Reel({ cards, onDone }: { cards: LiveDrawEntrant[]; onDone: () => void }) {
  const strip = useRef<HTMLDivElement>(null);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    const element = strip.current;
    const winner = element?.children[WINNER_INDEX] as HTMLElement | undefined;
    const frame = element?.parentElement;
    if (!element || !winner || !frame) return undefined;
    // Stop a little off the card's centre, so the last moment is not predictable.
    const drift = (Math.random() - 0.5) * winner.offsetWidth * 0.6;
    const distance = winner.offsetLeft + winner.offsetWidth / 2 - frame.clientWidth / 2 + drift;
    const spin = element.animate(
      [{ transform: 'translateX(0)' }, { transform: `translateX(${-distance}px)` }],
      { duration: SPIN_MS, easing: 'cubic-bezier(0.12, 0.72, 0.08, 1)', fill: 'forwards' },
    );
    let pause = 0;
    spin.onfinish = () => {
      winner.classList.add('is-winner');
      pause = window.setTimeout(() => done.current(), 1_400);
    };
    return () => {
      spin.cancel();
      window.clearTimeout(pause);
    };
  }, [cards]);

  return (
    <div className="ld-reel" dir="ltr" aria-hidden="true">
      <div className="ld-reel-strip" ref={strip}>
        {cards.map((card, index) => (
          <div className="ld-card" key={index} dir="rtl">
            <strong>{card.name}</strong>
            <span dir="ltr">{card.phone}</span>
          </div>
        ))}
      </div>
      <i className="ld-reel-pointer" />
    </div>
  );
}

const SEEDS = Array.from({ length: 46 }, (_, index) => ({
  left: (index * 37 + 9) % 100,
  size: 8 + (index * 7) % 12,
  delay: (index % 12) * 90,
  drift: ((index * 53) % 40) - 20,
  gold: index % 3 === 0,
}));

/** Pomegranate seeds and gold falling once behind the winner's name. */
function FallingSeeds() {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    [...(box.current?.children ?? [])].forEach((seed, index) => {
      const { drift, delay } = SEEDS[index]!;
      seed.animate(
        [{ transform: 'translateY(-12vh)', opacity: 1 }, { transform: `translate(${drift}vw, 112vh) rotate(${drift * 24}deg)`, opacity: 1 }],
        { duration: 3_400 + (index % 5) * 420, delay, easing: 'cubic-bezier(0.3, 0.1, 0.7, 1)', fill: 'backwards' },
      );
    });
  }, []);
  return (
    <div className="ld-seeds" ref={box} aria-hidden="true">
      {SEEDS.map((seed, index) => <i key={index} className={seed.gold ? 'is-gold' : ''} style={{ left: `${seed.left}%`, width: seed.size, height: seed.size * 1.25 }} />)}
    </div>
  );
}

/**
 * The full-screen Yalda draw for a live broadcast: first place, then everyone
 * in the draw, then the spin. It is on air, so it only ever has first names and
 * masked phones. The server picks and stores the winner before the names spin;
 * if this page is reloaded mid-spin, it offers the stored result again.
 */
export function LiveDrawPage() {
  const { ready, hasPermission } = useAuth();
  const allowed = hasPermission('manage_settings');
  const query = useQuery({
    queryKey: ['admin', 'live-draw'],
    queryFn: () => api.get<{ view: LiveDrawView }>('/admin/points-campaign/live-draw'),
    enabled: ready && allowed,
    refetchOnWindowFocus: false,
  });
  const [stage, setStage] = useState<Stage>('intro');
  const [mode, setMode] = useState<Mode>('rehearsal');
  const [confirming, setConfirming] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [error, setError] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [cards, setCards] = useState<LiveDrawEntrant[]>([]);

  useEffect(() => {
    const previous = document.title;
    document.title = 'قرعه‌کشی زنده | تماس مارکت';
    return () => { document.title = previous; };
  }, []);

  if (!ready) return <div className="ld" />;
  if (!allowed) return <Navigate to="/admin" replace />;
  if (query.isError || !query.data) {
    return (
      <div className="ld">
        <main className="ld-stage">
          <p className="ld-lead">{query.isError ? (query.error as Error).message : 'در حال آماده‌سازی…'}</p>
          {query.isError && <button type="button" className="ld-btn" onClick={() => void query.refetch()}>تلاش دوباره</button>}
        </main>
      </div>
    );
  }

  const view = query.data.view;
  const buyers = view.entrants.filter((row) => row.points > 0);
  const signups = view.entrants.filter((row) => row.points === 0);

  const begin = (next: Mode) => {
    setMode(next);
    setConfirming(false);
    setError('');
    setOutcome(null);
    setStage(view.first ? 'first' : 'pool');
  };

  const spinTo = (winner: Outcome) => {
    setOutcome(winner);
    setCards(buildReel(view.entrants, winner));
    setStage('spinning');
  };

  const showStored = (result: NonNullable<LiveDrawView['result']>) => spinTo(result);

  const spin = async () => {
    setError('');
    if (mode === 'replay' && view.result) return showStored(view.result);
    if (mode === 'rehearsal') {
      const ticket = randomTicket(view.totalTickets);
      const winner = ticketOwner(view.entrants, ticket);
      if (winner) spinTo({ ...winner, ticket, totalTickets: view.totalTickets, creditAmount: null });
      return;
    }
    setDrawing(true);
    try {
      await api.post('/admin/points-campaign/draw', { fingerprint: view.fingerprint });
    } catch (err) {
      setError((err as Error).message);
    }
    // Read the stored result either way: a lost answer may still have been a completed draw.
    const fresh = await query.refetch();
    setDrawing(false);
    const result = fresh.data?.view.result;
    if (result) {
      setError('');
      showStored(result);
    }
  };

  return (
    <div className={`ld ld--${stage}`}>
      {mode === 'rehearsal' && stage !== 'intro' && <p className="ld-rehearsal" role="status">تمرین؛ چیزی ثبت نمی‌شود</p>}

      {stage === 'intro' && (
        <main className="ld-stage">
          <h1 className="ld-title">قرعه‌کشی {view.title}</h1>
          <p className="ld-lead">{view.rule}</p>
          {view.result ? (
            <>
              <button type="button" className="ld-btn" onClick={() => begin('replay')}>نمایش نتیجه</button>
              <p className="ld-note">قرعه‌کشی انجام و ثبت شده است.</p>
            </>
          ) : view.phase !== 'ended' ? (
            <p className="ld-note">قرعه‌کشی بعد از پایان کمپین باز می‌شود.</p>
          ) : confirming ? (
            <div className="ld-confirm" role="alertdialog" aria-labelledby="ld-confirm-title">
              <p id="ld-confirm-title"><strong>این اجرای اصلی است.</strong> برنده یک بار انتخاب می‌شود، جایزه به کیف پولش می‌رود و قابل تکرار نیست.</p>
              <div className="ld-actions">
                <button type="button" className="ld-btn" onClick={() => begin('real')}>لایو شروع شده، برویم</button>
                <button type="button" className="ld-btn ld-btn--quiet" autoFocus onClick={() => setConfirming(false)}>برگشت</button>
              </div>
            </div>
          ) : (
            <div className="ld-actions">
              <button type="button" className="ld-btn" disabled={!view.totalTickets} onClick={() => setConfirming(true)}>شروع قرعه‌کشی</button>
              <button type="button" className="ld-btn ld-btn--quiet" disabled={!view.totalTickets} onClick={() => begin('rehearsal')}>تمرین</button>
            </div>
          )}
        </main>
      )}

      {stage === 'first' && view.first && (
        <main className="ld-stage">
          <p className="ld-lead">نفر اول جدول امتیازها</p>
          <h1 className="ld-name">{view.first.name}</h1>
          <p className="ld-phone" dir="ltr">{view.first.phone}</p>
          <p className="ld-prize">{formatNumber(view.first.points)} امتیاز</p>
          <p className="ld-lead">{view.firstPrize}</p>
          <button type="button" className="ld-btn" autoFocus onClick={() => setStage('pool')}>برویم سراغ قرعه‌کشی</button>
        </main>
      )}

      {stage === 'pool' && (
        <main className="ld-pool">
          <h1 className="ld-title">{formatNumber(view.entrants.length)} نفر، {formatNumber(view.totalTickets)} شانس</h1>
          <div className="ld-lists" tabIndex={0} role="region" aria-label="شرکت‌کننده‌ها">
            <ol className="ld-buyers">
              {buyers.map((row) => (
                <li key={row.from}>
                  <strong>{row.name}</strong>
                  <span dir="ltr">{row.phone}</span>
                  <b>{formatNumber(row.points)} شانس</b>
                  <small>از {formatNumber(row.from)} تا {formatNumber(row.to)}</small>
                </li>
              ))}
            </ol>
            {signups.length > 0 && (
              <>
                <h2>{formatNumber(signups.length)} ثبت‌نام در طول جشنواره، هر کدام یک شانس</h2>
                <ul className="ld-signups">
                  {signups.map((row) => <li key={row.from}>{row.name} <span dir="ltr">{row.phone}</span></li>)}
                </ul>
              </>
            )}
          </div>
          {error && <p className="ld-error" role="alert">{error}</p>}
          <button type="button" className="ld-btn" autoFocus disabled={drawing} aria-busy={drawing || undefined} onClick={() => void spin()}>
            {drawing ? 'در حال قرعه‌کشی…' : 'بچرخان'}
          </button>
        </main>
      )}

      {stage === 'spinning' && (
        <main className="ld-stage ld-stage--reel">
          <h1 className="ld-title">برندهٔ یلدا کیست؟</h1>
          <Reel cards={cards} onDone={() => setStage('result')} />
        </main>
      )}

      {stage === 'result' && outcome && (
        <main className="ld-stage" aria-live="assertive">
          <FallingSeeds />
          <p className="ld-lead">برندهٔ قرعه‌کشی یلدا</p>
          <h1 className="ld-name">{outcome.name}</h1>
          <p className="ld-phone" dir="ltr">{outcome.phone}</p>
          <p className="ld-prize">
            {outcome.creditAmount === null ? 'مبلغ جایزه در اجرای اصلی نشان داده می‌شود' : `${formatNumber(outcome.creditAmount)} تومان شارژ کیف پول`}
          </p>
          {outcome.ticket !== null && outcome.totalTickets !== null && (
            <p className="ld-lead">شانس شمارهٔ {formatNumber(outcome.ticket)} از {formatNumber(outcome.totalTickets)}</p>
          )}
          {mode !== 'real' && (
            <button type="button" className="ld-btn ld-btn--quiet" onClick={() => setStage('intro')}>برگشت به شروع</button>
          )}
        </main>
      )}

      {(stage === 'intro' || stage === 'result') && (
        <nav className="ld-tools" aria-label="ابزار صفحه">
          <button type="button" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())}>تمام‌صفحه</button>
          <Link to="/admin/points-campaign">بازگشت به پنل</Link>
        </nav>
      )}
    </div>
  );
}
