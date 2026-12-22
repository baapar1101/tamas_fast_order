/**
 * Scroll-driven building blocks for the home page, on Motion (framer-motion,
 * already in the app). Every effect reads native scroll: nothing hijacks the
 * wheel or touch, so the browser's own smooth scrolling, keyboard paging and
 * anchors keep working.
 *
 * Three levels, chosen once per breakpoint:
 * - full: wide screens; sections pin while their content animates.
 * - lite: phones; no pinning, only cheap transforms tied to scroll.
 * - off: prefers-reduced-motion; everything static and fully visible.
 */
import {
  Fragment,
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  animate,
  motion,
  useAnimationFrame,
  useInView,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
  useVelocity,
  type MotionValue,
} from 'framer-motion';
import { formatNumber } from '@tamas/shared';
import { cn } from '../../components/ui/cn';

export type MotionMode = 'full' | 'lite' | 'off';
type ScrollOffset = NonNullable<NonNullable<Parameters<typeof useScroll>[0]>['offset']>;

interface ScrollRoot {
  mode: MotionMode;
  /** Set when <body> is the page's scroller (the app's layout does that up to 1024px wide). */
  container?: RefObject<HTMLElement | null>;
}

const ScrollRootContext = createContext<ScrollRoot>({ mode: 'off' });

function measureRoot() {
  if (typeof window === 'undefined') return { wide: true, body: false };
  const overflow = getComputedStyle(document.body).overflowY;
  return {
    wide: window.matchMedia('(min-width: 768px)').matches,
    body: overflow === 'auto' || overflow === 'scroll',
  };
}

/**
 * Picks the motion level and the element that scrolls. Crossing a breakpoint
 * remounts the children, since pinned and unpinned sections differ in layout.
 */
export function CinematicProvider({ children }: { children: ReactNode }) {
  const reduce = useReducedMotion();
  const [root, setRoot] = useState(measureRoot);
  const body = useRef<HTMLElement | null>(typeof document === 'undefined' ? null : document.body);

  useEffect(() => {
    const update = () => setRoot((previous) => {
      const next = measureRoot();
      return next.wide === previous.wide && next.body === previous.body ? previous : next;
    });
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const mode: MotionMode = reduce ? 'off' : root.wide ? 'full' : 'lite';
  const value = useMemo<ScrollRoot>(() => ({ mode, container: root.body ? body : undefined }), [mode, root.body]);
  return (
    <ScrollRootContext.Provider value={value}>
      <Fragment key={`${mode}:${root.body}`}>{children}</Fragment>
    </ScrollRootContext.Provider>
  );
}

export function useMotionMode(): MotionMode {
  return useContext(ScrollRootContext).mode;
}

/**
 * 0 → 1 as the target moves through the given offsets of the page's scroller.
 * Passed through a plain derived value on purpose: Motion otherwise hands some
 * styles to a native ViewTimeline, which here misreads multi-step offsets
 * (opacity and blur stopped short of their end values).
 */
export function useSectionProgress(target: RefObject<HTMLElement | null>, offset: ScrollOffset = ['start start', 'end end']): MotionValue<number> {
  const { container } = useContext(ScrollRootContext);
  const { scrollYProgress } = useScroll({ target, container, offset });
  return useTransform(scrollYProgress, (value) => value);
}

function usePageScroll() {
  const { container } = useContext(ScrollRootContext);
  return useScroll({ container });
}

/** Thin bar under the header that fills as the page is read. */
export function ScrollProgressBar() {
  const mode = useMotionMode();
  const { scrollYProgress } = usePageScroll();
  const scaleX = useSpring(scrollYProgress, { stiffness: 160, damping: 30, mass: 0.3 });
  if (mode === 'off') return null;
  return (
    <motion.div
      aria-hidden="true"
      className="pointer-events-none fixed inset-x-0 top-0 z-[70] h-0.5 origin-right bg-gradient-to-l from-cyan-300 via-cyan-400 to-primary-500"
      style={{ scaleX }}
    />
  );
}

/** Counts up to the value the first time it is seen. The final value holds the width, so nothing shifts. */
export function CountUp({ value, className, duration = 1.6 }: { value: number; className?: string; duration?: number }) {
  const mode = useMotionMode();
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, amount: 0.6 });
  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    if (mode === 'off' || !inView) {
      element.textContent = formatNumber(mode === 'off' ? value : 0);
      return undefined;
    }
    const controls = animate(0, value, {
      duration,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (latest) => { element.textContent = formatNumber(Math.round(latest)); },
    });
    return () => controls.stop();
  }, [inView, mode, value, duration]);
  return (
    <span className={cn('inline-grid tabular-nums', className)}>
      <span className="invisible col-start-1 row-start-1" aria-hidden="true">{formatNumber(value)}</span>
      <span ref={ref} className="col-start-1 row-start-1" aria-hidden="true">{formatNumber(mode === 'off' ? value : 0)}</span>
      <span className="sr-only">{formatNumber(value)}</span>
    </span>
  );
}

