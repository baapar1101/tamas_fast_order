import type { PaymentMethodConfig } from './types.js';

/**
 * The checkout's payment methods, configured in the panel and stored as JSON
 * in the public `payment_methods` setting. One reader for the storefront
 * checkout, the panel's settings and the customer bot, so they never disagree.
 */
export const DEFAULT_PAYMENT_METHODS: PaymentMethodConfig[] = [
  {
    id: 'wallet',
    label: 'کیف پول تماس مارکت',
    desc: 'پرداخت فوری از موجودی کیف پول؛ بازگشت وجه لغو سفارش نیز خودکار است',
    enabled: true,
    type: 'wallet',
    sortOrder: 0,
  },
  {
    id: 'aqayepardakht',
    label: 'پرداخت آنلاین (درگاه بانکی)',
    desc: 'تسویه از طریق درگاه امن بانکی و تایید آنی سفارش',
    enabled: true,
    type: 'online',
    sortOrder: 1,
  },
  {
    id: 'online',
    label: 'کارت به کارت / واریز به حساب',
    desc: 'تسویه به صورت دستی و ثبت فیش در واتساپ',
    enabled: true,
    type: 'manual',
    instructions: 'مبلغ سفارش را به شماره کارت زیر واریز کنید:\n💳 بانک ملت — به نام حمید قاسم زاده\n💳 شماره کارت: 6104-3311-4877-4871\n💳 شماره شبا: IR980120010000007697585463',
    sortOrder: 2,
  },
  {
    id: 'credit_weekly',
    label: 'اعتباری هفتگی',
    desc: 'تسویه پنجشنبه‌ها (نیاز به تأیید واحد مالی)',
    enabled: true,
    type: 'credit',
    sortOrder: 3,
  },
  {
    id: 'check_2_month',
    label: 'چکی دو ماهه',
    desc: 'با ارائه چک صیادی و ثبت قرارداد',
    enabled: true,
    type: 'cheque',
    sortOrder: 4,
  },
  {
    id: 'check_4_month',
    label: 'چکی چهار ماهه',
    desc: 'مخصوص سفارشات عمده (با تأیید مالی)',
    enabled: true,
    type: 'cheque',
    sortOrder: 5,
  },
];

/** Reads the `payment_methods` setting; the wallet is always offered, and broken JSON falls back to the defaults. */
export function parsePaymentMethods(jsonStr: string | null | undefined): PaymentMethodConfig[] {
  if (!jsonStr) return DEFAULT_PAYMENT_METHODS;
  try {
    const parsed: unknown = JSON.parse(jsonStr);
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_PAYMENT_METHODS;
    const methods = parsed.map((m: Record<string, unknown>, idx): PaymentMethodConfig => ({
      id: String(m.id || `pm_${idx}`),
      label: String(m.label || 'روش پرداخت'),
      desc: String(m.desc || ''),
      enabled: m.enabled !== false,
      type: (m.type as PaymentMethodConfig['type']) || 'custom',
      instructions: m.instructions ? String(m.instructions) : undefined,
      minAmount: m.minAmount ? Number(m.minAmount) : undefined,
      maxAmount: m.maxAmount ? Number(m.maxAmount) : undefined,
      sortOrder: (m.sortOrder as number | undefined) ?? idx + 1,
    }));
    return methods.some((method) => method.id === 'wallet') ? methods : [DEFAULT_PAYMENT_METHODS[0]!, ...methods];
  } catch {
    return DEFAULT_PAYMENT_METHODS;
  }
}
