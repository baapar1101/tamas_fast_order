import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { priceListsConfigSchema } from '@tamas/shared';
import { badRequest, notFound } from '../../lib/errors.js';
import { renderPriceListImages } from '../../services/price-list-image.js';
import { logAction } from '../../services/audit.js';
import { publishPriceListsToGroup } from '../../services/price-list-telegram.js';
import { getPriceListsConfig, priceList, priceListSummaries, savePriceListsConfig } from '../../services/price-lists.js';
import { getTelegramConfig } from '../../services/telegram.js';

/** Telegram groups an admin can publish price lists to (names only, never chat ids). */
async function telegramGroups() {
  const config = await getTelegramConfig();
  return {
    enabled: config.enabled && Boolean(config.botToken),
    groups: config.groups.filter((group) => group.enabled).map((group) => ({ id: group.id, name: group.name })),
  };
}

/** Which categories and brands make up each public price list, and where Telegram copies go. */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requirePermission('manage_products'));

  app.get('/admin/price-lists', async () => ({
    ok: true,
    config: await getPriceListsConfig(),
    summaries: await priceListSummaries(),
    telegram: await telegramGroups(),
  }));

  app.put('/admin/price-lists', async (req) => {
    const config = priceListsConfigSchema.parse(req.body);
    await savePriceListsConfig(config);
    await logAction(req.currentUser!.id, 'UPDATE_PRICE_LISTS', 'settings', 'price_lists', {
      lists: config.lists.map((list) => `${list.id}:${list.enabled ? 'on' : 'off'}`),
      telegramGroup: config.telegram.groupId,
      autoPublish: config.telegram.autoPublish,
    });
    return { ok: true, config, summaries: await priceListSummaries(), telegram: await telegramGroups(), message: 'لیست‌های قیمت ذخیره شد.' };
  });

  /** The list as the template image, to check it or post it by hand. `theme` overrides the hour. */
  app.get('/admin/price-lists/:id/image', async (req, reply) => {
    const { id } = z.object({ id: z.string().trim().max(40) }).parse(req.params);
    const query = z.object({
      theme: z.enum(['day', 'night']).optional(),
      page: z.coerce.number().int().min(1).max(50).default(1),
    }).parse(req.query);
    const list = await priceList(id, { showPrices: true });
    if (!list) throw notFound('این لیست قیمت پیدا نشد یا غیرفعال است.');
    const images = await renderPriceListImages(list, query.theme ? { theme: query.theme } : {});
    const image = images[query.page - 1];
    if (!image) throw notFound(images.length ? 'این صفحه از تصویر لیست وجود ندارد.' : 'در این لیست کالای موجودی با قیمت نیست.');
    reply.header('cache-control', 'private, no-store');
    reply.header('x-image-pages', String(images.length));
    reply.header('content-disposition', `inline; filename="${image.fileName}"`);
    return reply.type(image.mimeType).send(image.buffer);
  });

  app.post('/admin/price-lists/publish', async (req) => {
    try {
      const result = await publishPriceListsToGroup();
      await logAction(req.currentUser!.id, 'PUBLISH_PRICE_LISTS', 'settings', 'price_lists', result);
      return { ok: true, ...result, message: `${result.lists.toLocaleString('fa-IR')} لیست قیمت به «${result.groupName}» ارسال شد.` };
    } catch (error) {
      throw badRequest(`ارسال به تلگرام ناموفق بود: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
};

export default routes;