function ScrollWord({ word, progress, range }: { word: string; progress: MotionValue<number>; range: [number, number] }) {
  const opacity = useTransform(progress, range, [0.14, 1]);
  const y = useTransform(progress, range, [6, 0]);
  return <motion.span className="inline-block" style={{ opacity, y }}>{word}</motion.span>;
}

/** A paragraph whose words light up one after another as the progress advances. */
export function ScrollWords({ text, progress, className, from = 0, to = 1 }: { text: string; progress: MotionValue<number>; className?: string; from?: number; to?: number }) {
  const words = text.split(/\s+/).filter(Boolean);
  const span = (to - from) / Math.max(1, words.length);
  return (
    <p className={className}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {words.map((word, index) => (
          <Fragment key={`${word}-${index}`}>
            <ScrollWord word={word} progress={progress} range={progressRange(from + index * span, from + (index + 1) * span)} />
            {index < words.length - 1 && ' '}
          </Fragment>
        ))}
      </span>
    </p>
  );
}

/** A [start, end] progress window kept inside 0…1 and in order, as native scroll timelines require. */
export function progressRange(start: number, end: number): [number, number] {
  const from = Math.min(1, Math.max(0, start));
  return [from, Math.min(1, Math.max(from + 0.001, end))];
}

const wrap = (min: number, max: number, value: number) => {
  const range = max - min;
  return ((((value - min) % range) + range) % range) + min;
};

/**
 * Endless strip that drifts on its own and speeds up with the scroll, in the
 * scroll's direction. Static and scrollable by hand when motion is off.
 */
export function VelocityStrip({ children, speed = 2, direction = 1, className }: { children: ReactNode; speed?: number; direction?: 1 | -1; className?: string }) {
  const mode = useMotionMode();
  const { scrollY } = usePageScroll();
  const velocity = useSpring(useVelocity(scrollY), { damping: 50, stiffness: 400 });
  const factor = useTransform(velocity, [0, 1000], [0, 5], { clamp: false });
  const base = useMotionValue(0);
  const x = useTransform(base, (value) => `${wrap(-50, 0, value)}%`);
  const sign = useRef(direction);
  const frame = useRef<HTMLDivElement>(null);
  const visible = useInView(frame);

  useAnimationFrame((_, delta) => {
    if (mode === 'off' || !visible) return;
    const boost = factor.get();
    // Scrolling back up turns the strip around; scrolling down turns it forward again.
    if (boost < 0) sign.current = -direction as 1 | -1;
    else if (boost > 0) sign.current = direction;
    const move = sign.current * speed * (Math.min(delta, 64) / 1000);
    base.set(base.get() + move + move * Math.abs(boost));
  });

  if (mode === 'off') {
    return <div className={cn('lp-hide-scrollbar flex gap-3 overflow-x-auto', className)}>{children}</div>;
  }
  return (
    <div ref={frame} className={cn('lp-strip overflow-hidden', className)} dir="ltr">
      <motion.div className="flex w-max" style={{ x }}>
        <div className="flex shrink-0 gap-3 pe-3" dir="rtl">{children}</div>
        <div className="flex shrink-0 gap-3 pe-3" dir="rtl" aria-hidden="true" inert>{children}</div>
      </motion.div>
    </div>
  );
}

/**
 * Wide screens: the section pins and its row of cards slides sideways as the
 * page scrolls down. Elsewhere: an ordinary row you swipe.
 */
