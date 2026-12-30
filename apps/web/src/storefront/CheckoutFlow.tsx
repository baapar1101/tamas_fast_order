import { StorefrontArtwork } from './StorefrontArtwork';
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { LoyaltyTierId, OrderDTO, PaymentAudience, PaymentPlanQuote, PaymentTermsQuoteResult } from "@tamas/shared";
import { WAREHOUSE_LABELS, describeExtension, formatMoney, formatNumber, loyaltyFreeShipping, parsePaymentMethods, repricePaymentPlan, weeklyCreditAllowed } from "@tamas/shared";
import { Price } from "../components/Price";
import { Modal } from "../components/Modal";
import { useToast } from "../components/Toast";
import { ApiRequestError, api } from "../lib/api";
import { useAuth } from "../store/auth";
import { cartTotal, useCart, type CartLine } from "../store/cart";
import { Icon, type IconName } from "../components/Icon";
import { useBootstrap } from "./hooks";
import { ChequePlanBreakdown } from './ChequePlanActions';
import { LevelIcon } from "./club/ClubIcon";
import { readAttribution } from "../lib/attribution";
import { scrollIntoViewSoft } from "../lib/scroll";
import { faText } from "../lib/text";
import "./shopping-flow.css";

interface Props {
  onCancel: () => void;
  onFinished: () => void;
  /** Opens the profile step when the server says the account is incomplete. */
  onNeedsProfile: () => void;
  /** Where a customer completes their credit file (Tamas Pay has its own page). */
  creditFileHref?: string;
}

interface PayOption {
  value: string;
  title: string;
  desc: string;
  icon: IconName;
  amount: number;
  /** The cheapest of several plans: shown as «از …». */
  from: boolean;
  disabled: boolean;
  note?: string;
}

const METHOD_ICONS: Record<string, IconName> = {
  wallet: 'wallet',
  aqayepardakht: 'card',
  online: 'bank',
  credit_weekly: 'calendar',
  check_2_month: 'doc',
  check_4_month: 'doc',
};

interface OrderResponse {
  order: OrderDTO;
  message: string;
}

type QuoteResponse = PaymentTermsQuoteResult & {
  /** The customer-club benefits these prices and plans already include. */
  club?: { tier: LoyaltyTierId; label: string; freeShipping: 'none' | 'all' | 'over'; freeShippingMinimum: number; cashSaving: number; creditSaving: number };
  yaldaCreditEligible?: boolean;
  /** Credit plans need an approved credit file with enough credit left; the server refuses the rest. */
  creditAccess?: { required: boolean; approved: boolean; status: string | null; limit: number; remaining: number; allowCheque?: boolean; allowWeekly?: boolean; message: string | null; blockedPlanIds: string[] };
  /** Why this customer cannot use the phone cheque plan now. */
  chequeRefusal?: string | null;
  /** Mixed carts: which products belong to the mobile and the accessory invoice. */
  partitions?: Array<{ audience: PaymentAudience | 'mixed' | null; productIds: string[] }>;
  /**
   * The invoice is cash only because of some of its items. Choosing one of
   * these credit plans places the other items on credit and the cash-only
   * items as a separate cash invoice, in one step. Indexes are into the quoted items.
   */
  creditSplit?: { cashItems: number[]; creditItems: number[]; cashBaseAmount: number; creditBaseAmount: number; plans: PaymentPlanQuote[] };
};

interface Invoice {
  title: string;
  lines: CartLine[];
}

/**
 * Phones and accessories have different settlement terms, so a cart with both
 * is settled as two invoices, one after the other. The server decides which
 * product belongs where.
 */
function splitInvoices(lines: CartLine[], quote: QuoteResponse | undefined): Invoice[] | null {
  if (quote?.audience !== 'mixed' || !quote.partitions) return null;
  const invoices = quote.partitions.map((partition) => {
    const ids = new Set(partition.productIds);
    return {
      title: partition.audience === 'mobile' ? 'گوشی موبایل' : 'لوازم جانبی',
      lines: lines.filter((line) => ids.has(line.productId)),
    };
  }).filter((invoice) => invoice.lines.length > 0);
  return invoices.length > 1 ? invoices : null;
}

/** Weekly-due plans are cheques too, but customers choose them as their own payment type. */
type PlanFamily = 'cash' | 'cheque' | 'weekly' | 'daily' | 'digital';
function planFamily(plan: PaymentPlanQuote): PlanFamily {
  if (plan.chequePlan) return 'digital';
  return plan.kind === 'cheque' && plan.termWeeks ? 'weekly' : plan.kind;
}

/** What an order's online payment covers: on the phone cheque plan only the cash part and the fee. */
const dueOnline = (order: OrderDTO) => order.paymentPlan?.chequePlan ? order.paymentPlan.upfrontAmount ?? 0 : order.total;

const chequeInterval = (plan: PaymentPlanQuote) => plan.installmentIntervalMonths === 2 ? 2 : plan.installmentIntervalMonths === 1 ? 1 : 0;
const CHEQUE_INTERVAL_LABELS: Record<number, string> = { 1: 'ماه‌به‌ماه', 2: 'دوماه‌به‌دوماه', 0: 'سایر طرح‌ها' };

/** Payment method definitions */
const PAYMENT_METHODS = [
  {
    id: "aqayepardakht",
    label: "پرداخت آنلاین (درگاه بانکی)",
    desc: "تسویه از طریق درگاه امن بانکی و تایید آنی سفارش",
  },
  {
    id: "online",
    label: "کارت به کارت / واریز به حساب",
    desc: "تسویه به صورت دستی و ثبت فیش در واتساپ",
  },
  {
    id: "credit_weekly",
    label: "اعتباری هفتگی",
    desc: "تسویه پنجشنبه‌ها (نیاز به تأیید واحد مالی)",
  },
  {
    id: "check_2_month",
    label: "چکی دو ماهه",
    desc: "با ارائه چک صیادی و ثبت قرارداد",
  },
  {
    id: "check_4_month",
    label: "چکی چهار ماهه",
    desc: "مخصوص سفارشات عمده (با تأیید مالی)",
  },
] as const;

/** Secondary form instructions by payment method */
const SECONDARY_INFO: Record<
  string,
  {
    title: string;
    instructions: string[];
    fields: Array<{
      key: string;
      label: string;
      placeholder: string;
      type?: string;
    }>;
  }
> = {
  online: {
    title: "اطلاعات واریز — کارت به کارت",
    instructions: [
      "مبلغ سفارش را به شماره حساب زیر واریز کنید:",
      "💳 بانک ملت — به نام حمید قاسم زاده",
      "💳 شماره کارت: 6104-3311-4877-4871",
      "💳 شماره شبا: IR980120010000007697585463",
      "💳 شماره حساب: 7697 5854 63",
      "پس از واریز، می‌توانید رسید واریز را آپلود کرده یا اطلاعات فیش را وارد کنید.",
    ],
    fields: [
      {
        key: "receiptImageUrl",
        label: "آپلود رسید (تصویر)",
        placeholder: "انتخاب فایل",
        type: "file",
      },
      {
        key: "receiptNote",
        label: "متن دلخواه یا شماره پیگیری",
        placeholder: "متن دلخواه، ساعت واریز یا کد رهگیری",
      },
    ],
  },
  credit_weekly: {
    title: "تأیید خرید اعتباری هفتگی",
    instructions: [
      "سفارش شما با روش اعتباری هفتگی ثبت شد.",
      "تسویه حساب هر پنجشنبه انجام می‌شود.",
      "لطفاً اطلاعات تکمیلی زیر را وارد کنید:",
    ],
    fields: [
      {
        key: "businessName",
        label: "نام فروشگاه / کسب‌وکار",
        placeholder: "نام تجاری",
      },
      {
        key: "creditNote",
        label: "توضیحات (اختیاری)",
        placeholder: "توضیح اضافی",
      },
    ],
  },
  check_2_month: {
    title: "ثبت اطلاعات چک — دو ماهه",
    instructions: [
      "سفارش شما با روش چکی دو ماهه ثبت شد.",
      "لطفاً اطلاعات چک صیادی را وارد کنید:",
    ],
    fields: [
      {
        key: "checkNumber",
        label: "شماره چک صیادی",
        placeholder: "شماره ۱۶ رقمی چک",
      },
      {
        key: "checkBankName",
        label: "نام بانک",
        placeholder: "مثال: بانک ملت",
      },
      { key: "receiptImageUrl", label: "تصویر چک (اختیاری)", placeholder: "انتخاب فایل", type: "file" },
      { key: "checkNote", label: "توضیحات (اختیاری)", placeholder: "" },
    ],
  },
  check_4_month: {
    title: "ثبت اطلاعات چک — چهار ماهه",
    instructions: [
      "سفارش شما با روش چکی چهار ماهه ثبت شد.",
      "لطفاً اطلاعات چک صیادی را وارد کنید:",
    ],
    fields: [
      {
        key: "checkNumber",
        label: "شماره چک صیادی",
        placeholder: "شماره ۱۶ رقمی چک",
      },
      {
        key: "checkBankName",
        label: "نام بانک",
        placeholder: "مثال: بانک ملت",
      },
      { key: "receiptImageUrl", label: "تصویر چک (اختیاری)", placeholder: "انتخاب فایل", type: "file" },
      { key: "checkNote", label: "توضیحات (اختیاری)", placeholder: "" },
    ],
  },
};

