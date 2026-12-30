import { useState } from 'react';
import { Play } from 'lucide-react';
import { formatNumber } from '@tamas/shared';

const videos = import.meta.glob<string>('../assets/tutorials/*.mp4', { eager: true, query: '?url', import: 'default' });
const covers = import.meta.glob<string>('../assets/tutorials/*.{webp,jpg,png}', { eager: true, query: '?url', import: 'default' });
const byName = (files: Record<string, string>, name: string) => Object.entries(files).find(([path]) => path.replace(/^.*\/|\.\w+$/g, '') === name)?.[1];

const TUTORIALS = [
  { name: 'intro', title: 'تماس پی چطور کار می‌کند؟', text: 'از ورود تا پرداخت، در یک نگاه' },
  { name: 'credit-file', title: 'درخواست اعتبار و بارگذاری مدارک', text: 'تکمیل پرونده و پیگیری نتیجه' },
  { name: 'order', title: 'خرید از تماس مارکت با اعتبار', text: 'انتخاب کالا، روش پرداخت و ثبت چک' },
].map((item) => ({ ...item, src: byName(videos, item.name), cover: byName(covers, item.name) }));

/** One screen and its playlist. Videos load only when played. */
export function TutorialPlayer() {
  const [index, setIndex] = useState(0);
  const current = TUTORIALS[index]!;
  return (
    <div className="pl-player">
      <div className="pl-screen">
        {current.src
          ? <video key={current.name} src={current.src} poster={current.cover} controls playsInline preload="none" aria-label={current.title} />
          : (
            <div className="pl-screen__soon">
              <img src="/brand/T-mark-white.svg" alt="" />
              <strong>{current.title}</strong>
              <span>ویدیو به‌زودی همین‌جا قرار می‌گیرد</span>
            </div>
          )}
      </div>
      <ol className="pl-playlist">
        {TUTORIALS.map((item, i) => (
          <li key={item.name}>
            <button type="button" aria-pressed={i === index} onClick={() => setIndex(i)}>
              <span className="pl-playlist__mark">{item.src ? <Play size={18} fill="currentColor" aria-hidden="true" /> : formatNumber(i + 1)}</span>
              <span><b>{item.title}</b><small>{item.text}</small></span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
