import { mkdir } from 'node:fs/promises';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { corsOrigins, env, isProd } from './env.js';
import { AppError } from './lib/errors.js';
import { clientErrorResponse } from './lib/client-error.js';
import authPlugin from './plugins/auth.js';
import { storage } from './services/storage/index.js';
import { registerBucketUploads } from './routes/bucket-uploads.js';
import privateFileRoutes, { guardLegacyUpload } from './routes/private-files.js';
import { ensurePrivateStorage } from './services/private-storage.js';
import documentRecoveryRoutes from './routes/document-recovery.js';

import adminDashboard from './routes/admin/dashboard.js';
import adminOrders from './routes/admin/orders.js';
import adminProducts from './routes/admin/products.js';
import adminSync from './routes/admin/sync.js';
import adminTaxonomy from './routes/admin/taxonomy.js';
import adminUploads from './routes/admin/uploads.js';
import adminAndroidRelease, { registerAndroidDownloads } from './routes/admin/android-release.js';
import adminUsers from './routes/admin/users.js';
import adminSlides from './routes/admin/slides.js';
import adminLanding from './routes/admin/landing.js';
import adminFlashSale from './routes/admin/flash-sale.js';
import adminFestival from './routes/admin/festival.js';
import adminPointsCampaign from './routes/admin/points-campaign.js';
import adminLoyalty from './routes/admin/loyalty.js';
import loyaltyRoutes from './routes/loyalty.js';
import adminAppearance from './routes/admin/appearance.js';
import adminPriceLists from './routes/admin/price-lists.js';
import adminWarehouses from './routes/admin/warehouses.js';
import adminAttributes from './routes/admin/attributes.js';
import adminFinancial from './routes/admin/financial.js';
import adminComments from './routes/admin/comments.js';
import nativeRoutes from './routes/native.js';
import adminAnalytics from './routes/admin/analytics.js';
import adminProductContentImport from './routes/admin/product-content-import.js';
import adminTrackingSites from './routes/admin/tracking-sites.js';
import { accessGroupsRoutes } from './routes/admin/access-groups.js';
import { smsRoutes } from './routes/admin/sms.js';
import { settlementRoutes } from './routes/admin/settlements.js';
import settlementCustomerRoutes from './routes/settlement.js';
import { smsInboxRoutes } from './routes/admin/sms-inbox.js';
import { supplierRoutes } from './routes/admin/suppliers.js';
import { supplierConfigRoutes } from './routes/admin/supplier-config.js';
import authRoutes from './routes/auth.js';
import catalogRoutes from './routes/catalog.js';
import seoRoutes from './routes/seo.js';
import orderRoutes from './routes/orders.js';
import paymentRoutes from './routes/payment.js';
import walletRoutes from './routes/wallet.js';
import inStoreRoutes from './routes/in-store.js';
import { adminSepidarRoutes } from './routes/admin/sepidar.js';
import adminWalletRoutes from './routes/admin/wallets.js';
import crmRoutes from './routes/crm.js';

import creditRoutes from './routes/credit.js';
import { adminInstallmentScheduleRoutes } from './routes/admin/installment-schedules.js';
import adminCreditRoutes from './routes/admin/credit.js';
import adminChequePlanRoutes from './routes/admin/cheque-plan.js';
import telegramRoutes from './routes/telegram.js';
import customerTelegramRoutes from './routes/customer-telegram.js';
import discountRoutes from './routes/discounts.js';
import adminDiscountRoutes from './routes/admin/discounts.js';
import customerBaleRoutes from './routes/customer-bale.js';
import adminNativeCampaignRoutes from './routes/admin/native-campaigns.js';
import funnelRoutes from './routes/funnel.js';
import adminFunnelRoutes from './routes/admin/funnel.js';

