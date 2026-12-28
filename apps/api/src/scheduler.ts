import type { FastifyBaseLogger } from 'fastify';
import { SYNC_ENTITIES } from '@tamas/shared';
import { env } from './env.js';
import { isCrmProductSyncRunning, processPendingCrmProductSync } from './services/crm-product-sync.js';
import { pruneSessions } from './services/auth.js';
import { pruneOtpCodes } from './services/otp.js';
import { pruneCustomerBotSessions } from './services/customer-bot-deps.js';
import { isProductImageMirrorRunning, mirrorProductImages } from './services/product-image-mirror.js';
import { isSyncRunning, pruneConflicts, runSync } from './services/sheets/sync.js';
import { sendDueInstallmentReceiptReminders } from './services/installment-receipts.js';
import { runScheduledTelegramBackup } from './services/telegram-backup.js';
import { processNativeCampaigns } from './services/native-campaigns.js';
import { processSmsCampaigns } from './services/sms-campaigns.js';
import { runRankSms } from './services/campaign-rank-sms.js';
import { runLoyaltyJob } from './services/loyalty/sms.js';
import { expireSettlementGroups, refundClosedSettlementGroups } from './services/settlement-groups.js';
import { pollSmsInbox } from './services/sms-inbox.js';
import { checkAllSupplierChannels } from './services/suppliers.js';
import { syncAllTrackedProducts } from './services/product-tracking-sync.js';
import { pruneFunnelEvents, runFunnelAutomation } from './services/funnel.js';
import { expireUnpaidOrders } from './services/order-payment-window.js';
import { syncKermanPriceRule } from './services/settings.js';
import { runScheduledSepidarSync } from './services/sepidar/sync.js';

/**
 * Background work: the periodic Sheets pass plus the small housekeeping jobs.
 * Everything here is best-effort — a failure is logged and the next tick tries
 * again rather than taking the API down with it.
 */
