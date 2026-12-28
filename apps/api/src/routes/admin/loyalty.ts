import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { LOYALTY_TIER_IDS, loyaltyConfigSchema, loyaltyCorrectionSchema, loyaltyPhase } from '@tamas/shared';
import { notFound } from '../../lib/errors.js';
import { logAction } from '../../services/audit.js';
import { correctMember, getLoyaltyConfig, refreshMember, saveLoyaltyConfig, sweepMembers } from '../../services/loyalty/index.js';
import { loyaltyHistory, loyaltyMemberDetail, loyaltyMemberList, loyaltyReport } from '../../services/loyalty/report.js';
import { previewLoyaltySms } from '../../services/loyalty/sms.js';

const listQuery = z.object({
  q: z.string().trim().max(100).default(''),
  level: z.enum([...LOYALTY_TIER_IDS, 'regular', 'near', 'all']).default('all'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(20),
});
const userParam = z.object({ userId: z.coerce.number().int().positive() });

/** The customer club: report, members, corrections with their reason, history and settings. */
const routes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requirePermission('manage_settings'));

  app.get('/admin/loyalty', async () => {
    const config = await getLoyaltyConfig();
    return { ok: true, config, report: await loyaltyReport(config) };
  });

  app.put('/admin/loyalty', async (req) => {
    const next = loyaltyConfigSchema.parse(req.body);
    const previous = await getLoyaltyConfig();
    const config = await saveLoyaltyConfig(next);
    await logAction(req.currentUser!.id, 'UPDATE_LOYALTY_CLUB', 'settings', 'loyalty_club', { previous, next: config });
    // New thresholds or dates move levels at once, not at the next scheduled pass.
    await sweepMembers(config);
    return { ok: true, config, report: await loyaltyReport(config), message: 'تنظیمات باشگاه مشتریان ذخیره شد.' };
  });

  app.get('/admin/loyalty/members', async (req) => {
    const query = listQuery.parse(req.query);
    return { ok: true, ...await loyaltyMemberList(await getLoyaltyConfig(), query), page: query.page, perPage: query.perPage };
  });

  app.get('/admin/loyalty/members/:userId', async (req) => {
    const { userId } = userParam.parse(req.params);
    const config = await getLoyaltyConfig();
    const member = await loyaltyMemberDetail(config, userId, await refreshMember(userId, config));
    if (!member) throw notFound('مشتری پیدا نشد.');
    return { ok: true, member, history: await loyaltyHistory(config, userId) };
  });

  app.put('/admin/loyalty/members/:userId', async (req) => {
    const { userId } = userParam.parse(req.params);
    const input = loyaltyCorrectionSchema.parse(req.body);
    const row = await correctMember(userId, input, req.currentUser!.id);
    await logAction(req.currentUser!.id, 'CORRECT_LOYALTY_MEMBER', 'user', String(userId), { ...input });
    const config = await getLoyaltyConfig();
    return { ok: true, member: await loyaltyMemberDetail(config, userId, row), history: await loyaltyHistory(config, userId), message: 'اصلاح ثبت شد.' };
  });

  app.get('/admin/loyalty/history', async () => ({ ok: true, items: await loyaltyHistory(await getLoyaltyConfig()) }));

  /** Who would get which message now. Works while SMS is off, so it can be checked before switching on. */
  app.get('/admin/loyalty/sms-preview', async () => {
    const config = await getLoyaltyConfig();
    return { ok: true, phase: loyaltyPhase(config), enabled: config.sms.enabled, ...await previewLoyaltySms(config) };
  });
};

export default routes;
