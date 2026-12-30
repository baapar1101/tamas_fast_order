import type { LoyaltyOrderDTO, LoyaltyProductPrice } from './loyalty.js';
import type { ChequeStatus, CreditStatus, InstallmentReceiptStatus, OrderStatus, UploadKind, Warehouse } from './schemas.js';
import type { PaymentPlanQuote } from './payment-terms.js';
import type { ChequePlanReadiness } from './tamas-pay-cheque-plan.js';

export interface ApiError {
  ok: false;
  error: string;
  code?: string;
  details?: unknown;
  /** Set when the caller's session token is no longer valid. */
  expired?: boolean;
  /** Profile fields the caller still has to fill in. */
  missing?: string[];
}

export type ApiResult<T> = ({ ok: true } & T) | ApiError;

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  perPage: number;
}

export interface ProductAttribute {
  key: string;
  value: string;
}

export interface TrackingSiteDTO {
  id: number;
  name: string;
  baseUrl: string | null;
  priceUnit: 'toman' | 'rial';
  isActive: boolean;
  linkCount?: number;
  /** The whole phone catalogue of this site is read automatically. */
  automatic?: boolean;
  lastAttemptAt?: string | null;
  lastSuccessAt?: string | null;
  /** Why the last reading of the site failed; null when it worked. */
  lastError?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** link: a person typed the address | auto: rules | ai: AI chose among the rules' candidates | confirmed: a person confirmed it. */
export type TrackingMatchSource = 'link' | 'auto' | 'ai' | 'confirmed';
/** Why a phone has no link on a site. */
export type TrackingGap = 'model_absent' | 'color_absent' | 'own_color_missing' | 'review' | 'not_read';

export interface TrackingOfferDTO {
  linkId: number;
  siteId: number;
  itemId: number | null;
  url: string;
  /** The product and colour exactly as the site names them. */
  siteTitle: string | null;
  siteColor: string | null;
  price: number | null;
  /** What we would sell at with this purchase price. */
  sellPrice: number | null;
  inStock: boolean | null;
  quantity: number;
  checkedAt: string | null;
  error: string | null;
  source: TrackingMatchSource;
  confidence: number | null;
  reason: string | null;
  drivesPrice: boolean;
}

export interface TrackingComparisonRowDTO {
  id: number;
  productId: string;
  title: string;
  color: string | null;
  colorEn: string | null;
  brand: string | null;
  active: boolean;
  price: number;
  tehranStock: number;
  offers: TrackingOfferDTO[];
  gaps: Array<{ siteId: number; gap: TrackingGap }>;
}

export interface TrackingCandidateDTO {
  itemId: number;
  siteTitle: string;
  siteColor: string;
  url: string;
  price: number | null;
  inStock: boolean;
  confidence: number;
  reason: string;
  aiConfidence: number | null;
  aiReason: string | null;
}

export interface TrackingReviewDTO {
  id: number;
  productId: string;
  title: string;
  color: string | null;
  colorEn: string | null;
  price: number;
  siteId: number;
  siteName: string;
  candidates: TrackingCandidateDTO[];
}

export interface TrackingAiStateDTO {
  enabled: boolean;
  /** A provider with a key and a model is set up. */
  ready: boolean;
  model: string | null;
  askedToday: number;
  dailyLimit: number;
  lastError: string | null;
}

export interface TrackingOverviewDTO {
  sites: TrackingSiteDTO[];
  rows: TrackingComparisonRowDTO[];
  reviews: TrackingReviewDTO[];
  ai: TrackingAiStateDTO;
}

export interface TrackingSiteItemDTO {
  itemId: number;
  siteTitle: string;
  siteColor: string;
  url: string;
  price: number | null;
  inStock: boolean;
}

export interface TrackingPricePointDTO {
  price: number | null;
  inStock: boolean;
  observedAt: string;
}

export interface ProductTrackingLinkDTO {
  id?: number;
  siteId: number;
  siteName?: string;
  url: string;
  lastPrice?: number | null;
  inStock?: boolean | null;
  quantity?: number;
  statusText?: string | null;
  lastError?: string | null;
  checkedAt?: string | null;
}

export interface BundleItem {
  productId: string;
  qty: number;
}

/** Public bundle detail: names, quantities and product images, never component prices. */
export interface BundleContentDTO extends BundleItem {
  title: string;
  imageUrl: string | null;
}

export interface ProductDTO {
  id: number;
  productId: string;
  sku: string | null;
  title: string;
  model: string | null;
  parentProductId: string | null;
  categoryName: string | null;
  categoryFaName: string | null;
  brandName: string | null;
  brandFaName: string | null;
  color: string | null;
  colorEn: string | null;
  colorCode: string | null;
  /** Set while the daily timed sale applies: price is the sale price, oldPrice the regular one. */
  flashSale?: boolean;
  /** Points campaign: points a customer earns per unit (0 = not in the campaign). */
  campaignPoints: number;
  /**
   * The product has a selling price. Stays true when `price` is withheld
   * from this viewer (guests and accounts not yet approved get `price: 0`,
   * `oldPrice: null`, `discount: 0`), so «not priced» and «price hidden» differ.
   */
  priced: boolean;
  /** Toman; 0 when unpriced or withheld from this viewer (see `priced`). */
  price: number;
  /** Admin-only latest unit acquisition cost; omitted from public catalogue responses. */
  costPrice?: number;
  /** Admin-only current inventory valuation based on costPrice. */
  inventoryValue?: number;
  oldPrice: number | null;
  discount: number;
  stock: number;
  kermanStock: number;
  tehranStock: number;
  otherStocks: Record<string, number>;
  warranty: string | null;
  sellType: string | null;
  seller: string | null;
  promotion: boolean;
  status: 'active' | 'inactive';
  subTitle: string | null;
  description: string | null;
  keywords: string | null;
  slug: string | null;
  ribbon: string | null;
  type: string;
  weight: number;
  dimensions: string | null;
  tracking: boolean;
  imageUrl: string | null;
  gallery: string[];
  attributes: ProductAttribute[];
  /** Rating in hundredths on a 0–5 scale (e.g. 359 = 3.59). */
  rating: number | null;
  ratingCount: number;
  externalDataUpdatedAt: string | null;
  bundleItems: BundleItem[];
  /** Admin-only source field; deliberately omitted from public catalogue responses. */
  digikalaLink?: string | null;
  /** Admin-only legacy compatibility field. */
  targetSiteUrl?: string | null;
  /** Admin-only monitoring links; never included in the public catalogue. */
  trackingLinks?: ProductTrackingLinkDTO[];
  /** A confirmed supplier source can dispatch this sellable phone variant in one business day. */
  oneBusinessDayDispatch?: boolean;
  /**
   * Tamas Pay credit by warehouse from the Tamas Pay table: a short label
   * («اعتباری تا ۶ ماه»), or null when that warehouse sells for cash only.
   * Absent while the Tamas Pay table is off.
   */
  creditTerms?: { kerman: string | null; tehran: string | null };
  /** Set for a signed-in customer-club member: `price` is already their price. */
  club?: LoyaltyProductPrice;
  sortOrder: number;
  createdAt: string;
    updatedAt: string;
  }

/** Variants of one model are grouped so the storefront renders a single card. */
export interface ProductGroupDTO {
  key: string;
  title: string;
  imageUrl: string | null;
  promotion: boolean;
  /** Cheapest variant price; 0 when the viewer may not see prices. */
  minPrice: number;
  variants: ProductDTO[];
}

export interface CategoryDTO {
  id: number;
  name: string;
  faName: string;
  iconUrl: string | null;
  sortOrder: number;
  brandNames: string[];
  productCount?: number;
}

export interface BrandDTO {
  id: number;
  name: string;
  faName: string;
  iconUrl: string | null;
  sortOrder: number;
  productCount?: number;
}

export interface ColorDTO {
  id: number;
  code: string;
  name: string | null;
  faName: string | null;
}

export interface UserDTO {
  id: number;
  phone: string;
  name: string;
  lastName: string;
  storeName: string;
  landline: string;
  address: string;
  postalCode: string;
  certificateFileUrl: string;
  activity: string;
  pageWebsite: string;
  nationalCode?: string;
  birthDate?: string;
  fatherName?: string;
  isVerifiedIdentity?: boolean;
  isActive: boolean;
  role: 'customer' | 'admin' | 'operator';
  accessGroupId?: number | null;
  permissions?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AuthStateDTO {
  token: string;
  user: UserDTO;
  complete: boolean;
  missing: string[];
  isNew: boolean;
}

export interface OrderItemDTO {
  id: number;
  productId: string;
  sku: string | null;
  title: string;
  color: string | null;
  price: number;
  /** Admin-only acquisition-cost snapshot frozen when the order item was created. */
  costPrice?: number;
  qty: number;
  warehouse: Warehouse;
}

export interface OrderDTO {
  id: number;
  orderCode: string;
  userId: number | null;
  customerName: string;
  phone: string;
  storeName: string | null;
  address: string;
  total: number;
  subtotal: number;
  quantity: number;
  status: OrderStatus;
  paymentStatus: 'paid' | 'unpaid' | 'pending';
  paymentMethod: string | null;
  paymentPlan: PaymentPlanQuote | null;
  discountCode: string | null;
  discountAmount: number;
  freeShipping: boolean;
  /** Customer-club benefits this order was placed with. */
  club?: LoyaltyOrderDTO | null;
  paymentInstructions?: {
    status: 'pending' | 'sent';
    instructions: string | null;
    sentAt: string | null;
    channels: string[];
  } | null;
  note: string | null;
  /** When Tamas Market staff last corrected this order; shown to the customer as the final invoice. */
  editedAt?: string | null;
  acquisitionSource?: string | null;
  acquisitionMedium?: string | null;
  acquisitionCampaign?: string | null;
  items: OrderItemDTO[];
  createdAt: string;
  updatedAt: string;
}

export interface UploadDTO {
  id: number;
  kind: UploadKind;
  url: string;
  thumbUrl: string | null;
  originalName: string;
  mimeType: string;
  size: number;
  width: number | null;
  height: number | null;
  createdAt: string;
}

export interface SyncStateDTO {
  entity: string;
  lastPulledAt: string | null;
  lastPushedAt: string | null;
  lastError: string | null;
  rowsPulled: number;
  rowsPushed: number;
}

export interface SyncConflictDTO {
  id: number;
  entity: string;
  entityKey: string;
  field: string;
  dbValue: string | null;
  sheetValue: string | null;
  /** Which side the last-write-wins rule picked. */
  resolvedTo: 'db' | 'sheet';
  createdAt: string;
}

export interface SyncReport {
  startedAt: string;
  finishedAt: string;
  dryRun: boolean;
  entities: Array<{
    entity: string;
    pulled: number;
    pushed: number;
    created: number;
    updated: number;
    conflicts: number;
    skipped: number;
    error?: string;
  }>;
}

export interface DashboardStats {
  productCount: number;
  activeProductCount: number;
  outOfStockCount: number;
  newProduct30: number;
  userCount: number;
  pendingUserCount: number;
  newUser30: number;
  orderCount: number;
  newOrderCount: number;
  revenueTotal: number;
  revenueLast30Days: number;
  ordersPerDay: Array<{ day: string; count: number; total: number }>;
  topProducts: Array<{ title: string; qty: number; total: number }>;
  lastSyncAt: string | null;
  dailySeries: Array<{ day: string; revenue: number; orders: number; users: number; products: number }>;
  monthlyRevenue: Array<{ month: string; current: number; previous: number }>;
  acquisitionSources: Array<{ source: string; label: string; color: string; count: number; revenue: number }>;
}

export interface PaymentDTO {
  id: number;
  orderId: number | null;
  userId: number | null;
  amount: number;
  gateway: string;
  refId: string | null;
  trackingCode: string | null;
  status: 'pending' | 'success' | 'failed';
  cardPan: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryCostDTO {
  id: number;
  productId: string;
  sku: string | null;
  title: string;
  stock: number;
  costPrice: number;
  salePrice: number;
  inventoryValue: number;
}

export interface CommentDTO {
  id: number;
  productId: number;
  userId: number | null;
  guestName: string | null;
  guestEmail: string | null;
  rating: number;
  content: string;
  replyTo: number | null;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  updatedAt: string;
}

export interface CreditApplicationDTO {
  id: number;
  userId: number;
  userPhone?: string;
  userName?: string;
  userStoreName?: string;
  nationalId: string;
  businessType: string;
  nationalCardUrl: string;
  businessDocsUrl: string;
  checkImageUrl: string;
  bankStatementUrl: string | null;
  referralInfo: string | null;
  status: CreditStatus;
  rejectionReason: string | null;
  adminCreditScore: number;
  assignedCreditLimit: number;
  /** May buy with cheque plans (absent on older payloads = allowed). */
  allowCheque?: boolean;
  /** May buy without a cheque: weekly and day-based plans. */
  allowWeekly?: boolean;
  internalNotes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreditChequeDTO {
  id: number;
  userId: number;
  creditApplicationId: number | null;
  orderId: number | null;
  chequeNumber: string;
  bankName: string;
  accountHolder: string;
  amount: number;
  dueDate: string;
  status: ChequeStatus;
  imageUrl: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChequeNotificationDTO {
  id: string;
  type: 'due_soon' | 'due_today' | 'overdue' | 'bounced' | 'general';
  title: string;
  message: string;
  daysLeft: number;
  chequeNumber: string;
  amount: number;
  dueDate: string;
  severity: 'info' | 'warning' | 'danger';
}

export interface CreditChequeInstallmentDTO {
  index: number;
  amount: number;
  dueDate: string;
  dueLabel: string;
  registered: boolean;
}

export interface InstallmentReceiptDTO {
  id: number;
  orderId: number;
  userId: number;
  installmentIndex: number;
  amount: number;
  dueDate: string;
  receiptUrl: string;
  trackingCode: string | null;
  note: string | null;
  status: InstallmentReceiptStatus;
  rejectionReason: string | null;
  submittedAt: string;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InstallmentScheduleDTO {
  index: number;
  amount: number;
  dueDate: string;
  dueLabel: string;
  isDue: boolean;
  isOverdue: boolean;
  receipt: InstallmentReceiptDTO | null;
}

export interface InstallmentOrderDTO {
  orderId: number;
  orderCode: string;
  planLabel: string;
  planKind: 'cheque' | 'daily';
  createdAt: string;
  schedule: InstallmentScheduleDTO[];
}

export interface CreditChequeOrderDTO {
  orderId: number;
  orderCode: string;
  createdAt: string;
  submissionDeadline: string;
  canSubmitNextCheque: boolean;
  blockedReason: string | null;
  schedule: CreditChequeInstallmentDTO[];
  nextInstallment: CreditChequeInstallmentDTO | null;
}

export interface CreditReportPageDTO {
  page: number;
  rows: string[];
  tokens: Array<{ text: string; x: number; y: number; width: number; height: number }>;
}

export interface CreditReportDataDTO {
  provider: 'ics24';
  reportNumber: string | null;
  reportDate: string | null;
  identity: {
    nationalId: string | null;
    fullName: string | null;
    fatherName: string | null;
    birthDate: string | null;
    gender: string | null;
    maritalStatus: string | null;
    birthPlace: string | null;
    mobile: string | null;
  };
  score: number | null;
  riskGrade: string | null;
  riskLevel: string | null;
  goodPayerProbability: { min: number; max: number } | null;
  inquiryCounts: { oneMonth: number | null; oneYear: number | null };
  bouncedChequeCount: number | null;
  negativeReasons: Array<{ code: string; description: string }>;
  taxStatuses: Array<{ year: string; status: string }>;
  pages: CreditReportPageDTO[];
  warnings: string[];
  confidence: number;
}

export interface CreditReportSnapshotDTO {
  id: number;
  userId: number;
  creditApplicationId: number | null;
  fileUrl: string;
  originalName: string;
  reportNumber: string | null;
  reportDate: string | null;
  extractedNationalId: string | null;
  extractedFullName: string | null;
  extractedMobile: string | null;
  score: number | null;
  riskGrade: string | null;
  riskLevel: string | null;
  goodPayerMinPercent: number | null;
  goodPayerMaxPercent: number | null;
  bouncedChequeCount: number | null;
  extractionStatus: 'parsed' | 'needs_review' | 'failed';
  confidence: number;
  warnings: string[];
  data: CreditReportDataDTO;
  expiresAt: string;
  isExpired: boolean;
  createdAt: string;
}

export interface CreditDashboardDTO {
  application: CreditApplicationDTO | null;
  totalCreditLimit: number;
  usedCredit: number;
  remainingCredit: number;
  cheques: CreditChequeDTO[];
  chequeOrders: CreditChequeOrderDTO[];
  installmentOrders: InstallmentOrderDTO[];
  notifications: ChequeNotificationDTO[];
  creditReports: CreditReportSnapshotDTO[];
  currentCreditReport: CreditReportSnapshotDTO | null;
  creditReportRequired: boolean;
  /** The phone cheque plan: this customer's limit and term, and their orders on it. */
  chequePlan?: ChequePlanDashboardDTO;
}

export interface ChequePlanOrderDTO {
  orderId: number;
  orderCode: string;
  orderStatus: OrderStatus;
  createdAt: string;
  total: number;
  principal: number;
  cashExcess: number;
  fee: number;
  feePercentDaily: number;
  days: number;
  /** Cash part plus fee, paid with the order. */
  upfront: number;
  issueDate: string;
  dueDate: string;
  dueLabel: string;
  readiness: ChequePlanReadiness;
  /** What the order still needs before it is final. */
  missing: string[];
  cheque: { id: number; number: string; bank: string; holder: string; status: ChequeStatus; imageUrl: string | null } | null;
  contract: { version: string; lines: string[]; signedAt: string | null };
  released: boolean;
}

export interface ChequePlanDashboardDTO {
  enabled: boolean;
  limit: number;
  days: number;
  /** Why the customer cannot place a new order on the plan now, or null. */
  refusal: string | null;
  orders: ChequePlanOrderDTO[];
}

/** The staff view of the same order. */
export interface AdminChequePlanOrderDTO extends ChequePlanOrderDTO {
  customerName: string;
  storeName: string | null;
  phone: string;
  paymentStatus: OrderDTO['paymentStatus'];
  signatureEvidence: string | null;
  upfrontPaidAt: string | null;
  upfrontMethod: string | null;
  upfrontReference: string | null;
  assignment: { at: string; bank: string | null; netFunded: number | null } | null;
  estimatedBankCost: number;
  lateDays: number;
  estimatedLateCharge: number | null;
  entries: Array<{ id: number; kind: string; amount: number; occurredAt: string; document: string | null; note: string | null }>;
  issues: string[];
}

export interface AdminChequePlanCustomerDTO {
  userId: number;
  name: string;
  phone: string;
  storeName: string | null;
  creditApproved: boolean;
  profile: { creditLimit: number; allowedDays: number; blocked: boolean; note: string | null } | null;
  used: number;
  openOrderCode: string | null;
}

export type PaymentHealthClassification = 'good' | 'attention' | 'bad';

export interface CustomerPaymentHealthDTO {
  userId: number;
  userName: string;
  userPhone: string;
  userStoreName: string;
  totalInstallments: number;
  approvedOnTime: number;
  approvedLate: number;
  overdueWithoutReceipt: number;
  pendingReceipts: number;
  rejectedReceipts: number;
  bouncedCheques: number;
  score: number;
  classification: PaymentHealthClassification;
  lastDueDate: string | null;
}

export interface PaymentHealthDashboardDTO {
  summary: {
    totalCustomers: number;
    good: number;
    attention: number;
    bad: number;
    pendingReceipts: number;
    overdueWithoutReceipt: number;
  };
  customers: CustomerPaymentHealthDTO[];
  receipts: Array<InstallmentReceiptDTO & {
    orderCode: string;
    userName: string;
    userPhone: string;
    userStoreName: string;
  }>;
}

export interface PaymentMethodConfig {
  id: string;
  label: string;
  desc: string;
  enabled: boolean;
  type: 'online' | 'manual' | 'credit' | 'cheque' | 'wallet' | 'custom';
  instructions?: string;
  minAmount?: number;
  maxAmount?: number;
  sortOrder?: number;
}