export function CheckoutFlow({ onCancel, onFinished, onNeedsProfile, creditFileHref = '/account/credit' }: Props) {
  const toast = useToast();
  const user = useAuth((s) => s.user);
  const cartLines = useCart((s) => s.lines);
  const clear = useCart((s) => s.clear);
  const removeLine = useCart((s) => s.remove);

  // Prefill the account address as an editable value instead of a grey
  // placeholder that looked filled in but was not.
  const [address, setAddress] = useState(() => user?.address ?? "");
  // The note typed in the cart is the same note: keep one source of truth.
  const note = useCart((s) => s.note);
  const setNote = useCart((s) => s.setNote);
  const [paymentMethod, setPaymentMethod] = useState("");
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [discountCode, setDiscountCode] = useState('');
  const [discountQuote, setDiscountQuote] = useState<{ amount: number; freeShipping: boolean } | null>(null);
  const [discountBusy, setDiscountBusy] = useState(false);
  const [termsInvalid, setTermsInvalid] = useState(false);
  const [linesExpanded, setLinesExpanded] = useState(false);
  const errorRef = useRef<HTMLDivElement>(null);
  const consentRef = useRef<HTMLLabelElement>(null);
  const addressRef = useRef<HTMLTextAreaElement>(null);

  // An order whose gateway transaction could not be created. The order exists
  // and the cart is already empty, so the shopper must be told so and offered
  // a retry instead of being left on an empty checkout.
  const [gatewayOrder, setGatewayOrder] = useState<OrderDTO | null>(null);
  const [gatewayError, setGatewayError] = useState("");
  const [gatewayBusy, setGatewayBusy] = useState(false);

  // Secondary form state (post-order)
  const [completedOrder, setCompletedOrder] = useState<OrderDTO | null>(null);
  // Mixed carts: invoices already placed, and one placed for the gateway whose
  // online payment waits until the last invoice is placed.
  const [placedInvoices, setPlacedInvoices] = useState(0);
  const [deferredGateway, setDeferredGateway] = useState<OrderDTO | null>(null);
  const [completedMethod, setCompletedMethod] = useState("");
  // A split cart: the payment step of its second invoice, shown after the first.
  const [secondaryQueue, setSecondaryQueue] = useState<Array<{ order: OrderDTO; method: string }>>([]);
  const [secondaryData, setSecondaryData] = useState<Record<string, string>>({});
  const [secondaryBusy, setSecondaryBusy] = useState(false);

  const bootstrap = useBootstrap();
  const cartQuoteQuery = useQuery({
    queryKey: ['payment-terms', 'quote', user?.id ?? null, cartLines.map((line) => [line.productId, line.warehouse, line.qty])],
    queryFn: () => api.post<QuoteResponse>('/payment/terms/quote', {
      items: cartLines.map(({ productId, warehouse, qty }) => ({ productId, warehouse, qty })),
    }),
    enabled: cartLines.length > 0,
  });
  const invoices = splitInvoices(cartLines, cartQuoteQuery.data);
  const lines = invoices ? invoices[0]!.lines : cartLines;
  const invoiceQuery = useQuery({
    queryKey: ['payment-terms', 'quote', user?.id ?? null, lines.map((line) => [line.productId, line.warehouse, line.qty])],
    queryFn: () => api.post<QuoteResponse>('/payment/terms/quote', {
      items: lines.map(({ productId, warehouse, qty }) => ({ productId, warehouse, qty })),
    }),
    enabled: Boolean(invoices) && lines.length > 0,
  });
  const termsQuery = invoices ? invoiceQuery : cartQuoteQuery;
  const invoiceCount = placedInvoices + (invoices?.length ?? 1);
  const lastAudience = placedInvoices > 0 ? termsQuery.data?.audience : null;
  const invoiceTitle = invoices?.[0]?.title
    ?? (lastAudience === 'mobile' ? 'گوشی موبایل' : lastAudience === 'accessory' ? 'لوازم جانبی' : undefined);
  const total = cartTotal(lines);
  const walletQuery = useQuery({
    queryKey: ['wallet', 'checkout', user?.id ?? null],
    queryFn: () => api.get<{ wallet: { balance: number; isFrozen: boolean }; config: { enabled: boolean; orderPaymentEnabled: boolean }; yaldaCredit?: { balance: number } | null }>('/wallet'),
    enabled: Boolean(user),
  });
  const discountsQuery = useQuery({
    queryKey: ['customer-discounts', user?.id ?? null],
    queryFn: () => api.get<{ items: Array<{ code: string; kind: 'percent' | 'fixed' | 'free_shipping'; value: number; remainingUses: number }> }>('/discounts/my'),
    enabled: Boolean(user),
  });
  // isPending stays true forever for a disabled query (empty cart after an
  // order); only treat it as loading while a request is actually running.
  const termsLoading = cartQuoteQuery.isLoading || termsQuery.isLoading;
  const configuredMethods = parsePaymentMethods(bootstrap.data?.settings.payment_methods);
  const productBaseAmount = termsQuery.data?.baseAmount ?? total;
  const quotedBaseAmount = Math.max(0, productBaseAmount - (discountQuote?.amount ?? 0));
  const creditSplit = termsQuery.data?.creditSplit;
  // A discount code goes with the credit invoice of a split cart.
  const splitCreditBase = creditSplit ? Math.max(0, creditSplit.creditBaseAmount - (discountQuote?.amount ?? 0)) : 0;
  const splitPlans = (creditSplit?.plans ?? []).map((plan) =>
    splitCreditBase === creditSplit!.creditBaseAmount ? plan : repricePaymentPlan(plan, splitCreditBase));
  const splitPlanIds = new Set(splitPlans.map((plan) => plan.id));
  const quotedPlans = [
    ...(termsQuery.data?.plans ?? []).map((plan) =>
      quotedBaseAmount === productBaseAmount ? plan : repricePaymentPlan(plan, quotedBaseAmount)),
    ...splitPlans,
  ];
  const creditAccess = termsQuery.data?.creditAccess;
  const blockedPlanIds = new Set(creditAccess?.blockedPlanIds ?? []);
  // Credit plans this customer may not use (no approved credit file, or not enough credit left) are not offered.
  const paymentPlans = quotedPlans.filter((plan) => !blockedPlanIds.has(plan.id));
  // The phone cheque plan has its own limit and gives its own reason.
  const creditBlocked = quotedPlans.some((plan) => !plan.chequePlan && blockedPlanIds.has(plan.id));
  const digitalPlan = quotedPlans.find((plan) => plan.chequePlan) ?? null;
  const digitalBlocked = Boolean(digitalPlan && blockedPlanIds.has(digitalPlan.id));
  const weeklyCreditBlocked = Boolean(creditAccess?.required && (!creditAccess.approved || creditAccess.allowWeekly === false || creditAccess.remaining < quotedBaseAmount));
  const availableMethods = configuredMethods.filter(
    (m) =>
      m.enabled !== false &&
      (!m.minAmount || quotedBaseAmount >= m.minAmount) &&
      (!m.maxAmount || quotedBaseAmount <= m.maxAmount) &&
      (!termsQuery.data?.enforcedSettlement && (quotedPlans.length === 0 || ['wallet', 'aqayepardakht', 'credit_weekly'].includes(m.id))) &&
      // Weekly credit: accessories on instalment terms only, never phones or day-based (20-day) terms. The server refuses the rest.
      (m.id !== 'credit_weekly' || (termsQuery.data != null && weeklyCreditAllowed(termsQuery.data)))
  );

  const yaldaWalletAmount = termsQuery.data?.yaldaCreditEligible ? walletQuery.data?.yaldaCredit?.balance ?? 0 : 0;
  const walletBalance = (walletQuery.data?.wallet.balance ?? 0) + yaldaWalletAmount;
  const canUseWallet = Boolean(walletQuery.data?.config.enabled && walletQuery.data.config.orderPaymentEnabled && !walletQuery.data.wallet.isFrozen && walletBalance >= quotedBaseAmount);

  const selectedPlan = paymentPlans.find((plan) => plan.id === paymentMethod) ?? null;
  const selectedConfiguredMethod = availableMethods.some((m) => m.id === paymentMethod && (m.id !== 'wallet' || canUseWallet));
  const activePaymentMethod = selectedPlan?.id ?? (
    (selectedConfiguredMethod ? paymentMethod : '')
    || paymentPlans[0]?.id
    || availableMethods.find((m) => m.id !== 'wallet' || canUseWallet)?.id
    || (termsQuery.data?.enforcedSettlement ? '' : 'aqayepardakht')
  );
  const activePaymentPlan = paymentPlans.find((plan) => plan.id === activePaymentMethod) ?? null;
  const activeConfiguredMethod = availableMethods.find((method) => method.id === activePaymentMethod) ?? null;
  const paymentKindValue = activePaymentPlan
    ? `plan:${planFamily(activePaymentPlan)}`
    : activeConfiguredMethod
      ? `method:${activeConfiguredMethod.id}`
      : '';
  const chequePlans = paymentPlans.filter((plan) => planFamily(plan) === 'cheque');
  const weeklyPlans = paymentPlans.filter((plan) => planFamily(plan) === 'weekly');
  const dailyPlans = paymentPlans.filter((plan) => plan.kind === 'daily');
  // Every Tamas Pay option stays in view; those this customer cannot use yet are shown locked.
  const quotedChequePlans = quotedPlans.filter((plan) => planFamily(plan) === 'cheque');
  const quotedWeeklyPlans = quotedPlans.filter((plan) => planFamily(plan) === 'weekly');
  const quotedDailyPlans = quotedPlans.filter((plan) => plan.kind === 'daily');
  const lockedNote = creditAccess?.approved ? 'بیش از اعتبار باقی‌ماندهٔ شما' : 'ویژهٔ مشتریان تماس پی؛ نیاز به پروندهٔ اعتباری تأییدشده';
  // An approved file can still allow only cheque or only no-cheque (weekly/day-based) credit.
  const chequeLockedNote = creditAccess?.approved && creditAccess.allowCheque === false ? 'برای حساب شما فعال نیست' : lockedNote;
  const weeklyLockedNote = creditAccess?.approved && creditAccess.allowWeekly === false ? 'نیاز به چک ضمانت؛ برای حساب شما فعال نیست' : lockedNote;
  const creditKindLimited = Boolean(creditAccess?.approved && (creditAccess.allowCheque === false || creditAccess.allowWeekly === false));
  const activeSplitPlan = activePaymentPlan && splitPlanIds.has(activePaymentPlan.id) ? activePaymentPlan : null;
  /** What the customer pays in all: a split plan also places the cash-only items' cash invoice. */
  const planTotal = (plan: PaymentPlanQuote) => plan.finalAmount + (creditSplit && splitPlanIds.has(plan.id) ? creditSplit.cashBaseAmount : 0);
  const payableTotal = activePaymentPlan ? planTotal(activePaymentPlan) : quotedBaseAmount;
  const paymentSavings = activePaymentPlan ? Math.max(0, activePaymentPlan.baseAmount - activePaymentPlan.finalAmount) : 0;

  function selectPaymentKind(value: string) {
    if (value.startsWith('method:')) {
      setPaymentMethod(value.slice('method:'.length));
      return;
    }
    const kind = value.slice('plan:'.length);
    const plan = paymentPlans.find((item) => planFamily(item) === kind);
    if (plan) setPaymentMethod(plan.id);
  }

  /** Switching between monthly and bimonthly cheques keeps the term when the other interval offers it. */
  function selectChequeInterval(interval: number) {
    const options = chequePlans.filter((plan) => chequeInterval(plan) === interval);
    const sameTerm = options.find((plan) => plan.termMonths === activePaymentPlan?.termMonths);
    const next = sameTerm ?? options[0];
    if (next) setPaymentMethod(next.id);
  }

  const deliveryAddress = address.trim() || user?.address || "";

  function showError(message: string) {
    setError(message);
    window.requestAnimationFrame(() => scrollIntoViewSoft(errorRef.current, "center"));
  }

  async function startGatewayPayment(order: OrderDTO): Promise<boolean> {
    setGatewayBusy(true);
    setGatewayError("");
    try {
      const paymentRes = await api.post<{ ok: boolean; url: string }>("/payment/create", { orderId: order.id });
      if (paymentRes.url) {
        toast.ok("در حال انتقال به درگاه پرداخت…");
        window.location.href = paymentRes.url;
        return true;
      }
      setGatewayError("آدرس درگاه پرداخت دریافت نشد.");
    } catch (err) {
      setGatewayError(err instanceof Error ? err.message : "اتصال به درگاه پرداخت ناموفق بود.");
    }
    setGatewayOrder(order);
    setGatewayBusy(false);
    return false;
  }

  /** Next invoice of a mixed cart, then any online payment that waited for it, then done. */
  function afterInvoice() {
    if (useCart.getState().lines.length > 0) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (deferredGateway) {
      const order = deferredGateway;
      setDeferredGateway(null);
      void startGatewayPayment(order);
      return;
    }
    onFinished();
  }

  /** Payment details of each placed invoice in turn, then the next step of checkout. */
  function showSecondary(queue: Array<{ order: OrderDTO; method: string }>) {
    const [next, ...rest] = queue;
    setSecondaryQueue(rest);
    setSecondaryData({});
    if (!next) {
      setCompletedOrder(null);
      setCompletedMethod("");
      afterInvoice();
      return;
    }
    setCompletedOrder(next.order);
    setCompletedMethod(next.method);
  }

  function handleClose() {
    showSecondary(secondaryQueue);
  }

  function orderBody(orderLines: CartLine[], method: string, planId: string | undefined, withDiscount: boolean) {
    return {
      items: orderLines.map((l) => ({ productId: l.productId, warehouse: l.warehouse, qty: l.qty })),
      address: address.trim() || undefined,
      note: note.trim() || undefined,
      paymentMethod: method,
      paymentPlanId: planId,
      discountCode: withDiscount && discountQuote ? discountCode.trim() : undefined,
      attribution: readAttribution(),
    };
  }

  function resetPaymentForm() {
    setPaymentMethod('');
    setAgreeTerms(false);
    setDiscountCode('');
    setDiscountQuote(null);
  }

  /**
   * A credit plan on a cart with cash-only items: the credit items and the
   * cash-only items are placed as two invoices, credit first so a refused
   * credit order leaves nothing half placed.
   */
  async function submitSplit(plan: PaymentPlanQuote, split: NonNullable<QuoteResponse['creditSplit']>) {
    const creditLines = split.creditItems.map((index) => lines[index]);
    const cashLines = split.cashItems.map((index) => lines[index]);
    const cashPlanId = termsQuery.data?.plans.find((item) => item.kind === 'cash')?.id;
    if (!cashPlanId || creditLines.some((line) => !line) || cashLines.some((line) => !line)) {
      showError('شرایط پرداخت سبد تغییر کرد؛ صفحه را تازه کنید و دوباره تلاش کنید.');
      return;
    }
    const credit = await api.post<OrderResponse>('/orders', orderBody(creditLines as CartLine[], plan.id, plan.id, true));
    for (const line of creditLines) removeLine(line!.key);
    resetPaymentForm();
    let cash: OrderResponse;
    try {
      cash = await api.post<OrderResponse>('/orders', orderBody(cashLines as CartLine[], cashPlanId, cashPlanId, false));
    } catch (err) {
      showError(`فاکتور اعتباری ${credit.order.orderCode} ثبت شد، ولی ثبت فاکتور نقدی کالاهای فقط نقدی انجام نشد${err instanceof Error ? `: ${err.message}` : '.'} این کالاها در سبد مانده‌اند؛ برای ثبتشان دوباره «ثبت سفارش» را بزنید.`);
      setCompletedOrder(credit.order);
      setCompletedMethod(plan.id);
      setSecondaryData({});
      return;
    }
    for (const line of cashLines) removeLine(line!.key);
    if (invoices) setPlacedInvoices((count) => count + 1);
    toast.ok(`دو فاکتور ثبت شد: اعتباری ${credit.order.orderCode} و نقدی ${cash.order.orderCode}.`);
    showSecondary([{ order: credit.order, method: plan.id }, { order: cash.order, method: cashPlanId }]);
  }

  async function submit() {
    if (lines.length === 0) {
      setError("سبد خرید شما خالی است.");
      return;
    }
    if (!deliveryAddress) {
      showError("لطفاً آدرس تحویل سفارش را وارد کنید.");
      addressRef.current?.focus();
      return;
    }
    if (!agreeTerms) {
      setError("");
      setTermsInvalid(true);
      scrollIntoViewSoft(consentRef.current, "center");
      consentRef.current?.querySelector("input")?.focus({ preventScroll: true });
      return;
    }
    if (!activePaymentMethod) {
      showError(termsQuery.data?.message ?? 'هیچ روش تسویه معتبری برای کالاهای این فاکتور فعال نیست.');
      return;
    }
    setError("");
    setBusy(true);
    try {
      if (activeSplitPlan && creditSplit) {
        await submitSplit(activeSplitPlan, creditSplit);
        return;
      }
      const res = await api.post<OrderResponse>("/orders", orderBody(lines, activePaymentMethod, activePaymentPlan?.id, true));
      // A mixed cart keeps the other invoice's items for the next step.
      const moreInvoices = Boolean(invoices);
      if (moreInvoices) {
        for (const line of lines) removeLine(line.key);
        setPlacedInvoices((count) => count + 1);
        setPaymentMethod('');
      } else {
        clear();
      }
      setAgreeTerms(false);
      setDiscountCode('');
      setDiscountQuote(null);

      if (activePaymentMethod === "aqayepardakht") {
        if (moreInvoices) {
          // Paying now would leave the site before the next invoice is placed.
          setDeferredGateway(res.order);
          toast.ok(`فاکتور ${invoiceTitle ?? ''} ثبت شد. پرداخت آنلاین آن بعد از ثبت فاکتور بعدی انجام می‌شود.`);
          window.scrollTo({ top: 0, behavior: 'smooth' });
          return;
        }
        if (deferredGateway) {
          toast.ok(`پرداخت آنلاین سفارش ${deferredGateway.orderCode} را بعد از این پرداخت از «سفارش‌های من» انجام دهید.`);
          setDeferredGateway(null);
        }
        // A failed gateway call shows the recovery panel; on success the page
        // is already navigating away.
        await startGatewayPayment(res.order);
        return;
      }

      // For non-gateway methods, show secondary form if configured or standard
      const hasSecondary = res.order.paymentPlan || SECONDARY_INFO[activePaymentMethod] || availableMethods.find(m => m.id === activePaymentMethod)?.instructions;
      if (hasSecondary) {
        setCompletedOrder(res.order);
        setCompletedMethod(activePaymentMethod);
        setSecondaryData({});
        toast.ok(res.message);
        return;
      }

      toast.ok(res.message);
      afterInvoice();
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === "profile_incomplete") {
        onNeedsProfile();
        return;
      }
      showError(err instanceof Error ? err.message : "ثبت سفارش ناموفق بود.");
    } finally {
      setBusy(false);
    }
  }

  async function submitSecondary() {
    if (!completedOrder) return;
    setSecondaryBusy(true);
    try {
      await api.post("/orders/payment-info", {
        orderId: completedOrder.id,
        paymentMethod: completedMethod,
        ...secondaryData,
      });
      toast.ok("اطلاعات پرداخت با موفقیت ثبت شد.");
      handleClose();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "ثبت اطلاعات ناموفق بود.",
      );
    } finally {
      setSecondaryBusy(false);
    }
  }

  async function applyDiscount() {
    if (!discountCode.trim()) return;
    setDiscountBusy(true);
    setError('');
    try {
      const quote = await api.post<{ amount: number; freeShipping: boolean }>('/discounts/quote', {
        code: discountCode.trim(),
        items: lines.map((line) => ({ productId: line.productId, qty: line.qty, warehouse: line.warehouse })),
      });
      setDiscountQuote({ amount: quote.amount, freeShipping: quote.freeShipping });
      toast.ok(quote.freeShipping ? 'ارسال رایگان برای سفارش فعال شد.' : `تخفیف ${quote.amount.toLocaleString('fa-IR')} تومان اعمال شد.`);
    } catch (err) {
      setDiscountQuote(null);
      showError(err instanceof Error ? err.message : 'کد تخفیف معتبر نیست.');
    } finally { setDiscountBusy(false); }
  }

  // ── Gateway could not be reached after the order was created ───
  if (gatewayOrder) {
    return (
      <Modal
        open
        inline
        title="سفارش ثبت شد؛ پرداخت انجام نشد"
        onClose={handleClose}
        busy={gatewayBusy}
        footer={
          <div className="checkout-payment-recovery">
            <button type="button" className="btn primary" disabled={gatewayBusy} onClick={() => void startGatewayPayment(gatewayOrder)}>
              {gatewayBusy ? "در حال اتصال به درگاه…" : "تلاش دوباره برای پرداخت"}
            </button>
            <button type="button" className="btn" disabled={gatewayBusy} onClick={handleClose}>
              مشاهده سفارش‌های من
            </button>
          </div>
        }
      >
        <div className="stack">
          <div className="alert warn">
            سفارش شما با شماره <b className="ltr-inline">{gatewayOrder.orderCode}</b> ثبت شده است اما انتقال به درگاه بانکی انجام نشد. نیازی به ثبت دوبارهٔ سفارش نیست؛ از همین‌جا یا از «سفارش‌های من» پرداخت را تکمیل کنید.
          </div>
          {gatewayError && <div className="alert error">{gatewayError}</div>}
          <div className="card" style={{ padding: "var(--ds-space-3)" }}>
            <div className="row">
              <span className="muted">مبلغ قابل پرداخت</span>
              <span className="spacer" />
              <b><Price amount={dueOnline(gatewayOrder)} /></b>
            </div>
          </div>
        </div>
      </Modal>
    );
  }

  // ── Secondary form view (post-order) ────────────────────────────
  if (completedOrder) {
    const plan = completedOrder.paymentPlan;
    const planSchedule = plan?.schedule.map((item) => `${item.dueLabel}: ${item.optional || item.amount == null ? 'اختیاری' : `${item.amount.toLocaleString('fa-IR')} تومان`}`) ?? [];
    const pendingInstructions = completedOrder.paymentInstructions?.status === 'pending';
    // The phone cheque plan: pay the cash part and fee now, register the cheque after that.
    const payFirst = plan?.chequePlan && !pendingInstructions && dueOnline(completedOrder) > 0;
    // Going to the bank now would leave the site before the other invoice is done.
    const payLater = payFirst && (lines.length > 0 || secondaryQueue.length > 0);
    const payUpfront = () => {
      if (!payLater) return void startGatewayPayment(completedOrder);
      setDeferredGateway(completedOrder);
      showSecondary(secondaryQueue);
    };
    const baseInfo = plan ? {
      title: `تکمیل سفارش - ${plan.label}`,
      instructions: [
        plan.description,
        ...(plan.instructions ? [plan.instructions] : []),
        ...planSchedule,
      ],
      fields: pendingInstructions || plan.chequePlan ? [] : plan.kind === 'cheque' ? [
        { key: 'checkNumber', label: 'شماره چک صیادی', placeholder: 'شماره ۱۶ رقمی چک' },
        { key: 'checkBankName', label: 'نام بانک', placeholder: 'مثال: بانک ملت' },
        { key: 'receiptImageUrl', label: 'تصویر چک اول (اختیاری)', placeholder: 'انتخاب فایل', type: 'file' },
        { key: 'checkNote', label: 'توضیحات سایر چک‌ها (اختیاری)', placeholder: 'شماره و تاریخ سایر چک‌ها' },
      ] : plan.kind === 'cash' ? [
        { key: 'receiptImageUrl', label: 'آپلود رسید (تصویر)', placeholder: 'انتخاب فایل', type: 'file' },
        { key: 'receiptNote', label: 'شماره پیگیری یا توضیحات', placeholder: 'کد رهگیری، ساعت واریز یا توضیح' },
      ] : [],
    } : SECONDARY_INFO[completedMethod];
    const routedInstructions = completedOrder.paymentInstructions?.instructions;
    const info = baseInfo ? {
      ...baseInfo,
      instructions: routedInstructions
        ? [pendingInstructions ? 'اطلاعات پرداخت پس از بررسی واحد مالی ارسال می‌شود.' : 'اطلاعات حساب تخصیص‌یافته به این سفارش:', routedInstructions]
        : baseInfo.instructions,
      fields: pendingInstructions ? [] : baseInfo.fields,
    } : baseInfo;
    const customMethodObj = availableMethods.find(m => m.id === completedMethod);

    if (info) {
      return (
        <Modal
          open
          inline
          title={info.title}
          onClose={handleClose}
          busy={secondaryBusy}
          footer={
            <>
              <button
                type="button"
                className="btn primary"
                style={{ flex: 1 }}
                disabled={secondaryBusy || gatewayBusy}
                onClick={() => payFirst ? payUpfront() : info.fields.length > 0 ? void submitSecondary() : handleClose()}
              >
                {payLater ? "ادامه؛ پرداخت پس از فاکتور بعدی" : payFirst ? gatewayBusy ? "در حال اتصال به درگاه…" : `پرداخت ${formatMoney(dueOnline(completedOrder))}` : secondaryBusy ? "در حال ثبت…" : info.fields.length > 0 ? "ثبت اطلاعات پرداخت" : "تأیید و پایان"}
              </button>
              <button
                type="button"
                className="btn"
                onClick={handleClose}
                disabled={secondaryBusy}
              >
                بعداً تکمیل می‌کنم
              </button>
            </>
          }
        >
        <div className="stack">
          {/* Order summary */}
          <div
            className="card"
            style={{
              padding: "var(--ds-space-3)",
              background: "var(--primary-light)",
              borderColor: "var(--primary)",
            }}
          >
            <div className="stack" style={{ gap: "var(--ds-space-1)", fontSize: "var(--ds-text-sm)" }}>
              <div className="row">
                <span className="muted">شماره سفارش</span>
                <span className="spacer" />
                <b className="ltr-inline">{completedOrder.orderCode}</b>
              </div>
              <div className="row">
                <span className="muted">مبلغ کل</span>
                <span className="spacer" />
                <b style={{ color: "var(--primary-dark)" }}>
                  <Price amount={completedOrder.total} />
                </b>
              </div>
            </div>
          </div>

          {/* Instructions */}
          <div className="card" style={{ padding: "var(--ds-space-3)" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {info.instructions.map((line, i) => (
                <p
                  key={i}
                  style={{
                    margin: "var(--ds-space-0)",
                    fontSize: "var(--ds-text-sm)",
                    lineHeight: 1.8,
                    color: i === 0 ? "var(--text)" : "var(--muted)",
                  }}
                >
                  {line}
                </p>
              ))}
            </div>
          </div>

          {info.fields.map((f) => {
            if (f.type === 'file') {
              return (
                <div key={f.key} className="field">
                  <label htmlFor={`sf-${f.key}`}>{f.label}</label>
                  {secondaryData[f.key] ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: "var(--ds-space-2)", background: 'var(--surface-2)', padding: "var(--ds-space-2)", borderRadius: 8 }}>
                      <a href={secondaryData[f.key]} target="_blank" rel="noreferrer" style={{ color: 'var(--primary)', flex: 1, textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap', fontSize: "var(--ds-text-sm)", direction: 'ltr', textAlign: 'right' }}>
                        {secondaryData[f.key]}
                      </a>
                      <button type="button" aria-label="حذف فایل" onClick={() => setSecondaryData((current) => ({ ...current, [f.key]: '' }))} style={{ background: 'var(--danger)', color: 'white', border: 'none', borderRadius: '50%', width: 24, height: 24, cursor: 'pointer' }}>×</button>
                    </div>
                  ) : (
                    <input
                      id={`sf-${f.key}`}
                      className="input"
                      type="file"
                      accept="image/*"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const formData = new FormData();
                        formData.append('file', file);
                        setSecondaryBusy(true);
                        try {
                          const res = await api.upload<{ok: boolean; url?: string; message?: string}>('/uploads', formData);
                          if (res.ok && res.url) {
                            const uploadedUrl = res.url;
                            setSecondaryData((current) => ({ ...current, [f.key]: uploadedUrl }));
                            toast.ok('فایل با موفقیت آپلود شد.');
                          } else {
                            toast.error(res.message || 'خطا در آپلود فایل');
                          }
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : 'آپلود ناموفق بود.');
                        } finally {
                          setSecondaryBusy(false);
                          if (e.target) e.target.value = ''; // clear input
                        }
                      }}
                    />
                  )}
                </div>
              );
            }

            return (
              <div key={f.key} className="field">
                <label htmlFor={`sf-${f.key}`}>{f.label}</label>
                <input
                  id={`sf-${f.key}`}
                  className="input"
                  type={f.type || "text"}
                  placeholder={f.placeholder}
                  value={secondaryData[f.key] || ""}
                  onChange={(e) => {
                    const value = e.target.value;
                    setSecondaryData((current) => ({ ...current, [f.key]: value }));
                  }}
                />
              </div>
            );
          })}

          <p className="faint" style={{ margin: "var(--ds-space-0)", fontSize: "var(--ds-text-caption)" }}>
            در صورت عدم تکمیل فرم، می‌توانید اطلاعات را پس از تأیید سفارش از بخش «سفارش‌های من» ارسال کنید.
          </p>
        </div>
      </Modal>
    );
    } else if (customMethodObj) {
      return (
        <Modal
          open
          inline
          title={`ثبت سفارش — ${customMethodObj.label}`}
          onClose={handleClose}
          footer={
            <button
              type="button"
              className="btn primary"
              style={{ flex: 1 }}
              onClick={handleClose}
            >
              متوجه شدم / بستن
            </button>
          }
        >
          <div className="stack">
            <div
              className="card"
              style={{
                padding: "var(--ds-space-3)",
                background: "var(--primary-light)",
                borderColor: "var(--primary)",
              }}
            >
              <div className="stack" style={{ gap: "var(--ds-space-1)", fontSize: "var(--ds-text-sm)" }}>
                <div className="row">
                  <span className="muted">شماره سفارش</span>
                  <span className="spacer" />
                  <b className="ltr-inline">{completedOrder.orderCode}</b>
                </div>
                <div className="row">
                  <span className="muted">مبلغ کل</span>
                  <span className="spacer" />
                  <b style={{ color: "var(--primary-dark)" }}>
                    <Price amount={completedOrder.total} />
                  </b>
                </div>
              </div>
            </div>

            {customMethodObj.instructions && (
              <div className="card" style={{ padding: 14 }}>
                <h4 style={{ margin: "0 0 var(--ds-space-2)", fontSize: "var(--ds-text-md)", fontWeight: 700 }}>دستورالعمل و راهنمای پرداخت:</h4>
                <p style={{ margin: "var(--ds-space-0)", fontSize: "var(--ds-text-sm)", lineHeight: 1.8, whiteSpace: 'pre-line', color: 'var(--text)' }}>
                  {customMethodObj.instructions}
                </p>
              </div>
            )}
          </div>
        </Modal>
      );
    }
  }

  // ── Main checkout form ──────────────────────────────────────────
  const cashPlan = paymentPlans.find((plan) => plan.kind === 'cash') ?? null;
  const cheapest = (plans: typeof paymentPlans) => Math.min(...plans.map(planTotal));
  const payOptions: PayOption[] = [
    ...(cashPlan ? [{
      value: 'plan:cash', title: 'پرداخت نقدی', icon: 'cash' as const,
      desc: cashPlan.description || 'پرداخت کامل مبلغ پیش از ارسال',
      amount: cashPlan.finalAmount, from: false, disabled: false,
    }] : []),
    ...((() => {
      const plans = chequePlans.length > 0 ? chequePlans : quotedChequePlans;
      return plans.length > 0 ? [{
        value: 'plan:cheque', title: 'پرداخت با چک', icon: 'doc' as const,
        desc: plans.length > 1
          ? `چک صیادی ${[...new Set(plans.map(chequeInterval))].map((interval) => CHEQUE_INTERVAL_LABELS[interval]).join(' یا ')}`
          : plans[0]!.description,
        amount: cheapest(plans), from: plans.length > 1, disabled: chequePlans.length === 0,
        note: chequePlans.length === 0 ? chequeLockedNote : undefined,
      }] : [];
    })()),
    ...(digitalPlan ? [{
      value: 'plan:digital', title: digitalPlan.label, icon: 'doc' as const,
      desc: digitalPlan.description,
      amount: planTotal(digitalPlan), from: false, disabled: digitalBlocked,
      note: digitalBlocked ? termsQuery.data?.chequeRefusal ?? lockedNote : undefined,
    }] : []),
    ...((() => {
      const plans = weeklyPlans.length > 0 ? weeklyPlans : quotedWeeklyPlans;
      return plans.length > 0 ? [{
        value: 'plan:weekly', title: 'سررسید هفتگی', icon: 'calendar' as const,
        desc: plans.length > 1
          ? `${plans.map((plan) => formatNumber(plan.termWeeks ?? 0)).join('، ')} هفته‌ای`
          : plans[0]!.description,
        amount: cheapest(plans), from: plans.length > 1, disabled: weeklyPlans.length === 0,
        note: weeklyPlans.length === 0 ? weeklyLockedNote : undefined,
      }] : [];
    })()),
    ...((() => {
      const plans = dailyPlans.length > 0 ? dailyPlans : quotedDailyPlans;
      return plans.length > 0 ? [{
        value: 'plan:daily', title: 'تسویه مدت‌دار', icon: 'calendar' as const,
        desc: `تسویهٔ کامل ${plans.map((plan) => formatNumber(plan.settlementDays ?? 0)).join('، ')} روزه پس از ثبت سفارش`,
        amount: cheapest(plans), from: plans.length > 1, disabled: dailyPlans.length === 0,
        note: dailyPlans.length === 0 ? weeklyLockedNote : undefined,
      }] : [];
    })()),
    ...availableMethods.map((method): PayOption => {
      const noWallet = method.id === 'wallet' && !canUseWallet;
      const noCredit = method.id === 'credit_weekly' && weeklyCreditBlocked;
      return {
        value: `method:${method.id}`, title: method.label, icon: METHOD_ICONS[method.id] ?? 'money',
        desc: method.id === 'wallet' && walletQuery.data
          ? `موجودی قابل استفاده: ${formatMoney(walletBalance)}${yaldaWalletAmount ? ' (با اعتبار یلدا)' : ''}`
          : method.desc,
        amount: quotedBaseAmount, from: false, disabled: noWallet || noCredit,
        note: noWallet ? 'موجودی کافی نیست' : noCredit ? weeklyLockedNote : undefined,
      };
    }),
  ];
  // Free shipping is judged per invoice, on its goods after a code, as the server does.
  const club = termsQuery.data?.club;
  const clubSaving = club ? (activePaymentPlan && activePaymentPlan.kind !== 'cash' ? club.creditSaving : club.cashSaving) : 0;
  const clubNotes = club ? [
    ...(clubSaving > 0 ? [`${formatMoney(clubSaving)} تخفیف باشگاه، حساب‌شده در قیمت کالاها`] : []),
    ...(activePaymentPlan?.clubExtension ? [`${describeExtension(activePaymentPlan.clubExtension)} مهلت تسویه بیشتر، بدون کارمزد اضافه`] : []),
    ...(!creditSplit && loyaltyFreeShipping(club, quotedBaseAmount) ? ['ارسال رایگان با ماهکس'] : []),
    ...(creditSplit && club.freeShipping === 'all' ? ['ارسال رایگان با ماهکس'] : []),
  ] : [];
  const pricedOptions = payOptions.filter((option) => !option.disabled);
  const lowestAmount = pricedOptions.length > 1 ? Math.min(...pricedOptions.map((option) => option.amount)) : null;
  const shownLines = linesExpanded ? lines : lines.slice(0, 6);
  const unitCount = lines.reduce((sum, line) => sum + line.qty, 0);
  const deliveryDone = Boolean(deliveryAddress);
  const paymentDone = Boolean(activePaymentMethod) && !termsLoading;
  const submitLabel = busy || gatewayBusy || termsLoading
    ? termsLoading ? 'در حال محاسبهٔ شرایط…' : gatewayBusy ? 'در حال انتقال به درگاه…' : 'در حال ثبت سفارش…'
    : activePaymentMethod === 'aqayepardakht' ? 'ثبت سفارش و پرداخت آنلاین' : 'ثبت سفارش';

  return (
    <div className="co">
      {error && <div className="alert error co-error" ref={errorRef} role="alert">{error}</div>}

      <div className="co-main">
        <section className="co-section" aria-labelledby="co-delivery-title">
          <header className="co-section__head">
            <span className={`co-section__num${deliveryDone ? ' is-done' : ''}`} aria-hidden="true">
              {deliveryDone ? <Icon name="check" /> : '۱'}
            </span>
            <div>
              <h2 id="co-delivery-title">اطلاعات تحویل</h2>
              <p>گیرنده و نشانی ارسال سفارش</p>
            </div>
          </header>

          <div className="co-section__body">
            {user && (
              <div className="co-buyer">
                <span className="co-buyer__avatar"><Icon name="user" /></span>
                <div className="co-buyer__info">
                  <b>{user.name} {user.lastName}</b>
                  <span>
                    {user.storeName && <>{user.storeName} · </>}
                    <span className="ltr-inline">{user.phone}</span>
                  </span>
                </div>
                <button type="button" className="co-link" onClick={onNeedsProfile}>ویرایش حساب</button>
              </div>
            )}

            <div className="co-field">
              <label htmlFor="co-address"><Icon name="pin" /> آدرس تحویل</label>
              <textarea
                id="co-address"
                ref={addressRef}
                className="textarea"
                rows={3}
                maxLength={1000}
                placeholder="استان، شهر، خیابان، کوچه، پلاک و واحد"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
              {!address.trim() && user?.address && (
                <span className="co-hint">خالی بماند، آدرس ثبت‌شده در حساب ({user.address}) استفاده می‌شود.</span>
              )}
              {!deliveryAddress && (
                <span className="co-hint co-hint--warn"><Icon name="warn" /> آدرسی برای ارسال ثبت نشده است.</span>
              )}
            </div>

            <div className="co-field">
              <label htmlFor="co-note"><Icon name="doc" /> توضیحات سفارش <small>(اختیاری)</small></label>
              <textarea
                id="co-note"
                className="textarea"
                rows={2}
                maxLength={1000}
                placeholder="مثلاً زمان مناسب تحویل یا توضیح برای انبار"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          </div>
        </section>

        <section className="co-section" aria-labelledby="co-pay-title">
          <header className="co-section__head">
            <span className={`co-section__num${paymentDone ? ' is-done' : ''}`} aria-hidden="true">
              {paymentDone ? <Icon name="check" /> : '۲'}
            </span>
            <div>
              <h2 id="co-pay-title">روش پرداخت و تسویه</h2>
              <p>مبلغ هر روش با شرایط همان روش محاسبه شده است.</p>
            </div>
          </header>

          <div className="co-section__body">
            {invoiceCount > 1 && (
              <div className="co-invoice" role="status">
                <b>فاکتور {formatNumber(placedInvoices + 1)} از {formatNumber(invoiceCount)}{invoiceTitle ? ` — ${invoiceTitle}` : ''}</b>
                <span>
                  {invoices
                    ? 'گوشی موبایل و لوازم جانبی شرایط تسویهٔ جدا دارند؛ سیستم سبد را به دو فاکتور تفکیک کرده است. روش پرداخت این فاکتور را انتخاب و ثبت کنید، سپس فاکتور بعدی نمایش داده می‌شود.'
                    : 'فاکتور قبلی ثبت شد. روش پرداخت این فاکتور را انتخاب و ثبت کنید.'}
                </span>
              </div>
            )}
            {termsQuery.isError && <div className="alert warn">محاسبهٔ شرایط پرداخت انجام نشد؛ روش‌های عادی همچنان در دسترس هستند.</div>}
            {creditSplit ? (
              <div className="alert success">
                این سبد {formatNumber(creditSplit.cashItems.length)} کالای فقط نقدی دارد. اگر روش اعتباری انتخاب کنید، سیستم خودش کالاهای فقط نقدی را در یک فاکتور نقدی جدا ثبت می‌کند و بقیه را با همان روش اعتباری؛ لازم نیست سفارش را دو بار ثبت کنید.
              </div>
            ) : termsQuery.data?.message && <div className="alert warn">{termsQuery.data.message}</div>}

            {termsLoading ? (
              <div className="co-methods" aria-busy="true" aria-label="در حال محاسبهٔ شرایط پرداخت">
                {[0, 1, 2].map((key) => <div key={key} className="co-method co-method--skeleton" />)}
              </div>
            ) : (
              <div className="co-methods" role="radiogroup" aria-labelledby="co-pay-title">
                {payOptions.map((option) => {
                  const checked = option.value === paymentKindValue;
                  return (
                    <label key={option.value} className={`co-method${checked ? ' is-selected' : ''}${option.disabled ? ' is-disabled' : ''}`}>
                      <input
                        type="radio"
                        name="co-pay-kind"
                        value={option.value}
                        checked={checked}
                        disabled={option.disabled}
                        onChange={() => selectPaymentKind(option.value)}
                      />
                      <span className="co-method__icon"><Icon name={option.icon} /></span>
                      <span className="co-method__text">
                        <b>{option.title}</b>
                        <small>{option.note ?? option.desc}</small>
                      </span>
                      <span className="co-method__price">
                        {lowestAmount != null && option.amount === lowestAmount && !option.disabled && <em>کمترین مبلغ</em>}
                        <span>{option.from && <small>از </small>}<Price amount={option.amount} /></span>
                      </span>
                      <span className="co-method__radio" aria-hidden="true" />
                    </label>
                  );
                })}
              </div>
            )}

            {!termsLoading && (creditBlocked || weeklyCreditBlocked && availableMethods.some((m) => m.id === 'credit_weekly')) && (
              <p className="co-credit-note">
                {creditKindLimited
                  ? (creditAccess?.allowWeekly === false
                    ? 'برای حساب تماس پی شما فقط خرید چکی (و نقدی) فعال است. خرید هفتگی و مدت‌دار بدون چک، پس از تحویل چک ضمانت به تماس مارکت فعال می‌شود.'
                    : 'برای حساب تماس پی شما خرید چکی فعال نیست؛ از سررسید هفتگی، تسویهٔ مدت‌دار یا پرداخت نقدی استفاده کنید.')
                  : creditAccess?.approved
                  ? `برخی طرح‌های اعتباری بیشتر از اعتبار باقی‌ماندهٔ شما (${formatMoney(creditAccess.remaining)}) هستند. سفارش را کوچک‌تر کنید یا نقدی بپردازید.`
                  : 'فعلاً فقط پرداخت نقدی برای شما فعال است. اگر خرید اقساطی یا اعتباری (چک، سررسید هفتگی، تسویهٔ مدت‌دار) می‌خواهید، پروندهٔ اعتباری‌تان را در تماس پی کامل کنید؛ پس از تأیید واحد مالی، حساب تماس پی شما فعال می‌شود.'}
                {!creditAccess?.approved && <>{' '}<a href={creditFileHref}>تکمیل پروندهٔ اعتباری</a></>}
              </p>
            )}

            {!termsLoading && digitalBlocked && !creditBlocked && !creditAccess?.approved && (
              <p className="co-credit-note">برای خرید با چک دیجیتال، پروندهٔ اعتباری‌تان را در تماس پی کامل کنید. <a href={creditFileHref}>تکمیل پروندهٔ اعتباری</a></p>
            )}

            {!termsLoading && activePaymentPlan && planFamily(activePaymentPlan) === 'cheque' && chequePlans.length > 1 && (() => {
              const intervals = [...new Set(chequePlans.map(chequeInterval))];
              const interval = chequeInterval(activePaymentPlan);
              const terms = chequePlans.filter((plan) => chequeInterval(plan) === interval);
              return (
                <>
                  {intervals.length > 1 && (
                    <fieldset className="co-subchoice">
                      <legend>فاصلهٔ سررسید چک‌ها</legend>
                      <div className="co-chips">
                        {intervals.map((option) => (
                          <label key={option} className={`co-chip${option === interval ? ' is-selected' : ''}`}>
                            <input type="radio" name="co-cheque-interval" value={option} checked={option === interval} onChange={() => selectChequeInterval(option)} />
                            <b>{CHEQUE_INTERVAL_LABELS[option]}</b>
                            <small>از <Price amount={cheapest(chequePlans.filter((plan) => chequeInterval(plan) === option))} /></small>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}
                  {terms.length > 1 && (
                    <fieldset className="co-subchoice">
                      <legend>مدت بازپرداخت</legend>
                      <div className="co-chips">
                        {terms.map((plan) => (
                          <label key={plan.id} className={`co-chip${plan.id === activePaymentPlan.id ? ' is-selected' : ''}`}>
                            <input type="radio" name="co-cheque-plan" value={plan.id} checked={plan.id === activePaymentPlan.id} onChange={() => setPaymentMethod(plan.id)} />
                            <b>{plan.termMonths ? `${formatNumber(plan.termMonths)} ماهه` : plan.label}</b>
                            <small><Price amount={planTotal(plan)} /></small>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}
                </>
              );
            })()}

            {!termsLoading && activePaymentPlan && planFamily(activePaymentPlan) === 'weekly' && weeklyPlans.length > 1 && (
              <fieldset className="co-subchoice">
                <legend>تعداد هفته‌ها</legend>
                <div className="co-chips">
                  {weeklyPlans.map((plan) => (
                    <label key={plan.id} className={`co-chip${plan.id === activePaymentPlan.id ? ' is-selected' : ''}`}>
                      <input type="radio" name="co-weekly-plan" value={plan.id} checked={plan.id === activePaymentPlan.id} onChange={() => setPaymentMethod(plan.id)} />
                      <b>{formatNumber(plan.termWeeks ?? 0)} هفته</b>
                      <small><Price amount={planTotal(plan)} /></small>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            {!termsLoading && activePaymentPlan?.kind === 'daily' && dailyPlans.length > 1 && (
              <fieldset className="co-subchoice">
                <legend>مدت تسویه</legend>
                <div className="co-chips">
                  {dailyPlans.map((plan) => (
                    <label key={plan.id} className={`co-chip${plan.id === activePaymentPlan.id ? ' is-selected' : ''}`}>
                      <input type="radio" name="co-daily-plan" value={plan.id} checked={plan.id === activePaymentPlan.id} onChange={() => setPaymentMethod(plan.id)} />
                      <b>{formatNumber(plan.settlementDays ?? 0)} روزه</b>
                      <small><Price amount={planTotal(plan)} /></small>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            {activePaymentPlan && (
              <div className="co-plan">
                <div className="co-plan__head">
                  <StorefrontArtwork name={activePaymentPlan.kind === 'daily' ? 'credit' : activePaymentPlan.kind} size={44} />
                  <div>
                    <span>طرح انتخاب‌شده</span>
                    <strong>{activePaymentPlan.label}</strong>
                  </div>
                </div>
                {activePaymentPlan.chequePlan ? <ChequePlanBreakdown terms={activePaymentPlan.chequePlan} />
                  : activePaymentPlan.description && activePaymentPlan.kind !== 'cash' && <p className="co-plan__desc">{activePaymentPlan.description}</p>}
                {activeSplitPlan && creditSplit && (
                  <ul className="co-split" aria-label="فاکتورهایی که ثبت می‌شوند">
                    <li>
                      <span><b>فاکتور ۱ — {activeSplitPlan.label}</b><small>{formatNumber(creditSplit.creditItems.length)} کالا</small></span>
                      <Price amount={activeSplitPlan.finalAmount} />
                    </li>
                    <li>
                      <span><b>فاکتور ۲ — نقدی (کالاهای فقط نقدی)</b><small>{formatNumber(creditSplit.cashItems.length)} کالا</small></span>
                      <Price amount={creditSplit.cashBaseAmount} />
                    </li>
                  </ul>
                )}
                {paymentSavings > 0 && (
                  <div className="co-plan__savings">
                    <Icon name="tag" />
                    <span>
                      سود شما {activePaymentPlan.kind === 'cash' ? 'با پرداخت نقدی' : `با انتخاب ${activePaymentPlan.label}`}:{' '}
                      <b><Price amount={paymentSavings} /></b>
                    </span>
                  </div>
                )}
                {!activePaymentPlan.chequePlan && activePaymentPlan.schedule.length > 0 && (
                  <ol className="co-schedule" aria-label="زمان‌بندی پرداخت">
                    {activePaymentPlan.schedule.map((item, index) => (
                      <li key={`${item.dueLabel}-${index}`}>
                        <span className="co-schedule__dot" aria-hidden="true">{formatNumber(index + 1)}</span>
                        <small>{item.dueLabel}</small>
                        <b>{item.optional || item.amount == null ? 'اختیاری' : <Price amount={item.amount} />}</b>
                      </li>
                    ))}
                  </ol>
                )}
                {activePaymentPlan.instructions && (
                  <div className="co-plan__note"><Icon name="bank" /><p>{activePaymentPlan.instructions}</p></div>
                )}
              </div>
            )}

            {activeConfiguredMethod?.instructions && (
              <div className="co-plan__note"><Icon name="help" /><p>{activeConfiguredMethod.instructions}</p></div>
            )}
          </div>
        </section>

        <section className="co-section" aria-labelledby="co-items-title">
          <header className="co-section__head">
            <span className="co-section__num" aria-hidden="true"><Icon name="box" /></span>
            <div>
              <h2 id="co-items-title">اقلام سفارش</h2>
              <p>{formatNumber(lines.length)} کالا · {formatNumber(unitCount)} عدد</p>
            </div>
          </header>
          <div className="co-section__body">
            <ul className="co-lines">
              {shownLines.map((line) => (
                <li key={line.key} className="co-line">
                  <span className="co-line__thumb">
                    {line.imageUrl ? <img src={line.imageUrl} alt="" loading="lazy" decoding="async" /> : <Icon name="box" />}
                    <b aria-label={`${formatNumber(line.qty)} عدد`}>{formatNumber(line.qty)}</b>
                  </span>
                  <span className="co-line__body">
                    <span className="co-line__title">{faText(line.title)}</span>
                    <span className="co-line__meta">
                      {line.color && <>{line.color} · </>}{WAREHOUSE_LABELS[line.warehouse]}
                    </span>
                  </span>
                  <span className="co-line__price"><Price amount={line.price * line.qty} /></span>
                </li>
              ))}
            </ul>
            {lines.length > 6 && (
              <button type="button" className="co-link co-lines-toggle" aria-expanded={linesExpanded} onClick={() => setLinesExpanded((open) => !open)}>
                {linesExpanded ? 'نمایش کمتر' : `نمایش همهٔ ${formatNumber(lines.length)} ردیف`}
                <Icon name="chevron" className={linesExpanded ? 'is-open' : undefined} />
              </button>
            )}
          </div>
        </section>
      </div>

      <aside className="co-side" aria-labelledby="co-summary-title">
        <div className="co-summary">
          <header className="co-summary__head">
            <h2 id="co-summary-title">خلاصهٔ سفارش</h2>
            <span>{formatNumber(lines.length)} کالا · {formatNumber(unitCount)} عدد</span>
          </header>

          {club && clubNotes.length > 0 && (
            <ul className="co-club" aria-label="مزایای باشگاه مشتریان در این سفارش">
              <li><LevelIcon level={club.tier} /> مزایای سطح {club.label} شما در این سفارش</li>
              {clubNotes.map((note) => <li key={note}>{note}</li>)}
            </ul>
          )}

          <div className="co-discount">
            <label htmlFor="discount-code">کد تخفیف</label>
            <div className="co-discount__row">
              <input
                id="discount-code"
                className="input"
                dir="ltr"
                value={discountCode}
                onChange={(event) => { setDiscountCode(event.target.value.toUpperCase()); setDiscountQuote(null); }}
                placeholder="TAMAS-..."
              />
              <button type="button" className="btn" disabled={discountBusy || !discountCode.trim()} onClick={() => void applyDiscount()}>
                {discountBusy ? 'بررسی…' : 'اعمال'}
              </button>
            </div>
            {discountQuote && (
              <span className="co-discount__ok"><Icon name="check" /> {discountQuote.freeShipping ? 'ارسال رایگان فعال است.' : `${discountQuote.amount.toLocaleString('fa-IR')} تومان تخفیف اعمال می‌شود.`}</span>
            )}
            {!discountCode && discountsQuery.data?.items[0] && (
              <button type="button" className="co-mycode" onClick={() => setDiscountCode(discountsQuery.data!.items[0]!.code)}>
                <Icon name="tag" /> کد اختصاصی شما: <b dir="ltr">{discountsQuery.data.items[0].code}</b>
              </button>
            )}
          </div>

          {lines.length > 0 && (
            <dl className="co-totals">
              <div><dt>جمع قیمت کالاها</dt><dd><Price amount={productBaseAmount} /></dd></div>
              {(discountQuote?.amount ?? 0) > 0 && (
                <div className="is-minus"><dt>کد تخفیف</dt><dd>−<Price amount={discountQuote!.amount} /></dd></div>
              )}
              {activePaymentPlan && (activePaymentPlan.restoredDiscountAmount ?? 0) > 0 && (
                <div className="is-plus"><dt>حذف تخفیف کالا (فقط برای پرداخت نقدی)</dt><dd>+<Price amount={activePaymentPlan.restoredDiscountAmount!} /></dd></div>
              )}
              {activePaymentPlan && (() => {
                const planAdjustment = activePaymentPlan.adjustmentAmount - (activePaymentPlan.restoredDiscountAmount ?? 0);
                return planAdjustment !== 0 && (
                  <div className={planAdjustment < 0 ? 'is-minus' : 'is-plus'}>
                    <dt>{planAdjustment < 0
                      ? activePaymentPlan.kind === 'cash' ? 'تخفیف خرید نقدی' : 'تخفیف شرایط پرداخت'
                      : 'هزینهٔ خدمات تماس پی'}</dt>
                    <dd>{planAdjustment < 0 ? '−' : '+'}<Price amount={Math.abs(planAdjustment)} /></dd>
                  </div>
                );
              })()}
              {activePaymentPlan?.upfrontAmount != null && activePaymentPlan.upfrontPercent != null && activePaymentPlan.kind !== 'cash' && (
                <div><dt>{activePaymentPlan.chequePlan ? 'پرداخت هنگام سفارش' : 'پیش‌پرداخت'}</dt><dd><Price amount={activePaymentPlan.upfrontAmount} /></dd></div>
              )}
            </dl>
          )}

          <label className={`co-consent${termsInvalid && !agreeTerms ? ' is-invalid' : ''}`} ref={consentRef}>
            <input
              type="checkbox"
              checked={agreeTerms}
              aria-describedby="co-consent-text"
              onChange={(e) => {
                setAgreeTerms(e.target.checked);
                if (e.target.checked) setTermsInvalid(false);
              }}
            />
            <span>
              <b>شرایط سفارش را مطالعه کرده و می‌پذیرم</b>
              <span id="co-consent-text">
                تمامی شرایط و مفاد این فاکتور (از جمله حفظ مالکیت کالا و تعهدات بازپرداخت) را به‌عنوان «امضای دیجیتال» خود تأیید می‌کنم و می‌دانم این تأییدیه در حکم قرارداد رسمی و برایم لازم‌الاجراست.{' '}
                <a href="/terms" target="_blank" rel="noopener noreferrer">مشاهدهٔ کامل شرایط و قوانین</a>
              </span>
            </span>
          </label>
          {termsInvalid && !agreeTerms && (
            <p id="checkout-consent-hint" className="co-hint co-hint--error" role="alert">برای ثبت سفارش، ابتدا شرایط سفارش را تأیید کنید.</p>
          )}
        </div>

        <div className="co-submit">
          <div className="co-submit__total">
            <span>مبلغ قابل پرداخت</span>
            <b><Price amount={payableTotal} /></b>
          </div>
          <button
            type="button"
            className="co-cta"
            disabled={busy || gatewayBusy || termsLoading || !activePaymentMethod || lines.length === 0}
            aria-describedby={termsInvalid && !agreeTerms ? 'checkout-consent-hint' : undefined}
            onClick={() => void submit()}
          >
            {!(busy || gatewayBusy || termsLoading) && <Icon name="shield" />}
            {submitLabel}
          </button>
          <button type="button" className="co-back" onClick={onCancel} disabled={busy}>
            بازگشت به سبد خرید
          </button>
        </div>

        <ul className="co-trust" aria-label="تضمین‌های خرید">
          <li><Icon name="shield" /> پرداخت امن</li>
          <li><Icon name="check" /> ضمانت اصالت کالا</li>
          <li><Icon name="support" /> پشتیبانی فروش</li>
        </ul>
        <p className="co-price-note">
          <Icon name="help" />
          قیمت‌ها هنگام ثبت سفارش از سرور خوانده می‌شوند و ممکن است با نمایش فعلی تفاوت جزئی داشته باشند.
        </p>
      </aside>
    </div>
  );
}