export async function buildApp(): Promise<FastifyInstance> {

  const app = Fastify({
    logger: isProd
      ? { level: env.LOG_LEVEL }
      : { level: env.LOG_LEVEL, transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss' } } },
    trustProxy: env.TRUST_PROXY,
    bodyLimit: 2 * 1024 * 1024,
  });

  await app.register(helmet, {
    // Uploaded images are served from this origin and embedded by the SPA on
    // another one, so the cross-origin resource policy has to allow it.
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: false,
  });

  await app.register(cors, {
    origin: corsOrigins.includes('*') ? true : corsOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  await app.register(cookie);

  const publicUploadsPrefix = `${env.STORAGE_PUBLIC_URL.replace(/\/$/, '')}/`;
  await app.register(rateLimit, {
    global: true,
    // Mobile carriers put many customers behind one address, and one catalog
    // page alone pulls dozens of images; sensitive routes keep their own,
    // much tighter per-route limits (OTP, orders, payment, wallet…).
    max: 1200,
    timeWindow: '1 minute',
    // Public product/slide images are plain file reads — counting them against
    // the API budget made the catalog request fail with 429 after a deploy.
    allowList: (req) => (req.method === 'GET' || req.method === 'HEAD') && req.url.startsWith(publicUploadsPrefix),
    // Behind a proxy the client IP arrives in a header; `trustProxy` decides
    // whether Fastify believes it.
    keyGenerator: (req) => req.ip,
  });

  await app.register(multipart, {
    limits: { fileSize: env.UPLOAD_MAX_BYTES, files: 20 },
  });

  await app.register(authPlugin);
  await ensurePrivateStorage();
  app.addHook('onRequest', guardLegacyUpload);

  // Public uploads keep their /uploads/... addresses whichever driver stores
  // them: from the disk folder, or streamed from the bucket.
  const root = storage.localRoot();
  await mkdir(root, { recursive: true });
  if (storage.driver === 'local') {
    await app.register(fastifyStatic, {
      root,
      prefix: `${env.STORAGE_PUBLIC_URL.replace(/\/$/, '')}/`,
      decorateReply: false,
      maxAge: '30d',
      immutable: true,
    });
  } else {
    registerBucketUploads(app);
  }
  registerAndroidDownloads(app);

  app.get('/health', async () => ({ ok: true, uptime: process.uptime(), env: env.NODE_ENV }));


  /** One shape for every failure, so the client only ever parses `{ ok, error }`. */
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      const first = err.issues[0];
      return reply.status(400).send({
        ok: false,
        code: 'validation_error',
        error: first?.message ?? 'ورودی نامعتبر است.',
        details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }

    if (err instanceof AppError) {
      return reply.status(err.statusCode).send({ ok: false, code: err.code, error: err.message, ...err.extra });
    }

    if ((err as { statusCode?: number }).statusCode === 429) {
      return reply
        .status(429)
        .send({ ok: false, code: 'too_many_requests', error: 'تعداد درخواست‌ها بیش از حد مجاز است. کمی بعد تلاش کنید.' });
    }

    const status = (err as { statusCode?: number }).statusCode;
    const clientError = typeof status === 'number' ? clientErrorResponse(status) : null;
    if (clientError && status) return reply.status(status).send(clientError);

    req.log.error({ err }, 'unhandled error');
    return reply.status(500).send({
      ok: false,
      code: 'internal_error',
      error: isProd ? 'خطای غیرمنتظره‌ای رخ داد. کمی بعد تلاش کنید.' : String((err as Error).message ?? err),
    });
  });

  app.setNotFoundHandler((_req, reply) => {
    reply.status(404).send({ ok: false, code: 'not_found', error: 'این آدرس وجود ندارد.' });
  });

  /*
   * Order matters: `await app.register()` boots the plugin subtree straight
   * away, so the error and not-found handlers have to exist on the root
   * before the /api routes are registered or they never reach them.
   */
  await app.register(
      async (api) => {
        await api.register(privateFileRoutes);
        await api.register(documentRecoveryRoutes);
        await api.register(catalogRoutes);
        await api.register(seoRoutes);
        await api.register(authRoutes);
        await api.register(telegramRoutes);
        await api.register(customerTelegramRoutes);
        await api.register(customerBaleRoutes);
        await api.register(orderRoutes);
        await api.register(paymentRoutes);
        await api.register(walletRoutes);
        await api.register(settlementCustomerRoutes);
        await api.register(discountRoutes);
        await api.register(loyaltyRoutes);
        await api.register(nativeRoutes);
        await api.register(adminNativeCampaignRoutes);
        await api.register(adminDashboard);
        await api.register(adminProducts);
        await api.register(adminTaxonomy);
        await api.register(adminOrders);
        await api.register(adminUsers);
        await api.register(adminUploads);
        await api.register(adminAndroidRelease);
        await api.register(adminSync);
        await api.register(adminSlides);
        await api.register(adminLanding);
        await api.register(adminFlashSale);
        await api.register(adminFestival);
        await api.register(adminPointsCampaign);
        await api.register(adminLoyalty);
        await api.register(adminAppearance);
        await api.register(adminPriceLists);
        await api.register(adminWarehouses);
        await api.register(adminAttributes);
        await api.register(adminFinancial);
        await api.register(adminComments);
        await api.register(adminAnalytics);
        await api.register(adminProductContentImport);
        await api.register(adminTrackingSites);
        await api.register(adminWalletRoutes);
        await api.register(adminDiscountRoutes);
        await api.register(accessGroupsRoutes);
        await api.register(smsRoutes);
        await api.register(settlementRoutes);
        await api.register(smsInboxRoutes);
        await api.register(supplierRoutes);
        await api.register(supplierConfigRoutes);
        await api.register(crmRoutes); // <-- CRM integration routes
        await api.register(creditRoutes);
        await api.register(adminCreditRoutes);
        await api.register(adminChequePlanRoutes);
        await api.register(adminInstallmentScheduleRoutes);
        await api.register(funnelRoutes);
        await api.register(adminFunnelRoutes);
        await api.register(inStoreRoutes);
        await api.register(adminSepidarRoutes);
      },
      { prefix: '/api' },
    );

  return app;
}
