import { and, asc, eq, gt, isNull } from 'drizzle-orm';
import * as xlsx from '@e965/xlsx';
import { isPhoneProduct } from '@tamas/shared';
import { db } from '../db/client.js';
import { categories, products } from '../db/schema.js';
import { matchedSupplierOffers, supplierVariantKey } from './mobile-supplier-prices.js';
import { sameSupplierColor, sameSupplierPhone } from './supplier-matching.js';
import { sendTelegramDocument, sendTelegramMessage } from './telegram.js';

export async function kermanStockWithoutSupplier() {
  const candidates = await db.select({
    id: products.id, productId: products.productId, sku: products.sku,
    title: products.title, color: products.color, colorEn: products.colorEn,
    price: products.price, kermanStock: products.kermanStock,
    categoryName: categories.name, categoryFaName: categories.faName,
  }).from(products).leftJoin(categories, eq(categories.id, products.categoryId))
    .where(and(eq(products.status, 'active'), eq(products.type, 'physical'), isNull(products.deletedAt),
      gt(products.kermanStock, 0), eq(products.tehranStock, 0)))
    .orderBy(asc(products.title), asc(products.productId));

  const byId = new Map(candidates.map((product) => [product.id, product]));
  const { lists, tracking } = await matchedSupplierOffers([...byId.keys()]);
  const stocked = new Set<number>();
  for (const row of lists) {
    const product = row.id == null ? undefined : byId.get(row.id);
    if (product && row.inStock && (!isPhoneProduct(product) ||
      (sameSupplierPhone(row.title, product.title) && sameSupplierColor(row.color, product)))) stocked.add(product.id);
  }
  for (const row of tracking) {
    const product = byId.get(row.id);
    if (product && (!isPhoneProduct(product) || row.variantKey === supplierVariantKey(product))) stocked.add(product.id);
  }
  return candidates.filter((product) => !stocked.has(product.id));
}

export function kermanPriceReportWorkbook(rows: Awaited<ReturnType<typeof kermanStockWithoutSupplier>>): Buffer {
  // Only product_id and the blank manual price column are read by the importer.
  const sheet = xlsx.utils.aoa_to_sheet([
    ['شناسه محصول', 'SKU مرجع', 'عنوان', 'رنگ', 'موجودی فعلی کرمان', 'قیمت فعلی سایت (تومان)', 'قیمت فروش (تومان)'],
    ...rows.map((row) => [row.productId, row.sku ?? '', row.title, row.color || row.colorEn || '', row.kermanStock, row.price || null, null]),
  ]);
  sheet['!cols'] = [20, 20, 54, 16, 20, 25, 23].map((wch) => ({ wch }));
  sheet['!autofilter'] = { ref: sheet['!ref']! };
  const book = xlsx.utils.book_new();
  book.Workbook = { Views: [{ RTL: true }] };
  xlsx.utils.book_append_sheet(book, sheet, 'قیمت‌گذاری کرمان');
  return Buffer.from(xlsx.write(book, { type: 'buffer', bookType: 'xlsx' }));
}

export async function sendKermanPriceReport(chatId: number, threadId?: number): Promise<void> {
  const rows = await kermanStockWithoutSupplier();
  if (!rows.length) {
    await sendTelegramMessage(chatId, 'کالای فعالی با موجودی کرمان و بدون موجودی تأییدشدهٔ تأمین‌کننده پیدا نشد.', undefined, threadId);
    return;
  }
  await sendTelegramDocument(chatId, {
    buffer: kermanPriceReportWorkbook(rows),
    fileName: 'kerman-manual-prices.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }, `<b>${rows.length.toLocaleString('fa-IR')} کالا برای بررسی قیمت کرمان</b>\nاین کالاها در کرمان موجودند و در داده‌های فعلی، موجودی تأییدشدهٔ تأمین‌کننده ندارند.\nستون «قیمت فروش (تومان)» را پر کنید و ردیف‌های قیمت‌گذاری‌شده را برای پیش‌نمایش به ربات برگردانید.`, threadId);
}
