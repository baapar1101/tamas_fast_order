import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { isValidPhone, normalizePhone } from '@tamas/shared';
import { badRequest } from '../../lib/errors.js';
import { sendSms, testSmsProvider } from '../../services/sms.js';
import { cancelSmsCampaign, listSmsCampaigns, previewSmsCampaign, queueSmsCampaign, searchSmsCustomers, smsCampaignDeliveriesPage, smsCampaignInput } from '../../services/sms-campaigns.js';
import { logAction } from '../../services/audit.js';
import { previewRankSms, rankSmsConfigSchema, saveRankSmsConfig } from '../../services/campaign-rank-sms.js';
import {
  getSmsRuntimeConfig,
  smsConfigForAdmin,
  updateSmsRuntimeConfig,
} from '../../services/sms-config.js';

const testSchema = z.object({
  phone: z.string().min(1).max(20),
  templateKey: z.string().min(1).max(120),
  text: z.string().min(1).max(4000),
});

const providerConfigSchema = z.object({
  smsProvider: z.enum(['rastin', 'payamresan', 'melipayamak']).optional(),
  firstFallback: z.enum(['none', 'melipayamak']).optional(),
  secondFallback: z.enum(['none', 'smsir']).optional(),
  rastinUsername: z.string().max(300).optional(),
  rastinPassword: z.string().max(500).optional(),
  rastinSender: z.string().max(100).optional(),
  rastinUrl: z.string().url().max(1000).optional(),
  payamresanApiKey: z.string().max(500).optional(),
  payamresanSender: z.string().max(100).optional(),
  payamresanBaseUrl: z.string().url().max(1000).optional(),
  melipayamakUsername: z.string().max(300).optional(),
  melipayamakApiKey: z.string().max(500).optional(),
  melipayamakSender: z.string().max(100).optional(),
  melipayamakBaseUrl: z.string().url().max(1000).optional(),
  melipayamakPatternBaseUrl: z.string().url().max(1000).optional(),
  melipayamakOtpBodyId: z.string().regex(/^\d+$/).max(100).optional(),
  smsirApiKey: z.string().max(500).optional(),
  smsirLineNumber: z.string().max(100).optional(),
  smsirBaseUrl: z.string().url().max(1000).optional(),
  smsirOtpTemplateId: z.string().max(100).optional(),
  smsirOtpParameter: z.string().max(100).optional(),
});

const providerTestSchema = z.object({
  phone: z.string().min(1).max(20),
  provider: z.enum(['rastin', 'payamresan', 'melipayamak', 'melipayamak-otp', 'smsir', 'chain', 'chain-otp']),
});

/**
 * Sample values stand in for the {variable} placeholders so a test message
 * reads naturally before the real event fires.
 */
const SAMPLE_VARS: Record<string, string> = {
  name: 'مشتری نمونه',
  order_code: 'KP-1401-0912-3344-567',
  status: 'ارسال شده',
  code: '12345',
};

export const smsRoutes: FastifyPluginAsync = async (app) => {
  // Configuring the smart SMS templates is part of the panel settings.
  app.addHook('preHandler', app.requirePermission('manage_settings'));

  app.get('/admin/sms/customers', async (req) => {
    const { q } = z.object({ q: z.string().trim().max(80).default('') }).parse(req.query);
    return { ok: true, items: await searchSmsCustomers(q) };
  });

  app.post('/admin/sms/campaigns/preview', async (req) => {
    return { ok: true, ...await previewSmsCampaign(smsCampaignInput.parse(req.body)) };
  });

  app.post('/admin/sms/campaigns', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req) => {
    const { previewToken, ...input } = z.object({
      body: z.string(), audience: z.enum(['all', 'selected']), userIds: z.array(z.number()),
      previewToken: z.string().regex(/^[a-f0-9]{64}$/),
      requestId: z.string().guid(),
    }).strict().parse(req.body);
    const { requestId, ...draft } = input;
    const campaign = await queueSmsCampaign(smsCampaignInput.parse(draft), previewToken, requestId, req.currentUser!.id);
    await logAction(req.currentUser!.id, 'queue', 'sms_campaign', String(campaign.id), { total: campaign.total, audience: draft.audience });
    return { ok: true, campaign };
  });

  app.get('/admin/sms/rank-auto', async () => ({ ok: true, ...await previewRankSms() }));
  app.put('/admin/sms/rank-auto', async (req) => {
    const config = await saveRankSmsConfig(rankSmsConfigSchema.parse(req.body));
    await logAction(req.currentUser!.id, 'update', 'sms_rank_auto', 'config', { enabled: config.enabled, maxRank: config.maxRank });
    return { ok: true, ...await previewRankSms() };
  });

  app.get('/admin/sms/campaigns', async () => ({ ok: true, items: await listSmsCampaigns() }));
  app.get('/admin/sms/campaigns/:id/deliveries', async (req) => {
    const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(req.params);
    const { page } = z.object({ page: z.coerce.number().int().min(1).default(1) }).parse(req.query);
    return { ok: true, ...await smsCampaignDeliveriesPage(id, page) };
  });
  app.post('/admin/sms/campaigns/:id/cancel', async (req) => {
    const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(req.params);
    await cancelSmsCampaign(id);
    await logAction(req.currentUser!.id, 'cancel', 'sms_campaign', String(id));
    return { ok: true };
  });

  app.get('/admin/sms/providers', async () => ({
    ok: true,
    config: smsConfigForAdmin(await getSmsRuntimeConfig()),
  }));

  app.put('/admin/sms/providers', async (req) => {
    const body = providerConfigSchema.parse(req.body);
    await updateSmsRuntimeConfig(body);
    return {
      ok: true,
      config: smsConfigForAdmin(await getSmsRuntimeConfig()),
      message: 'تنظیمات درگاه‌های پیامک ذخیره شد.',
    };
  });

  app.post('/admin/sms/providers/test', async (req) => {
    const body = providerTestSchema.parse(req.body);
    const phone = normalizePhone(body.phone);
    if (!isValidPhone(phone)) throw badRequest('شماره همراه معتبر وارد کنید.');
    const result = await testSmsProvider(
      body.provider,
      phone,
      `تست درگاه پیامک تماس مارکت (${body.provider})`,
    );
    if (!result.ok) throw badRequest(result.error || 'تست درگاه پیامک ناموفق بود.');
    return { ok: true, message: 'پیامک تست با موفقیت پذیرفته شد.' };
  });

  app.post('/admin/sms/test', async (req) => {
    const body = testSchema.parse(req.body);
    const phone = normalizePhone(body.phone);
    if (!isValidPhone(phone)) throw badRequest('شماره همراه معتبر وارد کنید.');

    let text = body.text;
    for (const [key, value] of Object.entries(SAMPLE_VARS)) {
      text = text.replace(new RegExp(`\\{${key}\\}`, 'g'), value);
    }

    const result = body.templateKey === 'sms_template_otp'
      ? await testSmsProvider('chain-otp', phone, SAMPLE_VARS.code ?? '12345')
      : await sendSms(phone, text);
    if (!result.ok) throw badRequest(result.error || 'ارسال پیامک تست ناموفق بود.');
    return { ok: true };
  });
};

export default smsRoutes;
