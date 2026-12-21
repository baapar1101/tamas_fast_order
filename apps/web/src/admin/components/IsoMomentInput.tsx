import { useEffect, useRef, useState } from 'react';
import { isoToTehranJalali, tehranJalaliToIso } from '@tamas/shared';
import { MomentInput } from './FestivalSettings';

const sameMoment = (a: string | null, b: string | null) =>
  (a ? new Date(a).getTime() : null) === (b ? new Date(b).getTime() : null);

/**
 * A Jalali date and a time (Tehran) for a setting stored as an ISO moment.
 * The typed text is kept as a draft, so a half-typed date is never rewritten;
 * the moment is reported once the date is complete, and null when cleared.
 */
export function IsoMomentInput({ id, label, iso, defaultTime, onChange }: {
  id: string;
  label: string;
  iso: string | null;
  defaultTime: string;
  onChange: (iso: string | null) => void;
}) {
  const toDraft = (value: string | null) => isoToTehranJalali(value) ?? { date: '', time: defaultTime };
  const [draft, setDraft] = useState(() => toDraft(iso));
  const reported = useRef(iso);
  // Follow the stored value only when it changes from outside (loading, reset).
  useEffect(() => {
    if (sameMoment(iso, reported.current)) return;
    reported.current = iso;
    setDraft(toDraft(iso));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [iso]);
  return (
    <MomentInput
      id={id}
      label={label}
      value={draft}
      onChange={(next) => {
        setDraft(next);
        const value = next.date.trim() ? tehranJalaliToIso(next.date, next.time) : null;
        if (next.date.trim() && !value) return;
        reported.current = value;
        onChange(value);
      }}
    />
  );
}
