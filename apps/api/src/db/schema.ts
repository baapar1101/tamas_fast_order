import { relations, sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';
import type { LoyaltyOrderSnapshot, PaymentPlanQuote, ProductAttribute } from '@tamas/shared';

/* ------------------------------------------------------------------ *
 * Shared column bundles
 *
 * Every table the Google Sheet mirrors carries the same three columns:
 *   updatedAt     — drives last-write-wins against the sheet's own column
 *   sheetHash     — hash of the row as it last left/entered the sheet, so an
 *                   untouched row is never rewritten
 *   sheetSyncedAt — when this row and the sheet last agreed
 * ------------------------------------------------------------------ */

const syncColumns = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  sheetHash: varchar('sheet_hash', { length: 64 }),
  sheetSyncedAt: timestamp('sheet_synced_at', { withTimezone: true }),
};

export const productStatusEnum = pgEnum('product_status', ['active', 'inactive']);
export const userRoleEnum = pgEnum('user_role', ['customer', 'admin', 'operator']);
export const orderStatusEnum = pgEnum('order_status', [
  'new',
  'confirmed',
  'preparing',
  'shipped',
  'delivered',
  'cancelled',
]);
export const paymentStatusEnum = pgEnum('payment_status', ['paid', 'unpaid', 'pending']);
export const warehouseEnum = pgEnum('warehouse', ['kerman', 'tehran', 'site']);
export const inventoryReservationStatusEnum = pgEnum('inventory_reservation_status', [
  'reserved',
  'committed',
  'released',
]);
export const uploadKindEnum = pgEnum('upload_kind', [
  'product',
  'brand',
  'category',
  'slide',
  'certificate',
  'other',
]);
export const syncSideEnum = pgEnum('sync_side', ['db', 'sheet']);
export const paymentGatewayEnum = pgEnum('payment_gateway', ['zarinpal', 'mellat', 'saman', 'pasargad', 'card_to_card', 'aqayepardakht', 'wallet']);
export const paymentTransactionStatusEnum = pgEnum('payment_transaction_status', ['pending', 'success', 'failed']);
export const walletDirectionEnum = pgEnum('wallet_direction', ['credit', 'debit']);
export const walletTransactionTypeEnum = pgEnum('wallet_transaction_type', ['deposit', 'purchase', 'refund', 'adjustment', 'withdrawal']);
export const commentStatusEnum = pgEnum('comment_status', ['pending', 'approved', 'rejected']);
export const creditStatusEnum = pgEnum('credit_status', ['pending', 'reviewing', 'active', 'action_required']);
export const chequeStatusEnum = pgEnum('cheque_status', ['pending', 'passed', 'bounced', 'returned']);
export const installmentReceiptStatusEnum = pgEnum('installment_receipt_status', ['pending', 'approved', 'rejected']);
export const creditReportExtractionStatusEnum = pgEnum('credit_report_extraction_status', ['parsed', 'needs_review', 'failed']);
export const crmSyncEntityEnum = pgEnum('crm_sync_entity', ['order', 'product', 'person', 'chat_message']);
export const crmSyncActionEnum = pgEnum('crm_sync_action', ['create', 'update', 'delete', 'sync']);
export const crmSyncStatusEnum = pgEnum('crm_sync_status', ['success', 'error', 'pending', 'skipped']);
export const discountKindEnum = pgEnum('discount_kind', ['percent', 'fixed', 'free_shipping']);
export const paymentInstructionStatusEnum = pgEnum('payment_instruction_status', ['pending', 'sent']);

/* ------------------------------------------------------------------ *
 * Credit Applications & Cheques
 * ------------------------------------------------------------------ */

export const creditApplications = pgTable(
  'credit_applications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    nationalId: varchar('national_id', { length: 20 }).notNull(),
    businessType: varchar('business_type', { length: 100 }).notNull(),
    nationalCardUrl: text('national_card_url').notNull(),
    businessDocsUrl: text('business_docs_url').notNull(),
    checkImageUrl: text('check_image_url').notNull(),
    bankStatementUrl: text('bank_statement_url'),
    referralInfo: text('referral_info'),
    status: creditStatusEnum('status').notNull().default('pending'),
    rejectionReason: text('rejection_reason'),
    adminCreditScore: integer('admin_credit_score').notNull().default(0),
    assignedCreditLimit: bigint('assigned_credit_limit', { mode: 'number' }).notNull().default(0),
    internalNotes: text('internal_notes'),
    /** May buy with cheque plans. */
    allowCheque: boolean('allow_cheque').notNull().default(true),
    /** May buy without a cheque: weekly and day-based plans. */
    allowWeekly: boolean('allow_weekly').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('credit_applications_user_idx').on(t.userId),
    index('credit_applications_status_idx').on(t.status),
  ],
);

export const creditApplicationsRelations = relations(creditApplications, ({ one }) => ({
  user: one(users, { fields: [creditApplications.userId], references: [users.id] }),
}));

export const creditReportSnapshots = pgTable(
  'credit_report_snapshots',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    creditApplicationId: integer('credit_application_id').references(() => creditApplications.id, { onDelete: 'set null' }),
    fileUrl: text('file_url').notNull(),
    originalName: varchar('original_name', { length: 400 }).notNull().default(''),
    reportNumber: varchar('report_number', { length: 80 }),
    reportDate: varchar('report_date', { length: 40 }),
    extractedNationalId: varchar('extracted_national_id', { length: 20 }),
    extractedFullName: varchar('extracted_full_name', { length: 240 }),
    extractedMobile: varchar('extracted_mobile', { length: 20 }),
    score: integer('score'),
    riskGrade: varchar('risk_grade', { length: 20 }),
    riskLevel: varchar('risk_level', { length: 80 }),
    goodPayerMinBasisPoints: integer('good_payer_min_basis_points'),
    goodPayerMaxBasisPoints: integer('good_payer_max_basis_points'),
    bouncedChequeCount: integer('bounced_cheque_count'),
    extractionStatus: creditReportExtractionStatusEnum('extraction_status').notNull().default('parsed'),
    extractionVersion: integer('extraction_version').notNull().default(1),
    confidence: integer('confidence').notNull().default(0),
    warnings: jsonb('warnings').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('credit_report_snapshots_user_idx').on(t.userId),
    index('credit_report_snapshots_application_idx').on(t.creditApplicationId),
    index('credit_report_snapshots_expires_idx').on(t.expiresAt),
    index('credit_report_snapshots_report_user_idx').on(t.userId, t.reportNumber),
  ],
);

export const creditReportSnapshotsRelations = relations(creditReportSnapshots, ({ one }) => ({
  user: one(users, { fields: [creditReportSnapshots.userId], references: [users.id] }),
  creditApplication: one(creditApplications, { fields: [creditReportSnapshots.creditApplicationId], references: [creditApplications.id] }),
}));

export const creditCheques = pgTable(
  'credit_cheques',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    creditApplicationId: integer('credit_application_id')
      .references(() => creditApplications.id, { onDelete: 'set null' }),
    orderId: integer('order_id')
      .references(() => orders.id, { onDelete: 'set null' }),
    /** Set when the cheque settles a consolidated reservation basket instead of one order. */
    settlementGroupId: integer('settlement_group_id')
      .references((): AnyPgColumn => settlementGroups.id, { onDelete: 'set null' }),
    chequeNumber: varchar('cheque_number', { length: 80 }).notNull(),
    bankName: varchar('bank_name', { length: 120 }).notNull(),
    accountHolder: varchar('account_holder', { length: 160 }).notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    dueDate: varchar('due_date', { length: 30 }).notNull(),
    status: chequeStatusEnum('status').notNull().default('pending'),
    imageUrl: text('image_url'),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('credit_cheques_user_idx').on(t.userId),
    index('credit_cheques_status_idx').on(t.status),
    index('credit_cheques_due_date_idx').on(t.dueDate),
  ],
);

export const creditChequesRelations = relations(creditCheques, ({ one }) => ({
  user: one(users, { fields: [creditCheques.userId], references: [users.id] }),
  creditApplication: one(creditApplications, { fields: [creditCheques.creditApplicationId], references: [creditApplications.id] }),
}));

