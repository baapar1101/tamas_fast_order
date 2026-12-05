import type { ReactNode } from 'react';
import { Icon, type IconName } from '@web/components/Icon';

interface Props {
  kind: 'loading' | 'empty' | 'error' | 'info';
  title: string;
  text?: ReactNode;
  icon?: IconName;
  children?: ReactNode;
}

const ICONS: Record<Props['kind'], IconName> = { loading: 'clock', empty: 'box', error: 'warn', info: 'shield' };

/** One look for every loading, empty, error and notice state in Tamas Pay. */
export function PayState({ kind, title, text, icon, children }: Props) {
  return (
    <section
      className={`pay-state pay-state--${kind}`}
      role={kind === 'error' ? 'alert' : 'status'}
      aria-live={kind === 'loading' ? 'polite' : undefined}
      aria-busy={kind === 'loading' || undefined}
    >
      <span className="pay-state__icon" aria-hidden="true">
        {kind === 'loading' ? <span className="pay-spinner" /> : <Icon name={icon ?? ICONS[kind]} />}
      </span>
      <h2>{title}</h2>
      {text && <p>{text}</p>}
      {children && <div className="pay-state__actions">{children}</div>}
    </section>
  );
}
