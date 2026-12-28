import type { FastifyPluginAsync } from 'fastify';
import { and, count, gt, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { campaignCostsSchema, pointsCampaignConfigSchema, pointsCampaignPhase, searchExportSchema, yaldaLotteryCredit } from '@tamas/shared';
import { db } from '../../db/client.js';
import { products } from '../../db/schema.js';
import { badRequest } from '../../lib/errors.js';
import { logAction } from '../../services/audit.js';
import { campaignAnalysis, saveCampaignCosts, saveSearchExport } from '../../services/campaign-analysis.js';
import { invalidateCatalog } from '../../services/catalog.js';
import {
  campaignStandings,
  countLotteryEntrants,
  drawPointsCampaign,
  getPointsCampaignConfig,
  liveDrawView,
  savePointsCampaignConfig,
  yaldaNonMobileSpend,
} from '../../services/points-campaign.js';

/** The points campaign: settings, the full standings with contact details, and the draw. */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requirePermission('manage_settings'));

  app.get('/admin/points-campaign', async () => {
    const config = await getPointsCampaignConfig();
    const [standings, [withPoints], lotteryEntrants] = await Promise.all([
      campaignStandings(config),
      db.select({ n: count() }).from(products).where(and(isNull(products.deletedAt), gt(products.campaignPoints, 0))),
      countLotteryEntrants(config),
    ]);
    // What each customer would get if the lottery picked them.
    const spend = config.theme === 'yalda-1405' && config.startsAt && config.endsAt
      ? await yaldaNonMobileSpend(db, new Date(config.startsAt), new Date(config.endsAt)) : null;
    return {
      ok: true,
      config,
      phase: pointsCampaignPhase(config),
      productsWithPoints: Number(withPoints?.n ?? 0),
      standings: standings.slice(0, 500).map((row) => ({ ...row, lotteryCredit: spend ? yaldaLotteryCredit(spend.get(row.userId) ?? 0) : null })),
      participants: standings.length,
      lotteryEntrants,
    };
  });

  app.put('/admin/points-campaign', async (req) => {
    const next = pointsCampaignConfigSchema.parse(req.body);
    if (next.enabled && (!next.startsAt || !next.endsAt)) throw badRequest('برای روشن کردن کمپین، تاریخ شروع و پایان را وارد کنید.');
    const config = await savePointsCampaignConfig(next);
    invalidateCatalog();
    await logAction(req.currentUser!.id, 'UPDATE_POINTS_CAMPAIGN', 'settings', 'points_campaign', {
      enabled: config.enabled,
      startsAt: config.startsAt,
      endsAt: config.endsAt,
    });
    return { ok: true, config, phase: pointsCampaignPhase(config), message: 'تنظیمات کمپین ذخیره شد.' };
  });

  app.get('/admin/points-campaign/analysis', async () => ({ ok: true, analysis: await campaignAnalysis() }));

  app.put('/admin/points-campaign/analysis/search', async (req) => {
    const { period, data } = z.object({ period: z.enum(['current', 'previous']), data: searchExportSchema.nullable() }).parse(req.body);
    await saveSearchExport(period, data);
    await logAction(req.currentUser!.id, 'UPDATE_CAMPAIGN_SEARCH_REPORT', 'settings', 'points_campaign', { period, file: data?.fileName ?? null, from: data?.from ?? null, to: data?.to ?? null });
    return { ok: true, message: data ? 'گزارش گوگل اضافه شد.' : 'گزارش گوگل حذف شد.' };
  });

  app.put('/admin/points-campaign/analysis/costs', async (req) => {
    const costs = campaignCostsSchema.parse(req.body);
    await saveCampaignCosts(costs);
    await logAction(req.currentUser!.id, 'UPDATE_CAMPAIGN_COSTS', 'settings', 'points_campaign', costs);
    return { ok: true, message: 'هزینه‌های کمپین ذخیره شد.' };
  });

  app.get('/admin/points-campaign/live-draw', async () => ({ ok: true, view: await liveDrawView() }));

  app.post('/admin/points-campaign/draw', async (req) => {
    const { fingerprint } = z.object({ fingerprint: z.string().max(64).optional() }).parse(req.body ?? {});
    const draw = await drawPointsCampaign(fingerprint);
    await logAction(req.currentUser!.id, 'DRAW_POINTS_CAMPAIGN', 'settings', 'points_campaign', {
      winners: draw.winners.map((winner) => `${winner.kind}:${winner.userId}:${winner.points}`),
      entrants: draw.entrants,
      totalPoints: draw.totalPoints,
      ticket: draw.ticket,
      totalTickets: draw.totalTickets,
    });
    return { ok: true, draw, message: 'قرعه‌کشی انجام شد.' };
  });
};

export default routes;
