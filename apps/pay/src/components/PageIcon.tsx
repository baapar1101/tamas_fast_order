import {
  CalendarCheck, CalendarRange, ClipboardCheck, FileText, FolderUp, LogIn, ScrollText, ShieldCheck, ShoppingBag, Smartphone, Wallet, type LucideIcon,
} from 'lucide-react';

const TEMPORARY = {
  'plan-phone': Smartphone,
  'plan-cheque': ScrollText,
  'plan-weekly': CalendarRange,
  'step-login': LogIn,
  'step-file': FolderUp,
  'step-review': ClipboardCheck,
  'step-buy': ShoppingBag,
  'tool-wallet': Wallet,
  'tool-dues': CalendarCheck,
  'tool-cheques': FileText,
  'tool-documents': ShieldCheck,
} satisfies Record<string, LucideIcon>;

export type PageIconName = keyof typeof TEMPORARY;

const files = import.meta.glob<string>('../assets/icons/*.{svg,png,webp}', { eager: true, query: '?url', import: 'default' });
const designed = new Map(Object.entries(files).map(([path, url]) => [path.replace(/^.*\/|\.\w+$/g, ''), url]));

/** The designed icon for a slot once its file is in assets/icons (see the README there), a plain one until then. */
export function PageIcon({ name }: { name: PageIconName }) {
  const url = designed.get(name);
  const Temporary = TEMPORARY[name];
  return url
    ? <img className="pl-icon" src={url} alt="" />
    : <Temporary className="pl-icon" strokeWidth={1.75} aria-hidden="true" />;
}