export const installmentReceipts = pgTable(
  'installment_receipts',
  {
    id: serial('id').primaryKey(),
    orderId: integer('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    installmentIndex: integer('installment_index').notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    dueDate: varchar('due_date', { length: 30 }).notNull(),
    receiptUrl: text('receipt_url').notNull(),
    trackingCode: varchar('tracking_code', { length: 120 }),
    note: text('note'),
    status: installmentReceiptStatusEnum('status').notNull().default('pending'),
    rejectionReason: text('rejection_reason'),
    submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewedBy: integer('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('installment_receipts_order_installment_key').on(t.orderId, t.installmentIndex),
    index('installment_receipts_user_idx').on(t.userId),
    index('installment_receipts_status_idx').on(t.status),
    index('installment_receipts_due_date_idx').on(t.dueDate),
  ],
);

export const installmentReminderDeliveries = pgTable(
  'installment_reminder_deliveries',
  {
    id: serial('id').primaryKey(),
    orderId: integer('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    installmentIndex: integer('installment_index').notNull(),
    reminderDate: varchar('reminder_date', { length: 10 }).notNull(),
    reminderSlot: integer('reminder_slot').notNull(),
    deliveredChannels: jsonb('delivered_channels').$type<{ telegram: boolean; bale: boolean; sms: boolean }>().notNull().default(sql`'{"telegram":false,"bale":false,"sms":false}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('installment_reminders_daily_slot_key').on(t.userId, t.reminderDate, t.reminderSlot),
    index('installment_reminders_user_idx').on(t.userId),
    index('installment_reminders_date_idx').on(t.reminderDate),
  ],
);


/* ------------------------------------------------------------------ *
 * Warehouses & Attributes
 * ------------------------------------------------------------------ */

export const warehouses = pgTable(
  'warehouses',
  {
    id: serial('id').primaryKey(),
    code: varchar('code', { length: 80 }).notNull(),
    name: varchar('name', { length: 160 }).notNull(),
    isActive: boolean('is_active').notNull().default(true),
    ...syncColumns,
  },
  (t) => [uniqueIndex('warehouses_code_key').on(t.code)],
);

export const attributes = pgTable(
  'attributes',
  {
    id: serial('id').primaryKey(),
    name: varchar('name', { length: 160 }).notNull(),
    type: varchar('type', { length: 20 }).notNull().default('text'),
    options: jsonb('options').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    ...syncColumns,
  },
  (t) => [uniqueIndex('attributes_name_key').on(t.name)],
);

/* ------------------------------------------------------------------ *
 * Taxonomy
 * ------------------------------------------------------------------ */

export const brands = pgTable(
  'brands',
  {
    id: serial('id').primaryKey(),
    name: varchar('name', { length: 160 }).notNull(),
    faName: varchar('fa_name', { length: 160 }).notNull().default(''),
    iconUrl: varchar('icon_url', { length: 1000 }),
    sortOrder: integer('sort_order').notNull().default(0),
    ...syncColumns,
  },
  (t) => [uniqueIndex('brands_name_key').on(t.name)],
);

export const categories = pgTable(
  'categories',
  {
    id: serial('id').primaryKey(),
    name: varchar('name', { length: 160 }).notNull(),
    faName: varchar('fa_name', { length: 160 }).notNull().default(''),
    iconUrl: varchar('icon_url', { length: 1000 }),
    sortOrder: integer('sort_order').notNull().default(0),
    ...syncColumns,
  },
  (t) => [uniqueIndex('categories_name_key').on(t.name)],
);

/**
 * The legacy sheet kept a comma-separated `Brand` column on each category row.
 * Modelled properly here and serialised back to that shape on push.
 */
export const categoryBrands = pgTable(
  'category_brands',
  {
    categoryId: integer('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade' }),
    brandId: integer('brand_id')
      .notNull()
      .references(() => brands.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.categoryId, t.brandId] })],
);

export const colors = pgTable(
  'colors',
  {
    id: serial('id').primaryKey(),
    code: varchar('code', { length: 32 }).notNull(),
    name: varchar('name', { length: 160 }),
    faName: varchar('fa_name', { length: 160 }),
    ...syncColumns,
  },
  (t) => [uniqueIndex('colors_code_key').on(t.code)],
);

/* ------------------------------------------------------------------ *
 * Products
 * ------------------------------------------------------------------ */

export const products = pgTable(
  'products',
  {
    id: serial('id').primaryKey(),
    /** Natural key shared with the sheet — one row per colour variant. */
    productId: varchar('product_id', { length: 80 }).notNull(),
    sku: varchar('sku', { length: 80 }),
    title: varchar('title', { length: 400 }).notNull(),
    model: varchar('model', { length: 400 }),
    parentProductId: varchar('parent_product_id', { length: 80 }),
    categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' }),
    brandId: integer('brand_id').references(() => brands.id, { onDelete: 'set null' }),
    color: varchar('color', { length: 160 }),
    colorEn: varchar('color_en', { length: 160 }),
    colorCode: varchar('color_code', { length: 32 }),
    price: bigint('price', { mode: 'number' }).notNull().default(0),
    /** Latest unit acquisition cost, used for inventory valuation and profit snapshots. */
    costPrice: bigint('cost_price', { mode: 'number' }).notNull().default(0),
    oldPrice: bigint('old_price', { mode: 'number' }),
    discount: integer('discount').notNull().default(0),
    stock: integer('stock').notNull().default(0),
    kermanStock: integer('kerman_stock').notNull().default(0),
    tehranStock: integer('tehran_stock').notNull().default(0),
    otherStocks: jsonb('other_stocks').$type<Record<string, number>>().notNull().default(sql`'{}'::jsonb`),
    warranty: varchar('warranty', { length: 300 }),
    sellType: varchar('sell_type', { length: 200 }),
    seller: varchar('seller', { length: 200 }),
    promotion: boolean('promotion').notNull().default(false),
    /** Points campaign: points earned per unit bought (0 = not in the campaign). */
    campaignPoints: integer('campaign_points').notNull().default(0),
    status: productStatusEnum('status').notNull().default('active'),
    subTitle: varchar('sub_title', { length: 400 }),
    description: text('description'),
    keywords: varchar('keywords', { length: 500 }),
    slug: varchar('slug', { length: 200 }),
    ribbon: varchar('ribbon', { length: 50 }),
    type: varchar('type', { length: 50 }).notNull().default('physical'),
    weight: integer('weight').notNull().default(0),
    dimensions: varchar('dimensions', { length: 100 }),
    tracking: boolean('tracking').notNull().default(true),
    imageUrl: varchar('image_url', { length: 1000 }),
    gallery: jsonb('gallery').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    attributes: jsonb('attributes').$type<ProductAttribute[]>().notNull().default(sql`'[]'::jsonb`),
    /** Imported editorial rating, normalized to the storefront's 0–5 scale. */
    rating: integer('rating'),
    ratingCount: integer('rating_count').notNull().default(0),
    externalDataUpdatedAt: timestamp('external_data_updated_at', { withTimezone: true }),
    bundleItems: jsonb('bundle_items').$type<{ productId: string, qty: number }[]>().notNull().default(sql`'[]'::jsonb`),
    digikalaLink: varchar('digikala_link', { length: 1000 }),
    targetSiteUrl: varchar('target_site_url', { length: 1000 }),
    sortOrder: integer('sort_order').notNull().default(0),
    /** Lowercased haystack (title + model + brand + colour + sku) for fast ILIKE search. */
    searchText: text('search_text').notNull().default(''),
    ...syncColumns,
  },
  (t) => [
    uniqueIndex('products_product_id_key').on(t.productId),
    index('products_category_idx').on(t.categoryId),
    index('products_brand_idx').on(t.brandId),
    index('products_parent_idx').on(t.parentProductId),
    index('products_title_idx').on(t.title),
    index('products_status_idx').on(t.status),
    index('products_promotion_idx').on(t.promotion),
    index('products_updated_idx').on(t.updatedAt),
    index('products_search_idx').using('gin', sql`${t.searchText} gin_trgm_ops`),
  ],
);

/** Supplier/competitor websites that admins may attach to products for stock and price monitoring. */
export const trackingSites = pgTable(
  'tracking_sites',
  {
    id: serial('id').primaryKey(),
    name: varchar('name', { length: 160 }).notNull(),
    baseUrl: varchar('base_url', { length: 1000 }),
    priceUnit: varchar('price_unit', { length: 10 }).notNull().default('toman'),
    isActive: boolean('is_active').notNull().default(true),
    /** Last try at reading the site's whole catalogue, and the last one that worked. */
    lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
    lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
    lastError: varchar('last_error', { length: 1000 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('tracking_sites_name_key').on(t.name)],
);

/** One colour of one product in a tracked site's catalogue, as last read. */
export const trackingSiteItems = pgTable('tracking_site_items', {
  id: serial('id').primaryKey(),
  siteId: integer('site_id').notNull().references(() => trackingSites.id, { onDelete: 'cascade' }),
  /** Stable identity within the site: the product page plus the colour. */
  itemKey: varchar('item_key', { length: 400 }).notNull(),
  productKey: varchar('product_key', { length: 300 }).notNull(),
  url: varchar('url', { length: 1000 }).notNull(),
  title: varchar('title', { length: 500 }).notNull(),
  colorLabels: jsonb('color_labels').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  /** Toman; null when the site shows no price. */
  price: bigint('price', { mode: 'number' }),
  quantity: integer('quantity').notNull().default(0),
  inStock: boolean('in_stock').notNull().default(false),
  firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  /** Set while the item is absent from the site's catalogue. */
  missingSince: timestamp('missing_since', { withTimezone: true }),
}, (t) => [uniqueIndex('tracking_site_items_key').on(t.siteId, t.itemKey)]);

/** Every change of a tracked item's price or availability. */
export const trackingPricePoints = pgTable('tracking_price_points', {
  id: serial('id').primaryKey(),
  itemId: integer('item_id').notNull().references(() => trackingSiteItems.id, { onDelete: 'cascade' }),
  price: bigint('price', { mode: 'number' }),
  inStock: boolean('in_stock').notNull(),
  observedAt: timestamp('observed_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('tracking_price_points_item_idx').on(t.itemId, t.observedAt)]);

export const productTrackingLinks = pgTable(
  'product_tracking_links',
  {
    id: serial('id').primaryKey(),
    productDbId: integer('product_db_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
    siteId: integer('site_id').notNull().references(() => trackingSites.id, { onDelete: 'cascade' }),
    url: varchar('url', { length: 1000 }).notNull(),
    lastPrice: bigint('last_price', { mode: 'number' }),
    inStock: boolean('in_stock'),
    quantity: integer('quantity').notNull().default(0),
    statusText: varchar('status_text', { length: 500 }),
    lastError: varchar('last_error', { length: 1000 }),
    verifiedVariantKey: text('verified_variant_key'),
    /** The exact colour this link reads; null until it is matched. */
    itemId: integer('item_id').references(() => trackingSiteItems.id, { onDelete: 'set null' }),
    /** link: a person typed the address | auto: rules | ai: rules left it open, the AI chose | confirmed: a person confirmed it. */
    matchSource: varchar('match_source', { length: 12 }).notNull().default('link'),
    matchConfidence: integer('match_confidence'),
    matchReason: varchar('match_reason', { length: 500 }),
    /** Whether this link may set our phone price and Tehran stock; matches found by the system start as watch-only. */
    drivesPrice: boolean('drives_price').notNull().default(true),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('product_tracking_links_product_site_key').on(t.productDbId, t.siteId),
    index('product_tracking_links_product_idx').on(t.productDbId),
    index('product_tracking_links_site_idx').on(t.siteId),
  ],
);

/** A person's answer about one of our products and one site item. Never overwritten by the matcher. */
export const trackingMatchDecisions = pgTable('tracking_match_decisions', {
  id: serial('id').primaryKey(),
  productDbId: integer('product_db_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  itemId: integer('item_id').notNull().references(() => trackingSiteItems.id, { onDelete: 'cascade' }),
  /** confirmed | rejected */
  decision: varchar('decision', { length: 12 }).notNull(),
  decidedBy: integer('decided_by').references(() => users.id, { onDelete: 'set null' }),
  decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex('tracking_match_decisions_key').on(t.productDbId, t.itemId)]);

/** Possible matches waiting for a person; rebuilt on every matching pass. */
export const trackingMatchSuggestions = pgTable('tracking_match_suggestions', {
  id: serial('id').primaryKey(),
  productDbId: integer('product_db_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  siteId: integer('site_id').notNull().references(() => trackingSites.id, { onDelete: 'cascade' }),
  itemId: integer('item_id').notNull().references(() => trackingSiteItems.id, { onDelete: 'cascade' }),
  confidence: integer('confidence').notNull(),
  reason: varchar('reason', { length: 500 }).notNull(),
  /** What the AI said about this candidate, when it was asked. */
  aiConfidence: integer('ai_confidence'),
  aiReason: varchar('ai_reason', { length: 500 }),
}, (t) => [uniqueIndex('tracking_match_suggestions_key').on(t.productDbId, t.itemId)]);

/** AI answers by question, so the same question is never paid for twice. */
export const trackingAiVerdicts = pgTable('tracking_ai_verdicts', {
  key: varchar('key', { length: 64 }).primaryKey(),
  /** Item key of the chosen candidate; null when the AI says none fits. */
  choice: varchar('choice', { length: 400 }),
  confidence: integer('confidence').notNull(),
  reason: varchar('reason', { length: 500 }).notNull().default(''),
  model: varchar('model', { length: 120 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/* ------------------------------------------------------------------ *
 * Access Groups & Permissions
 * ------------------------------------------------------------------ */

export const accessGroups = pgTable(
  'access_groups',
  {
    id: serial('id').primaryKey(),
    name: varchar('name', { length: 160 }).notNull(),
    permissions: jsonb('permissions').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('access_groups_name_key').on(t.name)],
);

/* ------------------------------------------------------------------ *
 * Users, OTP and sessions
 * ------------------------------------------------------------------ */

export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    phone: varchar('phone', { length: 15 }).notNull(),
    name: varchar('name', { length: 120 }).notNull().default(''),
    lastName: varchar('last_name', { length: 120 }).notNull().default(''),
    storeName: varchar('store_name', { length: 200 }).notNull().default(''),
    landline: varchar('landline', { length: 40 }).notNull().default(''),
    address: text('address').notNull().default(''),
    postalCode: varchar('postal_code', { length: 20 }).notNull().default(''),
    certificateFileUrl: varchar('certificate_file_url', { length: 1000 }).notNull().default(''),
    activity: varchar('activity', { length: 120 }).notNull().default(''),
    pageWebsite: varchar('page_website', { length: 255 }).notNull().default(''),
    nationalCode: varchar('national_code', { length: 20 }).notNull().default(''),
    birthDate: varchar('birth_date', { length: 20 }).notNull().default(''),
    fatherName: varchar('father_name', { length: 120 }).notNull().default(''),
    isVerifiedIdentity: boolean('is_verified_identity').notNull().default(false),
    isActive: boolean('is_active').notNull().default(false),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    role: userRoleEnum('role').notNull().default('customer'),
    accessGroupId: integer('access_group_id').references(() => accessGroups.id, { onDelete: 'set null' }),
    passwordHash: varchar('password_hash', { length: 255 }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    ...syncColumns,
  },
  (t) => [uniqueIndex('users_phone_key').on(t.phone), index('users_role_idx').on(t.role)],
);

/**
 * OTP now lives server-side. The legacy build verified the code in the browser
 * and then asked the backend for a session, which let anyone mint a session for
 * any number; the code never leaves this table in plaintext.
 */
export const otpCodes = pgTable(
  'otp_codes',
  {
    id: serial('id').primaryKey(),
    phone: varchar('phone', { length: 15 }).notNull(),
    codeHash: varchar('code_hash', { length: 64 }).notNull(),
    attempts: integer('attempts').notNull().default(0),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    requestIp: varchar('request_ip', { length: 64 }),
  },
  (t) => [index('otp_phone_idx').on(t.phone), index('otp_expires_idx').on(t.expiresAt)],
);

export const sessions = pgTable(
  'sessions',
  {
    id: serial('id').primaryKey(),
    /** Only the SHA-256 of the bearer token is stored. */
    tokenHash: varchar('token_hash', { length: 64 }).notNull(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    userAgent: varchar('user_agent', { length: 400 }),
    ip: varchar('ip', { length: 64 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex('sessions_token_key').on(t.tokenHash),
    index('sessions_user_idx').on(t.userId),
    index('sessions_expires_idx').on(t.expiresAt),
  ],
);

/* ------------------------------------------------------------------ *
 * Customer Telegram bot linking
 * ------------------------------------------------------------------ */

export const customerTelegramAccounts = pgTable(
  'customer_telegram_accounts',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    telegramUserId: varchar('telegram_user_id', { length: 32 }).notNull(),
    chatId: varchar('chat_id', { length: 32 }).notNull(),
    username: varchar('username', { length: 120 }),
    firstName: varchar('first_name', { length: 160 }),
    lastName: varchar('last_name', { length: 160 }),
    notificationsEnabled: boolean('notifications_enabled').notNull().default(true),
    notificationPreferences: jsonb('notification_preferences').$type<Record<string, boolean>>().notNull().default(sql`'{}'::jsonb`),
    linkedAt: timestamp('linked_at', { withTimezone: true }).notNull().defaultNow(),
    lastInteractionAt: timestamp('last_interaction_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('customer_telegram_accounts_user_key').on(t.userId),
    uniqueIndex('customer_telegram_accounts_telegram_user_key').on(t.telegramUserId),
    index('customer_telegram_accounts_chat_idx').on(t.chatId),
  ],
);

export const customerTelegramLinkTokens = pgTable(
  'customer_telegram_link_tokens',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: varchar('token_hash', { length: 64 }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('customer_telegram_link_tokens_hash_key').on(t.tokenHash),
    index('customer_telegram_link_tokens_user_idx').on(t.userId),
    index('customer_telegram_link_tokens_expires_idx').on(t.expiresAt),
  ],
);

/** Domestic customer-bot identity. Kept separate from Telegram so either service can be disconnected independently. */
export const customerBaleAccounts = pgTable(
  'customer_bale_accounts',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    baleUserId: varchar('bale_user_id', { length: 32 }).notNull(),
    chatId: varchar('chat_id', { length: 32 }).notNull(),
    username: varchar('username', { length: 120 }),
    firstName: varchar('first_name', { length: 160 }),
    lastName: varchar('last_name', { length: 160 }),
    notificationsEnabled: boolean('notifications_enabled').notNull().default(true),
    notificationPreferences: jsonb('notification_preferences').$type<Record<string, boolean>>().notNull().default(sql`'{}'::jsonb`),
    linkedAt: timestamp('linked_at', { withTimezone: true }).notNull().defaultNow(),
    lastInteractionAt: timestamp('last_interaction_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('customer_bale_accounts_user_key').on(t.userId),
    uniqueIndex('customer_bale_accounts_bale_user_key').on(t.baleUserId),
    index('customer_bale_accounts_chat_idx').on(t.chatId),
  ],
);

export const customerBaleLinkTokens = pgTable(
  'customer_bale_link_tokens',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: varchar('token_hash', { length: 64 }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('customer_bale_link_tokens_hash_key').on(t.tokenHash),
    index('customer_bale_link_tokens_user_idx').on(t.userId),
    index('customer_bale_link_tokens_expires_idx').on(t.expiresAt),
  ],
);

/**
 * Where a customer is in a multi-step bot conversation (OTP login, profile
 * questions, credit documents, checkout choices). Kept in the database so a
 * redeploy in the middle of a conversation does not lose uploaded documents.
 * One row per bot user; expired rows are treated as empty.
 */
export const customerBotSessions = pgTable(
  'customer_bot_sessions',
  {
    id: serial('id').primaryKey(),
    platform: varchar('platform', { length: 16 }).notNull(),
    botUserId: varchar('bot_user_id', { length: 32 }).notNull(),
    chatId: varchar('chat_id', { length: 32 }).notNull(),
    state: jsonb('state').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('customer_bot_sessions_user_key').on(t.platform, t.botUserId),
    index('customer_bot_sessions_expires_idx').on(t.expiresAt),
  ],
);

export const discountCodes = pgTable(
  'discount_codes',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    code: varchar('code', { length: 40 }).notNull(),
    kind: discountKindEnum('kind').notNull(),
    value: bigint('value', { mode: 'number' }).notNull().default(0),
    firstOrderOnly: boolean('first_order_only').notNull().default(false),
    minOrderAmount: bigint('min_order_amount', { mode: 'number' }).notNull().default(0),
    maxDiscountAmount: bigint('max_discount_amount', { mode: 'number' }),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    isActive: boolean('is_active').notNull().default(true),
    usageLimit: integer('usage_limit').notNull().default(1),
    usedCount: integer('used_count').notNull().default(0),
    createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('discount_codes_code_key').on(t.code),
    index('discount_codes_user_idx').on(t.userId),
    index('discount_codes_active_idx').on(t.isActive),
  ],
);

/* ------------------------------------------------------------------ *
 * Orders
 * ------------------------------------------------------------------ */

export const orders = pgTable(
  'orders',
  {
    id: serial('id').primaryKey(),
    orderCode: varchar('order_code', { length: 40 }).notNull(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    customerName: varchar('customer_name', { length: 300 }).notNull(),
    phone: varchar('phone', { length: 15 }).notNull(),
    storeName: varchar('store_name', { length: 200 }),
    address: text('address').notNull().default(''),
    /** Sum of catalogue line prices before payment discounts or service fees. */
    subtotal: bigint('subtotal', { mode: 'number' }).notNull().default(0),
    total: bigint('total', { mode: 'number' }).notNull().default(0),
    quantity: integer('quantity').notNull().default(1),
    status: orderStatusEnum('status').notNull().default('new'),
    paymentStatus: paymentStatusEnum('payment_status').notNull().default('unpaid'),
    campaignQualifiedAt: timestamp('campaign_qualified_at', { withTimezone: true }),
    paymentMethod: varchar('payment_method', { length: 100 }),
    /** Snapshot of the selected payment rule. Accounting may confirm and correct the installment schedule. */
    paymentPlan: jsonb('payment_plan').$type<PaymentPlanQuote>(),
    discountCode: varchar('discount_code', { length: 40 }),
    discountAmount: bigint('discount_amount', { mode: 'number' }).notNull().default(0),
    freeShipping: boolean('free_shipping').notNull().default(false),
    /** The customer-club benefits the order was placed with; later edits keep to them. */
    club: jsonb('club').$type<LoyaltyOrderSnapshot>(),
    note: text('note'),
    /** Unpaid invoices are cancelled at this time unless the customer takes a payment step (cleared then). */
    /** No longer used: invoices have no payment deadline. Kept until every running copy has stopped reading it. */
    paymentDueAt: timestamp('payment_due_at', { withTimezone: true }),
    /** When staff last corrected the order (items, prices, payment); the customer sees it as the final invoice. */
    editedAt: timestamp('edited_at', { withTimezone: true }),
    acquisitionSource: varchar('acquisition_source', { length: 120 }),
    acquisitionMedium: varchar('acquisition_medium', { length: 120 }),
    acquisitionCampaign: varchar('acquisition_campaign', { length: 200 }),
    acquisitionReferrer: text('acquisition_referrer'),
    acquisitionLandingPage: text('acquisition_landing_page'),
    ...syncColumns,
  },
  (t) => [
    uniqueIndex('orders_code_key').on(t.orderCode),
    index('orders_user_idx').on(t.userId),
    index('orders_status_idx').on(t.status),
    index('orders_created_idx').on(t.createdAt),
    index('orders_acquisition_source_idx').on(t.acquisitionSource),
    index('orders_payment_due_idx').on(t.paymentDueAt).where(sql`${t.paymentDueAt} IS NOT NULL`),
  ],
);

export const discountRedemptions = pgTable(
  'discount_redemptions',
  {
    id: serial('id').primaryKey(),
    discountCodeId: integer('discount_code_id').notNull().references(() => discountCodes.id, { onDelete: 'restrict' }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    orderId: integer('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
    discountAmount: bigint('discount_amount', { mode: 'number' }).notNull().default(0),
    freeShipping: boolean('free_shipping').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('discount_redemptions_order_key').on(t.orderId),
    index('discount_redemptions_code_idx').on(t.discountCodeId),
    index('discount_redemptions_user_idx').on(t.userId),
  ],
);

export const orderPaymentInstructions = pgTable(
  'order_payment_instructions',
  {
    id: serial('id').primaryKey(),
    orderId: integer('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
    status: paymentInstructionStatusEnum('status').notNull().default('pending'),
    accountId: varchar('account_id', { length: 80 }),
    instructions: text('instructions'),
    channels: jsonb('channels').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    sentBy: integer('sent_by').references(() => users.id, { onDelete: 'set null' }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('order_payment_instructions_order_key').on(t.orderId), index('order_payment_instructions_status_idx').on(t.status)],
);

export const orderItems = pgTable(
  'order_items',
  {
    id: serial('id').primaryKey(),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    productId: varchar('product_id', { length: 80 }).notNull(),
    sku: varchar('sku', { length: 80 }),
    title: varchar('title', { length: 400 }).notNull(),
    color: varchar('color', { length: 160 }),
    /** Price is frozen at checkout so later catalogue edits cannot rewrite history. */
    price: bigint('price', { mode: 'number' }).notNull().default(0),
    /** Acquisition cost frozen at checkout for auditable historical profit. */
    costPrice: bigint('cost_price', { mode: 'number' }).notNull().default(0),
    qty: integer('qty').notNull().default(1),
    warehouse: warehouseEnum('warehouse').notNull().default('kerman'),
    /** Campaign points per unit, frozen at checkout (0 outside a running campaign). */
    campaignPoints: integer('campaign_points').notNull().default(0),
    yaldaNonMobile: boolean('yalda_non_mobile').notNull().default(false),
  },
  (t) => [index('order_items_order_idx').on(t.orderId)],
);

/**
 * Exact physical units held for an order. Bundle rows point at their real
 * component products, so releasing an order never depends on a bundle's
 * current (and possibly edited) composition.
 */
export const inventoryReservations = pgTable(
  'inventory_reservations',
  {
    id: serial('id').primaryKey(),
    orderId: integer('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    productId: integer('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    warehouse: warehouseEnum('warehouse').notNull(),
    quantity: integer('quantity').notNull(),
    status: inventoryReservationStatusEnum('status').notNull().default('reserved'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    committedAt: timestamp('committed_at', { withTimezone: true }),
    releasedAt: timestamp('released_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('inventory_reservations_order_product_warehouse_key').on(t.orderId, t.productId, t.warehouse),
    index('inventory_reservations_order_status_idx').on(t.orderId, t.status),
    index('inventory_reservations_product_status_idx').on(t.productId, t.status),
  ],
);

/* ------------------------------------------------------------------ *
 * Wallets — the account is a cached balance; the immutable ledger is
 * the source of truth. Every mutation is performed while row-locked.
 * ------------------------------------------------------------------ */

export const walletAccounts = pgTable(
  'wallet_accounts',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    balance: bigint('balance', { mode: 'number' }).notNull().default(0),
    lifetimeCredit: bigint('lifetime_credit', { mode: 'number' }).notNull().default(0),
    lifetimeDebit: bigint('lifetime_debit', { mode: 'number' }).notNull().default(0),
    isFrozen: boolean('is_frozen').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('wallet_accounts_user_key').on(t.userId), index('wallet_accounts_balance_idx').on(t.balance)],
);

export const walletTransactions = pgTable(
  'wallet_transactions',
  {
    id: serial('id').primaryKey(),
    walletId: integer('wallet_id').notNull().references(() => walletAccounts.id, { onDelete: 'cascade' }),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    orderId: integer('order_id').references(() => orders.id, { onDelete: 'set null' }),
    direction: walletDirectionEnum('direction').notNull(),
    type: walletTransactionTypeEnum('type').notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    balanceAfter: bigint('balance_after', { mode: 'number' }).notNull(),
    description: text('description').notNull(),
    reference: varchar('reference', { length: 200 }),
    idempotencyKey: varchar('idempotency_key', { length: 200 }).notNull(),
    createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('wallet_transactions_idempotency_key').on(t.idempotencyKey),
    index('wallet_transactions_user_created_idx').on(t.userId, t.createdAt),
    index('wallet_transactions_order_idx').on(t.orderId),
  ],
);

export const yaldaWalletCredits = pgTable(
  'yalda_wallet_credits',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    campaignStart: timestamp('campaign_start', { withTimezone: true }).notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    remaining: bigint('remaining', { mode: 'number' }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [uniqueIndex('yalda_wallet_credits_user_campaign_key').on(t.userId, t.campaignStart)],
);

export const yaldaWalletRedemptions = pgTable('yalda_wallet_redemptions', {
  orderId: integer('order_id').primaryKey().references(() => orders.id, { onDelete: 'restrict' }),
  creditId: integer('credit_id').notNull().references(() => yaldaWalletCredits.id, { onDelete: 'restrict' }),
  amount: bigint('amount', { mode: 'number' }).notNull(),
  refundedAt: timestamp('refunded_at', { withTimezone: true }),
});

/* ------------------------------------------------------------------ *
 * Payments & Transactions
 * ------------------------------------------------------------------ */

export const payments = pgTable(
  'payments',
  {
    id: serial('id').primaryKey(),
    orderId: integer('order_id').references(() => orders.id, { onDelete: 'set null' }),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    amount: bigint('amount', { mode: 'number' }).notNull().default(0),
    gateway: paymentGatewayEnum('gateway').notNull().default('card_to_card'),
    refId: varchar('ref_id', { length: 200 }),
    trackingCode: varchar('tracking_code', { length: 200 }),
    status: paymentTransactionStatusEnum('status').notNull().default('pending'),
    cardPan: varchar('card_pan', { length: 50 }),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('payments_order_idx').on(t.orderId),
    index('payments_user_idx').on(t.userId),
    index('payments_status_idx').on(t.status),
    index('payments_created_idx').on(t.createdAt),
  ],
);

/* ------------------------------------------------------------------ *
 * Comments & Reviews
 * ------------------------------------------------------------------ */

export const comments = pgTable(
  'comments',
  {
    id: serial('id').primaryKey(),
    productId: integer('product_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    guestName: varchar('guest_name', { length: 150 }),
    guestEmail: varchar('guest_email', { length: 150 }),
    rating: integer('rating').notNull().default(5),
    content: text('content').notNull(),
    replyTo: integer('reply_to'),
    status: commentStatusEnum('status').notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('comments_product_idx').on(t.productId),
    index('comments_status_idx').on(t.status),
    index('comments_created_idx').on(t.createdAt),
  ],
);

/* ------------------------------------------------------------------ *
 * Customer support chat
 * ------------------------------------------------------------------ */

export const customerChatConversations = pgTable(
  'customer_chat_conversations',
  {
    id: serial('id').primaryKey(),
    visitorTokenHash: varchar('visitor_token_hash', { length: 64 }).notNull(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    firstName: varchar('first_name', { length: 120 }).notNull(),
    lastName: varchar('last_name', { length: 120 }).notNull().default(''),
    email: varchar('email', { length: 200 }),
    phone: varchar('phone', { length: 20 }).notNull(),
    pageUrl: text('page_url'),
    deviceType: varchar('device_type', { length: 20 }).notNull().default('desktop'),
    status: varchar('status', { length: 20 }).notNull().default('open'),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('customer_chat_conversations_token_key').on(t.visitorTokenHash),
    index('customer_chat_conversations_status_idx').on(t.status, t.lastMessageAt),
    index('customer_chat_conversations_user_idx').on(t.userId),
  ],
);

export const customerChatMessages = pgTable(
  'customer_chat_messages',
  {
    id: serial('id').primaryKey(),
    conversationId: integer('conversation_id')
      .notNull()
      .references(() => customerChatConversations.id, { onDelete: 'cascade' }),
    senderRole: varchar('sender_role', { length: 20 }).notNull(),
    body: text('body').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('customer_chat_messages_conversation_idx').on(t.conversationId, t.createdAt),
  ],
);

/* ------------------------------------------------------------------ *
 * Settings, uploads
 * ------------------------------------------------------------------ */

export const settings = pgTable(
  'settings',
  {
    id: serial('id').primaryKey(),
    key: varchar('key', { length: 120 }).notNull(),
    value: text('value').notNull().default(''),
    ...syncColumns,
  },
  (t) => [uniqueIndex('settings_key_key').on(t.key)],
);

export const uploads = pgTable(
  'uploads',
  {
    id: serial('id').primaryKey(),
    kind: uploadKindEnum('kind').notNull().default('other'),
    storageKey: varchar('storage_key', { length: 500 }).notNull(),
    thumbKey: varchar('thumb_key', { length: 500 }),
    originalName: varchar('original_name', { length: 400 }).notNull().default(''),
    mimeType: varchar('mime_type', { length: 120 }).notNull().default(''),
    size: integer('size').notNull().default(0),
    width: integer('width'),
    height: integer('height'),
    checksum: varchar('checksum', { length: 64 }),
    uploadedBy: integer('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
    privateScope: varchar('private_scope', { length: 20 }).$type<'credit' | 'payment'>(),
    privateOwnerId: integer('private_owner_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('uploads_kind_idx').on(t.kind), index('uploads_checksum_idx').on(t.checksum),
    index('uploads_private_owner_idx').on(t.privateOwnerId),
    check('uploads_private_scope_check', sql`${t.privateScope} IS NULL OR ${t.privateScope} IN ('credit', 'payment')`),
  ],
);

/* ------------------------------------------------------------------ *
 * Sync bookkeeping
 * ------------------------------------------------------------------ */

export const documentReuploadRequests = pgTable('document_reupload_requests', {
  id: serial('id').primaryKey(),
  originalUploadId: integer('original_upload_id').notNull().references(() => uploads.id, { onDelete: 'restrict' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  requestedBy: integer('requested_by').references(() => users.id, { onDelete: 'set null' }),
  documentLabel: varchar('document_label', { length: 400 }).notNull(),
  message: text('message').notNull(),
  status: varchar('status', { length: 20 }).$type<'pending' | 'submitted' | 'completed' | 'cancelled'>().notNull().default('pending'),
  notificationDelivery: jsonb('notification_delivery').$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('document_reupload_user_idx').on(t.userId),
  uniqueIndex('document_reupload_open_idx').on(t.originalUploadId).where(sql`${t.status} IN ('pending', 'submitted')`),
  check('document_reupload_status_check', sql`${t.status} IN ('pending', 'submitted', 'completed', 'cancelled')`),
]);

export const documentReuploadSubmissions = pgTable('document_reupload_submissions', {
  id: serial('id').primaryKey(),
  requestId: integer('request_id').notNull().references(() => documentReuploadRequests.id, { onDelete: 'restrict' }),
  uploadId: integer('upload_id').notNull().references(() => uploads.id, { onDelete: 'restrict' }),
  status: varchar('status', { length: 20 }).$type<'pending' | 'approved' | 'rejected'>().notNull().default('pending'),
  submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  reviewedBy: integer('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
  reviewNote: text('review_note'),
}, (t) => [
  index('document_reupload_submission_request_idx').on(t.requestId),
  uniqueIndex('document_reupload_pending_submission_idx').on(t.requestId).where(sql`${t.status} = 'pending'`),
  check('document_reupload_submission_status_check', sql`${t.status} IN ('pending', 'approved', 'rejected')`),
]);

export const syncState = pgTable(
  'sync_state',
  {
    entity: varchar('entity', { length: 40 }).primaryKey(),
    lastPulledAt: timestamp('last_pulled_at', { withTimezone: true }),
    lastPushedAt: timestamp('last_pushed_at', { withTimezone: true }),
    rowsPulled: integer('rows_pulled').notNull().default(0),
    rowsPushed: integer('rows_pushed').notNull().default(0),
    lastError: text('last_error'),
    running: boolean('running').notNull().default(false),
  },
);

export const syncConflicts = pgTable(
  'sync_conflicts',
  {
    id: serial('id').primaryKey(),
    entity: varchar('entity', { length: 40 }).notNull(),
    entityKey: varchar('entity_key', { length: 200 }).notNull(),
    field: varchar('field', { length: 120 }).notNull(),
    dbValue: text('db_value'),
    sheetValue: text('sheet_value'),
    resolvedTo: syncSideEnum('resolved_to').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('sync_conflicts_entity_idx').on(t.entity), index('sync_conflicts_created_idx').on(t.createdAt)],
);

export const crmSyncLogs = pgTable(
  'crm_sync_logs',
  {
    id: serial('id').primaryKey(),
    entity: crmSyncEntityEnum('entity').notNull(),
    entityKey: varchar('entity_key', { length: 200 }).notNull(),
    action: crmSyncActionEnum('action').notNull(),
    status: crmSyncStatusEnum('status').notNull(),
    remoteId: varchar('remote_id', { length: 200 }),
    error: text('error'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    response: jsonb('response').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    durationMs: integer('duration_ms'),
  },
  (t) => [
    index('crm_sync_logs_entity_idx').on(t.entity, t.entityKey),
    index('crm_sync_logs_status_idx').on(t.status),
    index('crm_sync_logs_created_idx').on(t.createdAt),
  ]
);

/* ------------------------------------------------------------------ *
 * Slides (Banners)
 * ------------------------------------------------------------------ */

export const slides = pgTable(
  'slides',
  {
    id: serial('id').primaryKey(),
    title: varchar('title', { length: 255 }),
    imageUrl: varchar('image_url', { length: 1000 }).notNull(),
    mobileImageUrl: varchar('mobile_image_url', { length: 1000 }),
    linkUrl: varchar('link_url', { length: 1000 }),
    sortOrder: integer('sort_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('slides_active_sort_idx').on(t.isActive, t.sortOrder)]
);

export const auditLog = pgTable(
  'audit_log',
  {
    id: serial('id').primaryKey(),
    actorId: integer('actor_id').references(() => users.id, { onDelete: 'set null' }),
    action: varchar('action', { length: 80 }).notNull(),
    entity: varchar('entity', { length: 60 }).notNull(),
    entityKey: varchar('entity_key', { length: 200 }),
    detail: jsonb('detail'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('audit_created_idx').on(t.createdAt), index('audit_entity_idx').on(t.entity)],
);

/* ------------------------------------------------------------------ *
 * Relations
 * ------------------------------------------------------------------ */

export const productsRelations = relations(products, ({ one }) => ({
  category: one(categories, { fields: [products.categoryId], references: [categories.id] }),
  brand: one(brands, { fields: [products.brandId], references: [brands.id] }),
}));

export const categoriesRelations = relations(categories, ({ many }) => ({
  products: many(products),
  categoryBrands: many(categoryBrands),
}));

export const brandsRelations = relations(brands, ({ many }) => ({
  products: many(products),
  categoryBrands: many(categoryBrands),
}));

export const categoryBrandsRelations = relations(categoryBrands, ({ one }) => ({
  category: one(categories, { fields: [categoryBrands.categoryId], references: [categories.id] }),
  brand: one(brands, { fields: [categoryBrands.brandId], references: [brands.id] }),
}));

export const ordersRelations = relations(orders, ({ one, many }) => ({
  user: one(users, { fields: [orders.userId], references: [users.id] }),
  items: many(orderItems),
  payments: many(payments),
  discountRedemption: one(discountRedemptions),
  paymentInstructions: one(orderPaymentInstructions),
}));

export const orderItemsRelations = relations(orderItems, ({ one }) => ({
  order: one(orders, { fields: [orderItems.orderId], references: [orders.id] }),
}));

export const usersRelations = relations(users, ({ one, many }) => ({
  orders: many(orders),
  sessions: many(sessions),
  payments: many(payments),
  comments: many(comments),
  customerTelegramAccount: one(customerTelegramAccounts),
  customerBaleAccount: one(customerBaleAccounts),
  accessGroup: one(accessGroups, { fields: [users.accessGroupId], references: [accessGroups.id] }),
}));

export const customerTelegramAccountsRelations = relations(customerTelegramAccounts, ({ one }) => ({
  user: one(users, { fields: [customerTelegramAccounts.userId], references: [users.id] }),
}));

export const customerTelegramLinkTokensRelations = relations(customerTelegramLinkTokens, ({ one }) => ({
  user: one(users, { fields: [customerTelegramLinkTokens.userId], references: [users.id] }),
}));

export const customerBaleAccountsRelations = relations(customerBaleAccounts, ({ one }) => ({
  user: one(users, { fields: [customerBaleAccounts.userId], references: [users.id] }),
}));

export const customerBaleLinkTokensRelations = relations(customerBaleLinkTokens, ({ one }) => ({
  user: one(users, { fields: [customerBaleLinkTokens.userId], references: [users.id] }),
}));

export const discountCodesRelations = relations(discountCodes, ({ one, many }) => ({
  user: one(users, { fields: [discountCodes.userId], references: [users.id] }),
  redemptions: many(discountRedemptions),
}));

export const discountRedemptionsRelations = relations(discountRedemptions, ({ one }) => ({
  code: one(discountCodes, { fields: [discountRedemptions.discountCodeId], references: [discountCodes.id] }),
  order: one(orders, { fields: [discountRedemptions.orderId], references: [orders.id] }),
}));

export const orderPaymentInstructionsRelations = relations(orderPaymentInstructions, ({ one }) => ({
  order: one(orders, { fields: [orderPaymentInstructions.orderId], references: [orders.id] }),
}));

export const accessGroupsRelations = relations(accessGroups, ({ many }) => ({
  users: many(users),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, { fields: [sessions.userId], references: [users.id] }),
}));

export const paymentsRelations = relations(payments, ({ one }) => ({
  order: one(orders, { fields: [payments.orderId], references: [orders.id] }),
  user: one(users, { fields: [payments.userId], references: [users.id] }),
}));

export const commentsRelations = relations(comments, ({ one, many }) => ({
  product: one(products, { fields: [comments.productId], references: [products.id] }),
  user: one(users, { fields: [comments.userId], references: [users.id] }),
  parent: one(comments, { fields: [comments.replyTo], references: [comments.id], relationName: 'replies' }),
  replies: many(comments, { relationName: 'replies' }),
}));

export const customerChatConversationsRelations = relations(customerChatConversations, ({ one, many }) => ({
  user: one(users, { fields: [customerChatConversations.userId], references: [users.id] }),
  messages: many(customerChatMessages),
}));

export const customerChatMessagesRelations = relations(customerChatMessages, ({ one }) => ({
  conversation: one(customerChatConversations, {
    fields: [customerChatMessages.conversationId],
    references: [customerChatConversations.id],
  }),
}));

/** Native notification registrations are tied to a live login session. */
export const nativePushDevices = pgTable('native_push_devices', {
  installationId: varchar('installation_id', { length: 36 }).primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  sessionHash: varchar('session_hash', { length: 64 }).notNull(),
  token: text('token').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('native_push_devices_user_idx').on(t.userId)]);

export const nativeCampaigns = pgTable('native_campaigns', {
  id: serial('id').primaryKey(),
  title: varchar('title', { length: 80 }).notNull(),
  body: text('body').notNull(),
  destination: varchar('destination', { length: 30 }).notNull(),
  audience: varchar('audience', { length: 12 }).notNull(),
  userIds: jsonb('user_ids').$type<number[]>().notNull().default(sql`'[]'::jsonb`),
  status: varchar('status', { length: 20 }).notNull().default('draft'),
  revision: integer('revision').notNull().default(1),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  queuedAt: timestamp('queued_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
}, t => [index('native_campaigns_created_idx').on(t.createdAt), index('native_campaigns_status_idx').on(t.status)]);

export const nativeCampaignDeliveries = pgTable('native_campaign_deliveries', {
  id: serial('id').primaryKey(),
  campaignId: integer('campaign_id').notNull().references(() => nativeCampaigns.id, { onDelete: 'cascade' }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  installationId: varchar('installation_id', { length: 36 }),
  tokenHash: varchar('token_hash', { length: 64 }),
  sessionHash: varchar('session_hash', { length: 64 }),
  status: varchar('status', { length: 20 }).notNull().default('queued'),
  attempts: integer('attempts').notNull().default(0),
  error: varchar('error', { length: 120 }),
  providerMessageId: varchar('provider_message_id', { length: 240 }),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  receivedAt: timestamp('received_at', { withTimezone: true }),
  openedAt: timestamp('opened_at', { withTimezone: true }),
  processingAt: timestamp('processing_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex('native_campaign_delivery_device_key').on(t.campaignId, t.installationId),
  index('native_campaign_delivery_queue_idx').on(t.status, t.id),
  index('native_campaign_delivery_campaign_idx').on(t.campaignId, t.id),
  index('native_campaign_delivery_user_idx').on(t.userId),
]);

export const smsCampaigns = pgTable('sms_campaigns', {
  id: serial('id').primaryKey(),
  requestId: varchar('request_id', { length: 36 }).notNull(),
  body: text('body').notNull(),
  audience: varchar('audience', { length: 12 }).notNull(),
  status: varchar('status', { length: 20 }).notNull().default('queued'),
  total: integer('total').notNull(),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp('completed_at', { withTimezone: true }),
}, t => [uniqueIndex('sms_campaigns_request_key').on(t.requestId), index('sms_campaigns_created_idx').on(t.createdAt)]);

export const smsCampaignDeliveries = pgTable('sms_campaign_deliveries', {
  id: serial('id').primaryKey(),
  campaignId: integer('campaign_id').notNull().references(() => smsCampaigns.id, { onDelete: 'cascade' }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  phoneHash: varchar('phone_hash', { length: 64 }).notNull(),
  status: varchar('status', { length: 20 }).notNull().default('queued'),
  error: varchar('error', { length: 200 }),
  /** This recipient's own text; null sends the campaign body. */
  body: text('body'),
  processingAt: timestamp('processing_at', { withTimezone: true }),
  sentAt: timestamp('sent_at', { withTimezone: true }),
}, t => [
  uniqueIndex('sms_campaign_delivery_user_key').on(t.campaignId, t.userId),
  index('sms_campaign_delivery_queue_idx').on(t.status, t.id),
  index('sms_campaign_delivery_campaign_idx').on(t.campaignId),
]);

/** The last leaderboard rank each customer was told about by the automatic campaign rank SMS. */
export const campaignRankNotices = pgTable('campaign_rank_notices', {
  /** The campaign's start time, so a later campaign starts with nobody notified. */
  campaignKey: varchar('campaign_key', { length: 40 }).notNull(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  rank: integer('rank').notNull(),
  /** When the last rank SMS was queued; null when the rank was only recorded. */
  smsAt: timestamp('sms_at', { withTimezone: true }),
}, t => [primaryKey({ columns: [t.campaignKey, t.userId] })]);

/* --- Customer club (باشگاه مشتریان) --- */

/** Each customer's standing in one club season, as last worked out from their purchases. */
export const loyaltyMembers = pgTable('loyalty_members', {
  /** The Persian year the season starts in. */
  season: varchar('season', { length: 16 }).notNull(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** vip | gold | silver | bronze | regular */
  level: varchar('level', { length: 10 }).notNull().default('regular'),
  levelSince: timestamp('level_since', { withTimezone: true }),
  /** Counted purchases in toman, corrections included. */
  mobileSpend: bigint('mobile_spend', { mode: 'number' }).notNull().default(0),
  accessorySpend: bigint('accessory_spend', { mode: 'number' }).notNull().default(0),
  /** Staff corrections: added to what the orders give. */
  mobileAdjustment: bigint('mobile_adjustment', { mode: 'number' }).notNull().default(0),
  accessoryAdjustment: bigint('accessory_adjustment', { mode: 'number' }).notNull().default(0),
  /** A level set by staff; null follows the purchases. */
  manualLevel: varchar('manual_level', { length: 10 }),
  /** The member's own limited phone discount; set once per season. */
  mobileDiscountStartsAt: timestamp('mobile_discount_starts_at', { withTimezone: true }),
  mobileDiscountEndsAt: timestamp('mobile_discount_ends_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.season, t.userId] }),
  index('loyalty_members_level_idx').on(t.season, t.level),
]);

/** History of levels, purchases and staff corrections. */
export const loyaltyEvents = pgTable('loyalty_events', {
  id: serial('id').primaryKey(),
  season: varchar('season', { length: 16 }).notNull(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** level | purchase | adjustment | manual_level | discount */
  kind: varchar('kind', { length: 16 }).notNull(),
  fromLevel: varchar('from_level', { length: 10 }),
  toLevel: varchar('to_level', { length: 10 }),
  mobileSpend: bigint('mobile_spend', { mode: 'number' }).notNull().default(0),
  accessorySpend: bigint('accessory_spend', { mode: 'number' }).notNull().default(0),
  note: text('note'),
  /** The staff member who made the change; null for the system. */
  actorId: integer('actor_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('loyalty_events_user_idx').on(t.userId, t.createdAt),
  index('loyalty_events_season_idx').on(t.season, t.kind, t.createdAt),
]);

/** Which club SMS each customer was already sent, so none goes out twice. */
export const loyaltyNotices = pgTable('loyalty_notices', {
  season: varchar('season', { length: 16 }).notNull(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** start | upgrade | near | oneGroup | ending */
  kind: varchar('kind', { length: 16 }).notNull(),
  /** The level (and group) the message was about; empty for the season-wide ones. */
  ref: varchar('ref', { length: 32 }).notNull().default(''),
  sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.season, t.userId, t.kind, t.ref] }),
  index('loyalty_notices_user_idx').on(t.userId, t.sentAt),
]);

/* ------------------------------------------------------------------ *
 * Consolidated reservation & settlement: several non-mobile invoices
 * reserved with a deposit, then settled together (one cheque set).
 * ------------------------------------------------------------------ */

export const settlementGroups = pgTable('settlement_groups', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** open → settled | expired | cancelled */
  status: varchar('status', { length: 20 }).notNull().default('open'),
  firstReservedAt: timestamp('first_reserved_at', { withTimezone: true }).notNull(),
  deadline: timestamp('deadline', { withTimezone: true }).notNull(),
  lastInvoiceAddedAt: timestamp('last_invoice_added_at', { withTimezone: true }).notNull(),
  termsVersion: varchar('terms_version', { length: 20 }).notNull(),
  termsAcceptedAt: timestamp('terms_accepted_at', { withTimezone: true }).notNull(),
  settledAt: timestamp('settled_at', { withTimezone: true }),
  settledBy: integer('settled_by').references(() => users.id, { onDelete: 'set null' }),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  closeReason: text('close_reason'),
  /** Deposits of an expired basket go back to the wallet at this time. */
  refundDueAt: timestamp('refund_due_at', { withTimezone: true }),
  refundedAt: timestamp('refunded_at', { withTimezone: true }),
  refundAmount: bigint('refund_amount', { mode: 'number' }).notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('settlement_groups_one_open_per_user').on(t.userId).where(sql`status = 'open'`),
  index('settlement_groups_status_deadline_idx').on(t.status, t.deadline),
]);

export const settlementGroupOrders = pgTable('settlement_group_orders', {
  groupId: integer('group_id').notNull().references(() => settlementGroups.id, { onDelete: 'cascade' }),
  orderId: integer('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  /** The invoice's own upfront amount (its whole total for cash) when it joined. */
  upfrontDue: bigint('upfront_due', { mode: 'number' }).notNull(),
  minimumDeposit: bigint('minimum_deposit', { mode: 'number' }).notNull(),
  addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.groupId, t.orderId] }),
  uniqueIndex('settlement_group_orders_order_key').on(t.orderId),
]);

export const settlementPayments = pgTable('settlement_payments', {
  id: serial('id').primaryKey(),
  /** Null only while a first deposit is still at the bank. */
  groupId: integer('group_id').references(() => settlementGroups.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** deposit | settlement | refund */
  kind: varchar('kind', { length: 12 }).notNull(),
  /** gateway | wallet | cash | card_to_card */
  method: varchar('method', { length: 20 }).notNull(),
  amount: bigint('amount', { mode: 'number' }).notNull(),
  /** pending | success | failed | refunded */
  status: varchar('status', { length: 12 }).notNull().default('pending'),
  paymentId: integer('payment_id').references(() => payments.id, { onDelete: 'set null' }),
  /** Invoices a deposit reserves. */
  orderIds: jsonb('order_ids').$type<number[]>().notNull().default(sql`'[]'::jsonb`),
  /** How the amount is spread over the basket's invoices. */
  allocations: jsonb('allocations').$type<{ orderId: number; amount: number }[]>().notNull().default(sql`'[]'::jsonb`),
  reference: varchar('reference', { length: 200 }),
  note: text('note'),
  termsVersion: varchar('terms_version', { length: 20 }),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('settlement_payments_group_idx').on(t.groupId),
  index('settlement_payments_user_idx').on(t.userId),
]);

export const settlementExtensions = pgTable('settlement_extensions', {
  id: serial('id').primaryKey(),
  groupId: integer('group_id').notNull().references(() => settlementGroups.id, { onDelete: 'cascade' }),
  adminId: integer('admin_id').references(() => users.id, { onDelete: 'set null' }),
  oldDeadline: timestamp('old_deadline', { withTimezone: true }).notNull(),
  newDeadline: timestamp('new_deadline', { withTimezone: true }).notNull(),
  reason: text('reason').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('settlement_extensions_group_idx').on(t.groupId)]);

/** Customers barred from consolidated settlement (only that feature). */
export const settlementBans = pgTable('settlement_bans', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  groupId: integer('group_id').references(() => settlementGroups.id, { onDelete: 'set null' }),
  reason: text('reason').notNull(),
  bannedAt: timestamp('banned_at', { withTimezone: true }).notNull().defaultNow(),
  liftedAt: timestamp('lifted_at', { withTimezone: true }),
  liftedBy: integer('lifted_by').references(() => users.id, { onDelete: 'set null' }),
  liftReason: text('lift_reason'),
});

/* ------------------------------------------------------------------ *
 * Tamas Pay phone cheque plan (Samsung/Xiaomi, one cheque of 10–20 days)
 * ------------------------------------------------------------------ */

/** A customer's cheque limit and term, set by staff; apart from the general credit limit. */
export const chequePlanProfiles = pgTable('cheque_plan_profiles', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  creditLimit: bigint('credit_limit', { mode: 'number' }).notNull().default(0),
  allowedDays: integer('allowed_days').notNull().default(10),
  blocked: boolean('blocked').notNull().default(false),
  note: text('note'),
  updatedBy: integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** One order on the plan: its frozen terms, and how far payment, cheque, contract and bank assignment have come. */
export const chequePlanOrders = pgTable('cheque_plan_orders', {
  orderId: integer('order_id').primaryKey().references(() => orders.id, { onDelete: 'restrict' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'restrict' }),
  principal: bigint('principal', { mode: 'number' }).notNull(),
  cashExcess: bigint('cash_excess', { mode: 'number' }).notNull(),
  feePercentDaily: numeric('fee_percent_daily', { precision: 6, scale: 4, mode: 'number' }).notNull(),
  feeDays: integer('fee_days').notNull(),
  feeAmount: bigint('fee_amount', { mode: 'number' }).notNull(),
  issueDate: date('issue_date').notNull(),
  dueDate: date('due_date').notNull(),
  upfrontPaidAt: timestamp('upfront_paid_at', { withTimezone: true }),
  upfrontPaymentId: integer('upfront_payment_id').references(() => payments.id, { onDelete: 'set null' }),
  upfrontMethod: varchar('upfront_method', { length: 20 }),
  upfrontReference: varchar('upfront_reference', { length: 200 }),
  chequeId: integer('cheque_id').references(() => creditCheques.id, { onDelete: 'set null' }),
  chequeVerifiedAt: timestamp('cheque_verified_at', { withTimezone: true }),
  contractVersion: varchar('contract_version', { length: 20 }).notNull(),
  contractText: jsonb('contract_text').$type<string[]>().notNull(),
  contractSignedAt: timestamp('contract_signed_at', { withTimezone: true }),
  signatureEvidence: text('signature_evidence'),
  assignedAt: timestamp('assigned_at', { withTimezone: true }),
  assignedBank: varchar('assigned_bank', { length: 120 }),
  netFunded: bigint('net_funded', { mode: 'number' }),
  fundingPercentAnnual: numeric('funding_percent_annual', { precision: 6, scale: 3, mode: 'number' }),
  /** The credit is free again: the cheque cleared or was handed back, or the order was cancelled without one. */
  releasedAt: timestamp('released_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('cheque_plan_orders_one_open_per_user').on(t.userId).where(sql`released_at IS NULL`),
  index('cheque_plan_orders_paid_idx').on(t.upfrontPaidAt),
]);

/** What happened to an order's money, append-only: milestones and the actual costs, each with its document. */
export const chequePlanEntries = pgTable('cheque_plan_entries', {
  id: serial('id').primaryKey(),
  /** Null for a cost of the plan as a whole. */
  orderId: integer('order_id').references(() => chequePlanOrders.orderId, { onDelete: 'restrict' }),
  kind: varchar('kind', { length: 24 }).notNull(),
  amount: bigint('amount', { mode: 'number' }).notNull().default(0),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  document: text('document'),
  note: text('note'),
  actorId: integer('actor_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('cheque_plan_entries_order_idx').on(t.orderId, t.occurredAt),
  index('cheque_plan_entries_kind_idx').on(t.kind, t.occurredAt),
]);

/** Incoming SMS pulled from the provider inbox; the provider id is kept as text and is unique per provider. */
export const smsInboxMessages = pgTable('sms_inbox_messages', {
  id: serial('id').primaryKey(),
  provider: varchar('provider', { length: 24 }).notNull().default('payamresan'),
  providerMessageId: varchar('provider_message_id', { length: 64 }).notNull(),
  /** Sender digits as received. */
  fromNumber: varchar('from_number', { length: 32 }).notNull(),
  /** Sender folded to `09xxxxxxxxx`, null when the sender is not a mobile. */
  fromPhone: varchar('from_phone', { length: 15 }),
  toNumber: varchar('to_number', { length: 32 }).notNull(),
  body: text('body').notNull(),
  /** Provider time string (Iran local time) exactly as received. */
  providerTime: varchar('provider_time', { length: 40 }).notNull().default(''),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  handledAt: timestamp('handled_at', { withTimezone: true }),
  handledBy: integer('handled_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex('sms_inbox_provider_message_key').on(t.provider, t.providerMessageId),
  index('sms_inbox_received_idx').on(t.receivedAt),
  index('sms_inbox_from_phone_idx').on(t.fromPhone),
  index('sms_inbox_user_idx').on(t.userId),
]);

/* ------------------------------------------------------------------ *
 * Sales funnel: storefront behaviour, saved carts, automatic follow-ups
 * ------------------------------------------------------------------ */

/** One row per storefront step (visit, scroll, product view, add to cart, checkout). */
export const funnelEvents = pgTable('funnel_events', {
  id: serial('id').primaryKey(),
  /** Anonymous browser id, so guests can be counted before they log in. */
  visitorId: varchar('visitor_id', { length: 40 }).notNull(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  type: varchar('type', { length: 24 }).notNull(),
  productId: varchar('product_id', { length: 120 }),
  path: varchar('path', { length: 300 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('funnel_events_type_created_idx').on(t.type, t.createdAt),
  index('funnel_events_user_created_idx').on(t.userId, t.createdAt),
  index('funnel_events_created_idx').on(t.createdAt),
]);

export interface SavedCartLine {
  productId: string;
  title: string;
  qty: number;
  price: number;
  warehouse: string;
}

/** The latest cart of each logged-in customer; the browser cart itself lives in localStorage. */
export const userCarts = pgTable('user_carts', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  items: jsonb('items').$type<SavedCartLine[]>().notNull().default(sql`'[]'::jsonb`),
  itemCount: integer('item_count').notNull().default(0),
  total: bigint('total', { mode: 'number' }).notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  remindersSent: integer('reminders_sent').notNull().default(0),
  lastRemindedAt: timestamp('last_reminded_at', { withTimezone: true }),
}, (t) => [index('user_carts_updated_idx').on(t.updatedAt)]);

/** Every automatic follow-up, for de-duplication and for the funnel report. */
export const funnelMessages = pgTable('funnel_messages', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: varchar('kind', { length: 32 }).notNull(),
  /** Order id for payment reminders; empty otherwise. */
  orderId: integer('order_id').references(() => orders.id, { onDelete: 'set null' }),
  channels: varchar('channels', { length: 60 }).notNull().default(''),
  delivered: boolean('delivered').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('funnel_messages_user_kind_idx').on(t.userId, t.kind, t.createdAt),
  index('funnel_messages_created_idx').on(t.createdAt),
  uniqueIndex('funnel_messages_order_kind_key').on(t.orderId, t.kind),
]);

/* ------------------------------------------------------------------ *
 * Suppliers: daily price lists read from their Telegram channels
 * ------------------------------------------------------------------ */

/** A wholesale supplier whose price list is read (by AI) from its Telegram channel or an uploaded image. */
export const suppliers = pgTable('suppliers', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 160 }).notNull(),
  /** Public channel username without @, e.g. fardadhamrah. Empty: uploads only. */
  telegramChannel: varchar('telegram_channel', { length: 64 }).notNull().default(''),
  /** A post is a price list when its caption contains this text. */
  captionKeyword: varchar('caption_keyword', { length: 120 }).notNull().default('لیست قیمت'),
  priceUnit: varchar('price_unit', { length: 10 }).notNull().default('toman'),
  /** The list's numbers times this = the price in priceUnit (1000 when a list says «۱۹۰٬۰۰۰» for 190 million). */
  priceMultiplier: integer('price_multiplier').notNull().default(1),
  isActive: boolean('is_active').notNull().default(true),
  /** Apply formula prices to matched products as soon as a new list is read. */
  autoApply: boolean('auto_apply').notNull().default(false),
  lastMessageId: integer('last_message_id').notNull().default(0),
  lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
  lastError: varchar('last_error', { length: 1000 }),
  /** The problem the team was last told about (credit | config | read | stale | channel); null when all is well. */
  alertKind: varchar('alert_kind', { length: 16 }),
  alertedAt: timestamp('alerted_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex('suppliers_name_key').on(t.name)]);

/** One price-list image and what the AI read from it. */
export const supplierPriceLists = pgTable('supplier_price_lists', {
  id: serial('id').primaryKey(),
  supplierId: integer('supplier_id').notNull().references(() => suppliers.id, { onDelete: 'cascade' }),
  /** telegram | upload */
  source: varchar('source', { length: 16 }).notNull().default('telegram'),
  telegramMessageId: integer('telegram_message_id'),
  caption: text('caption').notNull().default(''),
  postedAt: timestamp('posted_at', { withTimezone: true }).notNull().defaultNow(),
  /** Private storage key of the image. */
  imageKey: varchar('image_key', { length: 500 }),
  /** pending | extracting | ready | failed */
  status: varchar('status', { length: 16 }).notNull().default('pending'),
  aiProvider: varchar('ai_provider', { length: 24 }),
  aiModel: varchar('ai_model', { length: 120 }),
  error: varchar('error', { length: 1000 }),
  itemCount: integer('item_count').notNull().default(0),
  /** When its rows were last read well. Set: the rows are usable, whatever a later reading does. */
  extractedAt: timestamp('extracted_at', { withTimezone: true }),
  /** Why the last reading failed: credit | config | read. */
  failure: varchar('failure', { length: 16 }),
  readAttempts: integer('read_attempts').notNull().default(0),
  lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
  /** When its rows were matched to products by the current rules. */
  matchedAt: timestamp('matched_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('supplier_price_lists_message_key').on(t.supplierId, t.telegramMessageId),
  index('supplier_price_lists_supplier_idx').on(t.supplierId, t.postedAt),
]);

/** One row of a supplier list, optionally matched to a site product. */
export const supplierPriceItems = pgTable('supplier_price_items', {
  id: serial('id').primaryKey(),
  listId: integer('list_id').notNull().references(() => supplierPriceLists.id, { onDelete: 'cascade' }),
  supplierId: integer('supplier_id').notNull().references(() => suppliers.id, { onDelete: 'cascade' }),
  section: varchar('section', { length: 120 }).notNull().default(''),
  title: varchar('title', { length: 300 }).notNull(),
  color: varchar('color', { length: 80 }).notNull().default(''),
  /** Supplier price in toman; null when the row has no readable price. */
  price: bigint('price', { mode: 'number' }),
  priceText: varchar('price_text', { length: 80 }).notNull().default(''),
  inStock: boolean('in_stock').notNull().default(true),
  matchKey: varchar('match_key', { length: 300 }).notNull(),
  productDbId: integer('product_db_id').references(() => products.id, { onDelete: 'set null' }),
  /** auto | manual | '' */
  matchSource: varchar('match_source', { length: 12 }).notNull().default(''),
  matchScore: integer('match_score').notNull().default(0),
  /** An admin approved this match, so the row may set the phone's price although it words it differently. */
  approved: boolean('approved').notNull().default(false),
  /** A phone this row seems to be. Never used for prices until an admin approves it. */
  suggestedProductDbId: integer('suggested_product_db_id').references(() => products.id, { onDelete: 'set null' }),
  suggestionCertain: boolean('suggestion_certain').notNull().default(false),
  suggestionReason: varchar('suggestion_reason', { length: 300 }).notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('supplier_price_items_list_idx').on(t.listId),
  index('supplier_price_items_product_idx').on(t.productDbId),
]);

/** Remembered admin decisions: this supplier row is that product (null product = ignore the row). */
export const supplierProductLinks = pgTable('supplier_product_links', {
  id: serial('id').primaryKey(),
  supplierId: integer('supplier_id').notNull().references(() => suppliers.id, { onDelete: 'cascade' }),
  matchKey: varchar('match_key', { length: 300 }).notNull(),
  productDbId: integer('product_db_id').references(() => products.id, { onDelete: 'cascade' }),
  /** The match may set the phone's price (see supplier_price_items.approved). */
  approved: boolean('approved').notNull().default(false),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex('supplier_product_links_key').on(t.supplierId, t.matchKey)]);

/** Consumer-price formulas: the first active rule (by priority) that fits a row prices it. */
export const supplierPriceRules = pgTable('supplier_price_rules', {
  id: serial('id').primaryKey(),
  /** Null: applies to every supplier. */
  supplierId: integer('supplier_id').references(() => suppliers.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 160 }).notNull(),
  priority: integer('priority').notNull().default(100),
  /** Comma-separated words; the rule fits when any appears in the row's section or title. Empty: every row. */
  matchText: varchar('match_text', { length: 300 }).notNull().default(''),
  minCost: bigint('min_cost', { mode: 'number' }),
  maxCost: bigint('max_cost', { mode: 'number' }),
  formula: varchar('formula', { length: 500 }).notNull(),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('supplier_price_rules_supplier_idx').on(t.supplierId, t.priority)]);

/** Every site price changed from a supplier list, so a change can be traced or undone. */
export const supplierPriceChanges = pgTable('supplier_price_changes', {
  id: serial('id').primaryKey(),
  itemId: integer('item_id').references(() => supplierPriceItems.id, { onDelete: 'set null' }),
  productDbId: integer('product_db_id').notNull().references(() => products.id, { onDelete: 'cascade' }),
  cost: bigint('cost', { mode: 'number' }).notNull(),
  oldPrice: bigint('old_price', { mode: 'number' }).notNull(),
  newPrice: bigint('new_price', { mode: 'number' }).notNull(),
  ruleId: integer('rule_id').references(() => supplierPriceRules.id, { onDelete: 'set null' }),
  appliedBy: integer('applied_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('supplier_price_changes_product_idx').on(t.productDbId, t.createdAt)]);

/* --- In-store sales copied from Sepidar (the shop's accounting software) --- */

/** One Sepidar database: the current system or an archive of an earlier one. */
export const sepidarSources = pgTable('sepidar_sources', {
  name: varchar('name', { length: 128 }).primaryKey(),
  /** current | archive */
  role: varchar('role', { length: 16 }).notNull(),
  /** Archives: documents dated on or after this belong to the newer system and are skipped. */
  cutoverAt: timestamp('cutover_at', { withTimezone: true }),
  fiscalYears: jsonb('fiscal_years').$type<{ id: number; title: string; start: string; end: string }[]>().notNull().default(sql`'[]'::jsonb`),
  firstDocumentAt: timestamp('first_document_at', { withTimezone: true }),
  lastDocumentAt: timestamp('last_document_at', { withTimezone: true }),
  lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
  lastError: text('last_error'),
  sortOrder: integer('sort_order').notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** A Sepidar customer (party), matched to a site account by mobile or by hand. */
export const sepidarParties = pgTable('sepidar_parties', {
  id: serial('id').primaryKey(),
  source: varchar('source', { length: 128 }).notNull(),
  partyId: integer('party_id').notNull(),
  dlRef: integer('dl_ref'),
  name: varchar('name', { length: 300 }).notNull().default(''),
  /** Every mobile on the record, normalised to 09…. */
  mobiles: text('mobiles').array().notNull().default(sql`'{}'::text[]`),
  /** The ones no other party of the same source shares: only these match automatically. */
  matchMobiles: text('match_mobiles').array().notNull().default(sql`'{}'::text[]`),
  /** auto (by mobile) | manual (userId) | blocked (nobody) */
  linkMode: varchar('link_mode', { length: 16 }).notNull().default('auto'),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  linkedBy: integer('linked_by').references(() => users.id, { onDelete: 'set null' }),
  linkedAt: timestamp('linked_at', { withTimezone: true }),
  /** Current source only: Sepidar's customer balance in rials (positive: the customer owes). */
  balanceRial: bigint('balance_rial', { mode: 'number' }),
  balanceWithoutChequesRial: bigint('balance_without_cheques_rial', { mode: 'number' }),
  /** Per fiscal year statement, the way Sepidar's customer statement lists it. */
  statements: jsonb('statements').$type<SepidarStoredStatement[]>().notNull().default(sql`'[]'::jsonb`),
  invoiceCount: integer('invoice_count').notNull().default(0),
  lastInvoiceAt: timestamp('last_invoice_at', { withTimezone: true }),
  hash: varchar('hash', { length: 64 }).notNull().default(''),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('sepidar_parties_source_party_key').on(t.source, t.partyId),
  index('sepidar_parties_match_mobiles_idx').using('gin', t.matchMobiles),
  index('sepidar_parties_user_idx').on(t.userId),
]);

export interface SepidarStoredStatementLine {
  date: string;
  recordType: number;
  number: number | null;
  /** Rials; positive adds to what the customer owes. */
  amountRial: number;
  entityId: number | null;
}

export interface SepidarStoredStatement {
  fiscalYear: string;
  fiscalYearId: number;
  lines: SepidarStoredStatementLine[];
}

/** Invoices, returns and customer receipts, one row each, with their lines or parts in `data`. */
export const sepidarDocuments = pgTable('sepidar_documents', {
  id: serial('id').primaryKey(),
  source: varchar('source', { length: 128 }).notNull(),
  /** invoice | return | receipt */
  kind: varchar('kind', { length: 16 }).notNull(),
  sepidarId: integer('sepidar_id').notNull(),
  partyId: integer('party_id').notNull(),
  number: integer('number').notNull(),
  date: timestamp('date', { withTimezone: true }).notNull(),
  fiscalYear: varchar('fiscal_year', { length: 32 }).notNull().default(''),
  netRial: bigint('net_rial', { mode: 'number' }).notNull().default(0),
  data: jsonb('data').$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
  hash: varchar('hash', { length: 64 }).notNull(),
  syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex('sepidar_documents_source_kind_id_key').on(t.source, t.kind, t.sepidarId),
  index('sepidar_documents_party_idx').on(t.source, t.partyId, t.kind, t.date),
]);

export const sepidarSyncRuns = pgTable('sepidar_sync_runs', {
  id: serial('id').primaryKey(),
  /** schedule | manual */
  trigger: varchar('trigger', { length: 16 }).notNull(),
  /** running | ok | failed */
  status: varchar('status', { length: 16 }).notNull().default('running'),
  startedBy: integer('started_by').references(() => users.id, { onDelete: 'set null' }),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  error: text('error'),
  stats: jsonb('stats').$type<Record<string, number>>().notNull().default(sql`'{}'::jsonb`),
}, (t) => [index('sepidar_sync_runs_started_idx').on(t.startedAt)]);
