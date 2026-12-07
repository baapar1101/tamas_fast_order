import { count, desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { SYNC_ENTITIES, syncRunSchema } from '@tamas/shared';
import { db } from '../../db/client.js';
import { syncConflicts } from '../../db/schema.js';
import { env } from '../../env.js';
import { badRequest } from '../../lib/errors.js';
import { offsetOf } from '../../lib/pagination.js';
import { clearSyncError, isSyncRunning, readSyncState, runSync } from '../../services/sheets/sync.js';
import { isPriceStockSyncRunning, syncPriceStockFromSheet } from '../../services/sheets/price-stock-sync.js';
import { processExcelUpload } from '../../services/sheets/excel-sync.js';
import { logAction } from '../../services/audit.js';
import { schedulePriceListAutoPublish } from '../../services/price-list-telegram.js';
import * as xlsx from '@e965/xlsx';

const conflictQuery = z.object({
  entity: z.enum(SYNC_ENTITIES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(200).default(50),
});

interface ExcelUploadProgress {
  current: number;
  total: number;
  state: 'reading' | 'importing' | 'publishing' | 'done' | 'error';
  message?: string;
}

const excelUploadProgress = new Map<string, ExcelUploadProgress>();
let excelUploadRunning = false;
const excelJobIdSchema = z.string().trim().min(8).max(100).regex(/^[a-zA-Z0-9_-]+$/);

const routes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requirePermission('manage_settings'));

  app.get('/admin/sync/status', async () => {
    const state = await readSyncState();
    return {
      ok: true,
      enabled: env.SHEETS_ENABLED,
      running: isSyncRunning(),
      spreadsheetId: env.SHEETS_SPREADSHEET_ID,
      intervalSeconds: env.SHEETS_SYNC_INTERVAL_SECONDS,
      syncPrivateData: env.SHEETS_SYNC_PRIVATE_DATA,
      entities: state.map((s) => ({
        entity: s.entity,
        lastPulledAt: s.lastPulledAt?.toISOString() ?? null,
        lastPushedAt: s.lastPushedAt?.toISOString() ?? null,
        rowsPulled: s.rowsPulled,
        rowsPushed: s.rowsPushed,
        lastError: s.lastError,
      })),
    };
  });

  /** Runs a pass on demand. `dryRun` reports what would change without writing. */
  app.post('/admin/sync/run', async (req) => {
    if (!env.SHEETS_ENABLED) throw badRequest('همگام‌سازی گوگل شیت غیرفعال است (SHEETS_ENABLED=false).');
    const body = syncRunSchema.parse(req.body ?? {});
    const report = await runSync(body);
    await logAction(req.currentUser!.id, `sync:${body.direction}`, 'sheets', null, {
      dryRun: body.dryRun,
      entities: body.entities,
    });
    return { ok: true, report };
  });

  app.get('/admin/sync/conflicts', async (req) => {
    const q = conflictQuery.parse(req.query);
    const where = q.entity ? eq(syncConflicts.entity, q.entity) : undefined;

    const [rows, [total]] = await Promise.all([
      db
        .select()
        .from(syncConflicts)
        .where(where)
        .orderBy(desc(syncConflicts.createdAt))
        .limit(q.perPage)
        .offset(offsetOf(q)),
      db.select({ n: count() }).from(syncConflicts).where(where),
    ]);

    return {
      ok: true,
      items: rows.map((r) => ({
        id: r.id,
        entity: r.entity,
        entityKey: r.entityKey,
        field: r.field,
        dbValue: r.dbValue,
        sheetValue: r.sheetValue,
        resolvedTo: r.resolvedTo,
        createdAt: r.createdAt.toISOString(),
      })),
      total: Number(total?.n ?? 0),
      page: q.page,
      perPage: q.perPage,
    };
  });

  app.delete('/admin/sync/conflicts', async () => {
    await db.delete(syncConflicts);
    return { ok: true, message: 'تاریخچه تضادها پاک شد.' };
  });

  app.post('/admin/sync/clear-error', async (req) => {
    const { entity } = z.object({ entity: z.enum(SYNC_ENTITIES) }).parse(req.body);
    await clearSyncError(entity);
    return { ok: true };
  });

  /** Publish the site-owned product catalogue, including price and stock. */
  app.post('/admin/sync/price-stock', async (req) => {
    if (isPriceStockSyncRunning()) {
      throw badRequest('همگام‌سازی قیمت/موجودی در حال اجراست. صبر کنید.');
    }
    const report = await syncPriceStockFromSheet();
    await logAction(req.currentUser!.id, 'sync:price-stock', 'sheets', null, {
      updated: report.updated,
      skipped: report.skipped,
      totalRows: report.totalRows,
    });
    return { ok: true, report };
  });

  /** Returns the current status of the price-stock sync. */
  app.get('/admin/sync/price-stock/status', async () => {
    return { ok: true, running: isPriceStockSyncRunning() };
  });

  /** Download sample Excel for updating price/stock */
  app.get('/admin/sync/excel-template', async (req, reply) => {
    const wb = xlsx.utils.book_new();
    const ws = xlsx.utils.aoa_to_sheet([
      ['sku', 'price', 'kerman_stock', 'tehran_stock', 'stock'],
      ['1001', '1500000', '10', '5'],
      ['1002', '2000000', '0', '20'],
      ['1003', null, null, null, 0],
    ]);
    ws['!cols'] = Array.from({ length: 5 }, () => ({ wch: 15 }));
    xlsx.utils.book_append_sheet(wb, ws, 'Prices');
    const help = xlsx.utils.aoa_to_sheet([
      ['ستون', 'نام فارسی هم قبول است', 'توضیح'],
      ['sku', 'کد کالا', 'کد کالا مثل سپیدار. اگر صفر اول افتاده باشد خودکار برمی‌گردد.'],
      ['product_id', 'شناسه محصول', 'اختیاری: برای کالاهایی که در سایت کد کالا ندارند.'],
      ['price', 'قیمت (ریال)', 'قیمت به ریال.'],
      ['price_toman', 'قیمت (تومان)', 'به جای price، اگر قیمت‌ها تومانی است. فقط یکی از این دو ستون.'],
      ['kerman_stock', 'موجودی کرمان', 'موجودی کل سایت = کرمان + تهران.'],
      ['tehran_stock', 'موجودی تهران', ''],
      ['stock', 'تعداد یا موجودی کل', 'برای ناموجود کردن، صفر بنویسید و خانه‌های موجودی کرمان و تهران را خالی یا صفر بگذارید. عدد مثبت بدون ستون‌های انبار به‌عنوان موجودی سایت ثبت می‌شود.'],
      ['', '', 'خانهٔ خالی یعنی تغییر نکند. قیمت صفر رد می‌شود. پیش از اعمال، پیش‌نمایش تغییرات نشان داده می‌شود.'],
    ]);
    help['!cols'] = [{ wch: 14 }, { wch: 22 }, { wch: 80 }];
    xlsx.utils.book_append_sheet(wb, help, 'راهنما');

    const raw = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const buffer = Buffer.from(raw);
    
    reply.header('Content-Disposition', 'attachment; filename="price-update-template.xlsx"');
    reply.header('Content-Length', buffer.length);
    reply.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return reply.send(buffer);
  });

  /** Upload Excel to update the site DB first, then publish external mirrors. */
  app.post('/admin/sync/excel-upload', async (req, reply) => {
    if (isPriceStockSyncRunning()) {
      throw badRequest('همگام‌سازی قیمت/موجودی در حال اجراست. صبر کنید.');
    }

    // ?dryRun=1 only previews; applying sends back the preview's planHash so
    // nothing is written if the file or the site changed in between.
    const { jobId, dryRun, planHash } = z.object({
      jobId: excelJobIdSchema.optional(),
      dryRun: z.enum(['1', 'true']).optional(),
      planHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    }).parse(req.query ?? {});
    const preview = Boolean(dryRun);
    if (!preview && excelUploadRunning) throw badRequest('یک فایل اکسل دیگر در حال اعمال است. صبر کنید.');
    if (jobId) excelUploadProgress.set(jobId, { current: 0, total: 0, state: 'reading' });
    const file = await req.file();
    if (!file) {
      throw badRequest('فایلی برای آپلود انتخاب نشده است.');
    }

    const buffer = await file.toBuffer();
    let report: Awaited<ReturnType<typeof processExcelUpload>>;
    if (!preview) excelUploadRunning = true;
    try {
      report = await processExcelUpload(buffer, {
        dryRun: preview,
        expectedPlanHash: planHash,
        onProgress: jobId ? (current, total) => {
          excelUploadProgress.set(jobId, { current, total, state: current < total ? 'importing' : 'publishing' });
        } : undefined,
      });
      if (jobId) excelUploadProgress.set(jobId, { current: report.updated, total: report.updated, state: 'done' });
    } catch (error) {
      if (jobId) excelUploadProgress.set(jobId, {
        current: excelUploadProgress.get(jobId)?.current ?? 0,
        total: excelUploadProgress.get(jobId)?.total ?? 0,
        state: 'error',
        message: error instanceof Error ? error.message : 'ورود فایل ناموفق بود.',
      });
      throw error;
    } finally {
      if (!preview) excelUploadRunning = false;
      if (jobId) setTimeout(() => excelUploadProgress.delete(jobId), 5 * 60_000).unref();
    }
    if (preview) return { ok: true, report };

    await logAction(req.currentUser!.id, 'sync:excel-upload', 'sheets', null, {
      updated: report.updated,
      skipped: report.skipped,
      totalRows: report.totalRows,
    });
    if (report.updated > 0) schedulePriceListAutoPublish();

    return { ok: true, report };
  });

  app.get('/admin/sync/excel-upload/status/:jobId', async (req) => {
    const { jobId } = z.object({ jobId: excelJobIdSchema }).parse(req.params);
    return {
      ok: true,
      progress: excelUploadProgress.get(jobId) ?? { current: 0, total: 0, state: 'reading' },
    };
  });
};

export default routes;
