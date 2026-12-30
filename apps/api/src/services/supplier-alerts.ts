import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { suppliers } from '../db/schema.js';
import { sendTelegramNotification } from './telegram.js';

/** Why a supplier's lists are not reaching the shop. */
export type SupplierProblem = 'credit' | 'config' | 'read' | 'stale' | 'channel';
export type ReadFailure = Extract<SupplierProblem, 'credit' | 'config' | 'read'>;

export const PROBLEM_TEXT: Record<SupplierProblem, string> = {
  credit: 'اعتبار هوش مصنوعی تمام شده و لیست تازه خوانده نمی‌شود. حساب سرویس هوش مصنوعی را شارژ کنید؛ لیست خودکار دوباره خوانده می‌شود.',
  config: 'هوش مصنوعی کلید یا مدل معتبری ندارد و لیست تازه خوانده نمی‌شود. تنظیمات ← هوش مصنوعی را بررسی کنید.',
  read: 'هوش مصنوعی لیست تازه را نخواند. در صفحهٔ تامین‌کنندگان دوباره بخوانید یا عکس لیست را دستی بارگذاری کنید.',
  stale: 'مدتی است لیست تازه‌ای خوانده نشده؛ لیست قبلی دیگر قیمت و موجودی نمی‌دهد.',
  channel: 'کانال تلگرام تامین‌کننده خوانده نمی‌شود. اتصال حساب تلگرام و نام کانال را بررسی کنید.',
};

/** Money first: the provider's own words, because every gateway numbers its errors differently. */
export function readFailureOf(message: string): ReadFailure {
  if (/خطای 402|insufficient|credit|balance|quota|billing|اعتبار|موجودی کیف/i.test(message)) return 'credit';
  if (/خطای 40[134]|تنظیم نشده/.test(message)) return 'config';
  return 'read';
}

const REPEAT_ALERT_MS = 12 * 3_600_000;

type Alerted = { id: number; name: string; alertKind: string | null; alertedAt: Date | null };

export function alertDue(supplier: Pick<Alerted, 'alertKind' | 'alertedAt'>, problem: SupplierProblem, now = new Date()): boolean {
  return supplier.alertKind !== problem || !supplier.alertedAt || now.getTime() - supplier.alertedAt.getTime() >= REPEAT_ALERT_MS;
}

/** Tells the team's Telegram groups about a new problem, twice a day while it lasts, and once when it is over. */
export async function reportSupplierHealth(supplier: Alerted, problem: SupplierProblem | null): Promise<void> {
  const now = new Date();
  if (problem ? !alertDue(supplier, problem, now) : supplier.alertKind === null) return;
  await db.update(suppliers).set({ alertKind: problem, alertedAt: problem ? now : null }).where(eq(suppliers.id, supplier.id));
  await sendTelegramNotification('supplier.list_problem', {
    title: problem ? '⚠️ لیست قیمت تامین‌کننده خوانده نمی‌شود' : '✅ لیست قیمت تامین‌کننده دوباره خوانده شد',
    fields: [{ label: 'تامین‌کننده', value: supplier.name }],
    text: problem ? PROBLEM_TEXT[problem] : 'قیمت و موجودی از لیست تازه گرفته می‌شود.',
  }).catch((error) => console.warn('[Suppliers] alert not sent:', (error as Error).message));
}