export function HorizontalScrollSection({
  id,
  header,
  children,
  className,
}: {
  id?: string;
  header: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const mode = useMotionMode();
  const outer = useRef<HTMLElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const [distance, setDistance] = useState(0);
  const distanceValue = useMotionValue(0);
  const progress = useSectionProgress(outer);
  const smooth = useSpring(progress, { stiffness: 140, damping: 32, mass: 0.35 });
  const x = useTransform(() => smooth.get() * distanceValue.get());
  const bar = useTransform(smooth, [0, 1], [0, 1]);

  useLayoutEffect(() => {
    if (mode !== 'full') return undefined;
    const measure = () => {
      if (!row.current || !viewport.current) return;
      const next = Math.max(0, Math.ceil(row.current.offsetWidth - viewport.current.clientWidth));
      distanceValue.set(next);
      setDistance(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (row.current) observer.observe(row.current);
    if (viewport.current) observer.observe(viewport.current);
    return () => observer.disconnect();
  }, [mode, distanceValue]);

  if (mode !== 'full') {
    return (
      <section id={id} ref={outer} className={cn('scroll-mt-24 py-12', className)}>
        <div className="mx-auto max-w-7xl px-4">{header}</div>
        <div className="lp-hide-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 [scroll-padding-inline:1rem]">{children}</div>
      </section>
    );
  }

  const pinned = distance > 48;
  return (
    <section id={id} ref={outer} className={cn('relative scroll-mt-24', className)} style={{ height: pinned ? `calc(100svh + ${distance}px)` : undefined }}>
      <div className={cn('flex flex-col justify-center overflow-hidden', pinned ? 'sticky top-0 h-[100svh] pt-20' : 'py-14')}>
        <div className="mx-auto w-full max-w-7xl px-4">
          {header}
          {pinned && (
            <div className="-mt-4 mb-6 h-1 overflow-hidden rounded-full bg-background-soft-100" aria-hidden="true">
              <motion.div className="h-full origin-right rounded-full bg-gradient-to-l from-primary-500 to-cyan-400" style={{ scaleX: bar }} />
            </div>
          )}
        </div>
        <div ref={viewport} className="w-full">
          <motion.div ref={row} className="flex w-max gap-5 px-[max(1rem,calc((100vw-80rem)/2+1rem))]" style={pinned ? { x } : undefined}>
            {children}
          </motion.div>
        </div>
      </div>
    </section>
  );
}

function StackCard({ index, total, progress, children, className }: { index: number; total: number; progress: MotionValue<number>; children: ReactNode; className?: string }) {
  const range = progressRange(index / total, 1);
  const scale = useTransform(progress, range, [1, 1 - (total - index - 1) * 0.045]);
  const dim = useTransform(progress, range, [0, Math.min(0.45, (total - index - 1) * 0.12)]);
  const style = { top: `calc(6rem + ${index} * 1.5rem)` } as CSSProperties;
  return (
    <div className="sticky flex h-[72svh] max-h-[34rem] items-start justify-center" style={style}>
      <motion.div className={cn('relative h-full w-full origin-top overflow-hidden', className)} style={{ scale }}>
        {children}
        <motion.div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-black" style={{ opacity: dim }} />
      </motion.div>
    </div>
  );
}

/** Cards that pin on top of each other; the ones underneath shrink back as the next arrives. */
export function StackedCards({ items, className }: { items: Array<{ key: string; className?: string; content: ReactNode }>; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const progress = useSectionProgress(ref, ['start start', 'end end']);
  return (
    <div ref={ref} className={cn('relative flex flex-col gap-[12svh] pb-[8svh]', className)}>
      {items.map((item, index) => (
        <StackCard key={item.key} index={index} total={items.length} progress={progress} className={item.className}>
          {item.content}
        </StackCard>
      ))}
    </div>
  );
}

/** Tilts a block back in perspective and lays it flat as it scrolls into view. */
export function TiltIn({ children, className }: { children: ReactNode; className?: string }) {
  const mode = useMotionMode();
  const ref = useRef<HTMLDivElement>(null);
  const progress = useSectionProgress(ref, ['start end', 'start 0.3']);
  const rotateX = useTransform(progress, [0, 1], [18, 0]);
  const scale = useTransform(progress, [0, 1], [0.9, 1]);
  const opacity = useTransform(progress, [0, 0.5], [0.35, 1]);
  if (mode !== 'full') return <div ref={ref} className={className}>{children}</div>;
  return (
    <div ref={ref} className={cn('[perspective:1600px]', className)}>
      <motion.div className="origin-top" style={{ rotateX, scale, opacity }}>{children}</motion.div>
    </div>
  );
}

/** An image that drifts and settles inside its frame as it crosses the screen. */
export function ParallaxMedia({ children, className }: { children: ReactNode; className?: string }) {
  const mode = useMotionMode();
  const ref = useRef<HTMLDivElement>(null);
  const progress = useSectionProgress(ref, ['start end', 'end start']);
  const scale = useTransform(progress, [0, 0.5, 1], [1.14, 1, 1.06]);
  const y = useTransform(progress, [0, 1], ['-4%', '4%']);
  if (mode === 'off') return <div ref={ref} className={className}>{children}</div>;
  return (
    <div ref={ref} className={cn('overflow-hidden', className)}>
      <motion.div style={{ scale, y }}>{children}</motion.div>
    </div>
  );
}
