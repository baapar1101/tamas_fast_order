import 'dotenv/config';
import { z } from 'zod';

const bool = z
  .union([z.boolean(), z.string()])
  .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().default('0.0.0.0'),
  PUBLIC_SITE_URL: z.string().url().default('https://tamasmarket.com'),
  /**
   * Tamas Pay: the separate wallet, credit and payment site (e.g.
   * https://tamaspay.com). Empty keeps those pages on the shop.
   */
  PAY_SITE_URL: z.union([z.literal(''), z.string().url()]).default(''),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),

  /** Comma-separated origins allowed to call the API from a browser. */
  CORS_ORIGINS: z.string().default('http://localhost:5173'),

  /** Signs nothing by itself — used to derive the admin bootstrap and CSRF salt. */
  APP_SECRET: z.string().min(16, 'APP_SECRET must be at least 16 characters'),
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),

  /* --- OTP --- */
  OTP_PROVIDER: z.enum(['eldery', 'rastin', 'payamresan', 'melipayamak', 'console']).default('console'),
  OTP_BASE_URL: z.string().default('https://otp.eldery.ir'),
  OTP_API_KEY: z.string().default(''),
  RASTIN_SMS_USERNAME: z.string().default(''),
  RASTIN_SMS_PASSWORD: z.string().default(''),
  RASTIN_SMS_FROM: z.string().default(''),
  RASTIN_SMS_URL: z.string().default('https://www.rastinsms.com/APISend.aspx'),
  SMS_PROVIDER: z.enum(['rastin', 'payamresan', 'melipayamak']).default('rastin'),
  SMS_FALLBACK_PROVIDER: z.enum(['none', 'melipayamak']).default('none'),
  SMS_SECOND_FALLBACK_PROVIDER: z.enum(['none', 'smsir']).default('none'),
  PAYAMRESAN_API_KEY: z.string().default(''),
  PAYAMRESAN_SENDER: z.string().default(''),
  PAYAMRESAN_BASE_URL: z.string().url().default('https://api.sms-webservice.com/api/V3'),
  /** How often the server pulls the Payam Resan v4 inbox (GetInbox); 0 turns polling off. */
  PAYAMRESAN_INBOX_POLL_SECONDS: z.coerce.number().int().min(0).max(3600).default(60),

  /** Supplier price lists: AI keys (server only; the admin panel picks provider and model). */
  ANTHROPIC_API_KEY: z.string().default(''),
  OPENAI_API_KEY: z.string().default(''),
  GEMINI_API_KEY: z.string().default(''),
  /** Optional API addresses (a relay or regional gateway); empty: the provider's own. */
  ANTHROPIC_BASE_URL: z.string().default(''),
  OPENAI_BASE_URL: z.string().default(''),
  GEMINI_BASE_URL: z.string().default(''),
  /** Any OpenAI-compatible gateway (AvalAI, GapGPT, OpenRouter…), e.g. https://api.avalai.ir/v1 */
  OPENAI_COMPATIBLE_BASE_URL: z.string().default(''),
  OPENAI_COMPATIBLE_API_KEY: z.string().default(''),
  /** Optional socks5:// or http(s):// proxy for the AI calls. */
  SUPPLIER_AI_PROXY_URL: z.string().default(''),
  /** Telegram user account that reads suppliers' channels (from my.telegram.org + scripts/telegram-login.mjs). */
  TELEGRAM_API_ID: z.coerce.number().int().min(0).default(0),
  TELEGRAM_API_HASH: z.string().default(''),
  TELEGRAM_USER_SESSION: z.string().default(''),
  /** socks5://host:port for the Telegram user client; falls back to the Telegram bot proxy setting. */
  TELEGRAM_USER_PROXY_URL: z.string().default(''),
  /** How often suppliers' channels are checked for a new list; 0 turns checking off. */
  SUPPLIER_TELEGRAM_POLL_SECONDS: z.coerce.number().int().min(0).max(86_400).default(300),
  /** How often every tracked product's sites are read for price and stock; 0 turns it off. */
  TRACKING_SYNC_INTERVAL_SECONDS: z.coerce.number().int().min(0).max(86_400).default(1800),

  /**
   * In-store sales: the shop's Sepidar (SQL Server) connection string, ADO
   * style (Server=host,port;User Id=…;Password=…;Encrypt=False). Use a login
   * that can only read. The database named in it is ignored; see below.
   */
  SEPIDAR_DATABASE_URL: z.string().default(''),
  /**
   * Comma-separated Sepidar databases, oldest system first (the last one is the
   * current system, earlier ones are archives). Empty: every database on the
   * server that has Sepidar's sales tables, ordered by their fiscal years.
   */
  SEPIDAR_DATABASES: z.string().default(''),
  /** Minutes between in-store sales syncs; 0 turns the schedule off (the admin button still works). */
  SEPIDAR_SYNC_MINUTES: z.coerce.number().int().min(0).max(1440).default(15),
  /** Tehran units shown for a phone priced from a supplier's Telegram list, which gives no quantity. */
  SUPPLIER_LIST_TEHRAN_STOCK: z.coerce.number().int().min(0).max(10_000).default(5),
  /** A supplier's list older than this sets no price and no stock. Channels rest on Fridays, so a day is too short. */
  SUPPLIER_LIST_MAX_AGE_HOURS: z.coerce.number().int().min(1).max(720).default(48),
  MELIPAYAMAK_USERNAME: z.string().default(''),
  MELIPAYAMAK_API_KEY: z.string().default(''),
  MELIPAYAMAK_FROM: z.string().default(''),
  MELIPAYAMAK_BASE_URL: z.string().url().default('https://rest.payamak-panel.com/api/SendSMS'),
  MELIPAYAMAK_PATTERN_BASE_URL: z.string().url().default('https://rest.payamak-panel.com/api/SendSMS/BaseServiceNumber'),
  MELIPAYAMAK_OTP_BODY_ID: z.string().default('556182'),
  SMSIR_API_KEY: z.string().default(''),
  SMSIR_LINE_NUMBER: z.string().default(''),
  SMSIR_BASE_URL: z.string().url().default('https://api.sms.ir'),
  SMSIR_OTP_TEMPLATE_ID: z.string().default(''),
  SMSIR_OTP_PARAMETER: z.string().default('PARAMETER1'),
  OTP_LENGTH: z.coerce.number().int().min(4).max(8).default(5),
  OTP_TTL_SECONDS: z.coerce.number().int().min(30).max(1800).default(180),
  OTP_RESEND_SECONDS: z.coerce.number().int().min(10).max(600).default(60),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  OTP_MAX_PER_HOUR: z.coerce.number().int().min(1).max(50).default(6),

  /* --- Storage: local disk, or S3-compatible object storage (Hamravesh) --- */
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  /** s3: e.g. https://<endpoint from the provider>; path-style addressing by default. */
  S3_ENDPOINT: z.string().default(''),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().default(''),
  S3_ACCESS_KEY_ID: z.string().default(''),
  S3_SECRET_ACCESS_KEY: z.string().default(''),
  S3_FORCE_PATH_STYLE: bool.default(true),
  /** Copy files still on the local disk into the bucket when the API starts. */
  S3_SYNC_ON_START: bool.default(true),
  STORAGE_ROOT: z.string().default('./storage'),
  /** Must stay outside every public web root; defaults to a sibling of STORAGE_ROOT. */
  PRIVATE_STORAGE_ROOT: z.string().optional(),
  /** Public base the browser uses to fetch uploads; the API serves it itself by default. */
  STORAGE_PUBLIC_URL: z.string().default('/uploads'),
  UPLOAD_MAX_BYTES: z.coerce.number().int().min(1024).default(15 * 1024 * 1024),
  /** Periodically copy remote product images into local storage. */
  PRODUCT_IMAGE_MIRROR_ENABLED: bool.default(true),
  PRODUCT_IMAGE_MIRROR_INTERVAL_SECONDS: z.coerce.number().int().min(0).max(86400).default(300),
  PRODUCT_IMAGE_MIRROR_BATCH_SIZE: z.coerce.number().int().min(1).max(1000).default(100),
  PRODUCT_IMAGE_MIRROR_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(4),

  /* --- Google Sheets --- */
  SHEETS_ENABLED: bool.default(false),
  SHEETS_SPREADSHEET_ID: z.string().default(''),
  /** Path to the service-account JSON, or the JSON itself in SHEETS_CREDENTIALS_JSON. */
  SHEETS_CREDENTIALS_FILE: z.string().default('./service-account.json'),
  SHEETS_CREDENTIALS_JSON: z.string().default(''),
  SHEETS_SYNC_INTERVAL_SECONDS: z.coerce.number().int().min(0).max(86400).default(300),
  /** Push orders and users up to the sheet too, not just the catalogue. */
  SHEETS_SYNC_PRIVATE_DATA: bool.default(true),

  /** Bootstrap admin — the first phone number that may enter /admin. */
  ADMIN_PHONES: z.string().default(''),
  /**
   * Optional admin sign-in without SMS: a username and password kept only in
   * the environment. Both must be set (password at least 12 characters) to
   * turn it on. It signs in as ADMIN_LOGIN_PHONE, else the first ADMIN_PHONES
   * number, else the oldest admin account.
   */
  ADMIN_LOGIN_USERNAME: z.string().trim().default(''),
  ADMIN_LOGIN_PASSWORD: z.string().default(''),
  ADMIN_LOGIN_PHONE: z.string().trim().default(''),

  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  TRUST_PROXY: bool.default(false),

  /* --- CRM Integration --- */
  CRM_API_BASE: z.string().default(''),
  CRM_API_KEY: z.string().default(''),
  CRM_BUSINESS_ID: z.coerce.number().int().min(1).default(1),
  CRM_WEBHOOK_SECRET: z.string().default(''),
  CRM_SYNC_ENABLED: bool.default(true),
  CRM_SYNC_DEBOUNCE_MS: z.coerce.number().int().min(0).default(500),
  CRM_PRODUCT_SYNC_INTERVAL_SECONDS: z.coerce.number().int().min(15).max(86400).default(60),

  /* --- Zohal identity and financial inquiry --- */
  ZOHAL_API_TOKEN: z.string().default(''),
  ZOHAL_API_BASE_URL: z.string().url().default('https://service.zohal.io/api/v0'),
  ZOHAL_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(15000),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  • ${i.path.join('.')}: ${i.message}`).join('\n');

  console.error(`\nInvalid environment configuration:\n${issues}\n\nCopy .env.example to .env and fill it in.\n`);
  process.exit(1);
}

export const env = parsed.data;

export const isProd = env.NODE_ENV === 'production';

export const corsOrigins = env.CORS_ORIGINS.split(',')
  .map((s) => s.trim())
  .filter(Boolean);

export const adminPhones = env.ADMIN_PHONES.split(',')
  .map((s) => s.trim())
  .filter(Boolean);