export function startScheduler(log: FastifyBaseLogger): () => void {
  const timers: NodeJS.Timeout[] = [];
  let mirrorRetry: NodeJS.Timeout | undefined;
  const nativeCampaigns = async () => {
    try { await processNativeCampaigns(); } catch (err) { log.error({ err }, 'app notification queue failed'); }
  };
  timers.push(setTimeout(() => void nativeCampaigns(), 5_000));
  timers.push(setInterval(() => void nativeCampaigns(), 3_000));
  const smsCampaigns = async () => {
    try { await processSmsCampaigns(); } catch (err) { log.error({ err }, 'sms campaign queue failed'); }
  };
  timers.push(setTimeout(() => void smsCampaigns(), 7_000));
  timers.push(setInterval(() => void smsCampaigns(), 3_000));
  const rankSms = async () => {
    try {
      const result = await runRankSms();
      if (result?.queued) log.info({ queued: result.queued }, 'campaign rank sms queued');
    } catch (err) { log.error({ err }, 'campaign rank sms failed'); }
  };
  timers.push(setTimeout(() => void rankSms(), 120_000));
  timers.push(setInterval(() => void rankSms(), 10 * 60 * 1000));

  // Customer club: levels follow purchases without anyone opening a page, then the texts that calls for.
  let loyaltyRunning = false;
  const loyalty = async () => {
    if (loyaltyRunning) return;
    loyaltyRunning = true;
    try {
      const result = await runLoyaltyJob();
      if (result && (result.changed || result.queued)) log.info(result, 'customer club updated');
    } catch (err) { log.error({ err }, 'customer club job failed'); } finally { loyaltyRunning = false; }
  };
  timers.push(setTimeout(() => void loyalty(), 40_000));
  timers.push(setInterval(() => void loyalty(), 2 * 60 * 1000));

  // Kerman prices follow the admin's rule; pick up a change saved on another replica.
  const kermanRule = () => void syncKermanPriceRule().catch((err) => log.warn({ err }, 'kerman price rule sync failed'));
  kermanRule();
  timers.push(setInterval(kermanRule, 30_000));

  // Reservation baskets: cancel the ones past their deadline, then pay back closed ones on their refund date.
  const settlements = async () => {
    try {
      const closed = await expireSettlementGroups();
      if (closed.expired || closed.cancelled) log.info(closed, 'settlement baskets closed');
      const refunds = await refundClosedSettlementGroups();
      if (refunds.refunded) log.info(refunds, 'settlement deposits refunded');
    } catch (err) { log.error({ err }, 'settlement basket job failed'); }
  };
  timers.push(setTimeout(() => void settlements(), 45_000));
  timers.push(setInterval(() => void settlements(), 60_000));

  // Customer invoices left unpaid 10 minutes after they were placed: cancel them and return their stock.
  let paymentWindowRunning = false;
  const paymentWindow = async () => {
    if (paymentWindowRunning) return;
    paymentWindowRunning = true;
    try {
      await expireUnpaidOrders(log);
    } catch (err) {
      log.error({ err }, 'unpaid invoice expiry failed');
    } finally {
      paymentWindowRunning = false;
    }
  };
  timers.push(setTimeout(() => void paymentWindow(), 50_000));
  timers.push(setInterval(() => void paymentWindow(), 60_000));

  // In-store sales: copy Sepidar's invoices, receipts and balances for the customer panel.
  // The connection, switch and interval live in the admin settings, so check every minute.
  const sepidar = async () => {
    try {
      const result = await runScheduledSepidarSync();
      if (result?.started) log.info({ runId: result.runId }, 'sepidar in-store sync started');
    } catch (err) {
      log.warn({ err }, 'sepidar in-store sync could not start');
    }
  };
  timers.push(setTimeout(() => void sepidar(), 75_000));
  timers.push(setInterval(() => void sepidar(), 60_000));

  if (env.PAYAMRESAN_INBOX_POLL_SECONDS > 0) {
    const smsInbox = async () => {
      try {
        const report = await pollSmsInbox();
        if (report.stored > 0) log.info(report, 'incoming SMS stored');
      } catch (err) {
        // PayamResanError carries no key or request body, only the provider code.
        log.warn({ err }, 'incoming SMS poll failed');
      }
    };
    timers.push(setTimeout(() => void smsInbox(), 20_000));
    timers.push(setInterval(() => void smsInbox(), env.PAYAMRESAN_INBOX_POLL_SECONDS * 1000));
  }

  if (env.SUPPLIER_TELEGRAM_POLL_SECONDS > 0) {
    // Suppliers' channels: a new price-list post is downloaded, read by AI and matched.
    const supplierChannels = async () => {
      try {
        const result = await checkAllSupplierChannels();
        if (Array.isArray(result)) {
          const fresh = result.reduce((n, r) => n + r.newLists.length + r.updatedLists.length, 0);
          if (fresh > 0) log.info({ fresh }, 'supplier price lists received');
          for (const r of result) if (r.error) log.warn({ supplierId: r.supplierId, error: r.error }, 'supplier channel check failed');
        }
      } catch (err) {
        log.warn({ err }, 'supplier channel check failed');
      }
    };
    timers.push(setTimeout(() => void supplierChannels(), 60_000));
    timers.push(setInterval(() => void supplierChannels(), env.SUPPLIER_TELEGRAM_POLL_SECONDS * 1000));
  }

  if (env.TRACKING_SYNC_INTERVAL_SECONDS > 0) {
    // Tracking sites: their price sets phone prices and their stock the Tehran warehouse.
    const trackingSync = async () => {
      try {
        const report = await syncAllTrackedProducts({ pauseMs: 1_000 });
        if (report && report.total > 0) log.info({ total: report.total, failed: report.errors.length }, 'tracking sites read');
        for (const error of report?.errors ?? []) log.warn(error, 'tracking site read failed');
      } catch (err) {
        log.warn({ err }, 'tracking sync failed');
      }
    };
    timers.push(setTimeout(() => void trackingSync(), 90_000));
    timers.push(setInterval(() => void trackingSync(), env.TRACKING_SYNC_INTERVAL_SECONDS * 1000));
    log.info(`tracking sites read every ${env.TRACKING_SYNC_INTERVAL_SECONDS}s`);
  }

  if (env.SHEETS_ENABLED && env.SHEETS_SYNC_INTERVAL_SECONDS > 0) {
    const interval = env.SHEETS_SYNC_INTERVAL_SECONDS * 1000;
    const tick = async () => {
      if (isSyncRunning()) return;
      try {
        const report = await runSync({ direction: 'both', entities: [...SYNC_ENTITIES], dryRun: false });
        const totals = report.entities.reduce(
          (acc, e) => ({ pulled: acc.pulled + e.pulled, pushed: acc.pushed + e.pushed }),
          { pulled: 0, pushed: 0 },
        );
        if (totals.pulled > 0 || totals.pushed > 0) log.info({ totals }, 'sheets sync finished');
      } catch (err) {
        log.error({ err }, 'sheets sync failed');
      }
    };
    // Give the process a moment to finish booting before the first pass.
    timers.push(setTimeout(() => void tick(), 15_000));
    timers.push(setInterval(() => void tick(), interval));
    log.info(`sheets sync scheduled every ${env.SHEETS_SYNC_INTERVAL_SECONDS}s`);
  }

  if (env.PRODUCT_IMAGE_MIRROR_ENABLED && env.PRODUCT_IMAGE_MIRROR_INTERVAL_SECONDS > 0) {
    const interval = env.PRODUCT_IMAGE_MIRROR_INTERVAL_SECONDS * 1000;
    const mirrorImages = async () => {
      if (isProductImageMirrorRunning()) return;
      // Both jobs start on the same 300s beat, so skipping while the sheets
      // pass runs used to skip every time; try again once it has finished.
      if (isSyncRunning()) {
        mirrorRetry ??= setTimeout(() => {
          mirrorRetry = undefined;
          void mirrorImages();
        }, 30_000);
        return;
      }
      try {
        const report = await mirrorProductImages();
        if (report.localizedImages > 0 || report.failedImages > 0) {
          log.info({
            localized: report.localizedImages,
            failed: report.failedImages,
            remainingProducts: report.remainingProducts,
          }, 'product image mirror finished');
        }
      } catch (err) {
        log.warn({ err }, 'product image mirror failed');
      }
    };
    timers.push(setTimeout(() => void mirrorImages(), 30_000));
    timers.push(setInterval(() => void mirrorImages(), interval));
    log.info(`product image mirror scheduled every ${env.PRODUCT_IMAGE_MIRROR_INTERVAL_SECONDS}s`);
  }

  if (env.CRM_SYNC_ENABLED && env.CRM_PRODUCT_SYNC_INTERVAL_SECONDS > 0) {
    const interval = env.CRM_PRODUCT_SYNC_INTERVAL_SECONDS * 1000;
    const syncCrmProducts = async () => {
      if (isCrmProductSyncRunning()) return;
      try {
        const report = await processPendingCrmProductSync();
        if (report.processed > 0) log.info(report, 'CRM product sync finished');
      } catch (err) {
        log.warn({ err }, 'CRM product sync failed');
      }
    };
    timers.push(setTimeout(() => void syncCrmProducts(), 45_000));
    timers.push(setInterval(() => void syncCrmProducts(), interval));
    log.info(`CRM product sync scheduled every ${env.CRM_PRODUCT_SYNC_INTERVAL_SECONDS}s`);
  }

  const installmentReminders = async () => {
    try {
      await sendDueInstallmentReceiptReminders(log);
    } catch (err) {
      log.warn({ err }, 'installment receipt reminder task failed');
    }
  };
  timers.push(setTimeout(() => void installmentReminders(), 20_000));
  timers.push(setInterval(() => void installmentReminders(), 15 * 60 * 1000));

  const telegramBackup = async () => {
    try {
      const result = await runScheduledTelegramBackup();
      if (result) {
        log.info({
          fileName: result.fileName,
          size: result.size,
          tables: result.tableCount,
          rows: result.rowCount,
          group: result.groupName,
          storageKey: result.storageKey,
          warnings: result.warnings,
        }, 'daily database backup done');
      }
    } catch (err) {
      log.error({ err }, 'daily Telegram backup failed');
    }
  };
  // Sales funnel: abandoned carts, unpaid orders and browse nudges (daytime only).
  let funnelRunning = false;
  const funnelFollowUps = async () => {
    if (funnelRunning) return;
    funnelRunning = true;
    try {
      await runFunnelAutomation(log);
    } catch (err) {
      log.warn({ err }, 'sales funnel follow-ups failed');
    } finally {
      funnelRunning = false;
    }
  };
  timers.push(setTimeout(() => void funnelFollowUps(), 45_000));
  timers.push(setInterval(() => void funnelFollowUps(), 5 * 60 * 1000));
  timers.push(setInterval(() => void pruneFunnelEvents().catch((err) => log.warn({ err }, 'funnel event prune failed')), 24 * 60 * 60 * 1000));

  timers.push(setTimeout(() => void telegramBackup(), 30_000));
  timers.push(setInterval(() => void telegramBackup(), 60_000));

  const housekeeping = async () => {
    try {
      const [sessions, otps, conflicts, botSessions] = await Promise.all([pruneSessions(), pruneOtpCodes(), pruneConflicts(), pruneCustomerBotSessions()]);
      if (sessions + otps + conflicts + botSessions > 0) log.debug({ sessions, otps, conflicts, botSessions }, 'housekeeping pruned rows');
    } catch (err) {
      log.warn({ err }, 'housekeeping failed');
    }
  };
  timers.push(setTimeout(() => void housekeeping(), 60_000));
  timers.push(setInterval(() => void housekeeping(), 6 * 3600 * 1000));

  return () => {
    if (mirrorRetry) clearTimeout(mirrorRetry);
    for (const t of timers) {
      clearTimeout(t);
      clearInterval(t);
    }
  };
}
