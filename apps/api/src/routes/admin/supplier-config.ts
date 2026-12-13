import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { badRequest } from '../../lib/errors.js';
import { logAction } from '../../services/audit.js';
import { getAiConfig, pingAi, SupplierAiError } from '../../services/supplier-ai.js';
import { AI_PROVIDERS, configView, loadSupplierConfig, saveSupplierConfig, type SupplierConfigPatch } from '../../services/supplier-config.js';
import {
  disconnectTelegramUser,
  logoutTelegramUser,
  startTelegramLogin,
  submitTelegramCode,
  submitTelegramPassword,
  testTelegramUser,
} from '../../services/supplier-telegram.js';

/** A string sets, null clears (env value then applies), absent leaves it. */
const patchValue = (max: number) => z.string().max(max).nullable().optional();
const urlValue = z.string().trim().max(500)
  .refine((v) => v === '' || /^https?:\/\/[^\s]+$/i.test(v), 'آدرس باید با http:// یا https:// شروع شود.')
  .nullable().optional();
const proxyValue = z.string().trim().max(500)
  .refine((v) => v === '' || /^(socks[45]?h?|https?):\/\/[^\s]+$/i.test(v), 'پروکسی باید مثل socks5://host:port یا http://host:port باشد.')
  .nullable().optional();
const perProvider = <T extends z.ZodTypeAny>(schema: T) => z.object(Object.fromEntries(AI_PROVIDERS.map((p) => [p, schema])) as Record<(typeof AI_PROVIDERS)[number], T>).partial().optional();

const configPatch = z.object({
  provider: z.enum(AI_PROVIDERS).nullable().optional(),
  model: patchValue(120),
  aiProxyUrl: proxyValue,
  apiKeys: perProvider(patchValue(500)),
  baseUrls: perProvider(urlValue),
  telegramApiId: z.string().trim().regex(/^\d{0,12}$/, 'api_id فقط عدد است.').nullable().optional(),
  telegramApiHash: z.string().trim().regex(/^[a-f0-9]{0,64}$/i, 'api_hash نامعتبر است.').nullable().optional(),
  telegramProxyUrl: proxyValue,
}).strict();

/**
 * Settings → «هوش مصنوعی و کانال تامین‌کنندگان». Secrets are write-only:
 * reads return whether a value is set and its last four characters.
 */
export const supplierConfigRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', app.requirePermission('manage_settings'));
  const limited = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute' } } });

  app.get('/admin/settings/suppliers', async () => ({ ok: true, config: configView(await loadSupplierConfig()) }));

  app.put('/admin/settings/suppliers', limited(30), async (req) => {
    const body = configPatch.parse(req.body) as SupplierConfigPatch;
    await saveSupplierConfig(body);
    // The Telegram client reconnects with the new account/proxy on next use.
    if (body.telegramApiId !== undefined || body.telegramApiHash !== undefined || body.telegramProxyUrl !== undefined) await disconnectTelegramUser();
    // Log which fields changed, never their values.
    const changed = Object.entries(body).flatMap(([key, value]) => (value && typeof value === 'object' ? Object.keys(value).map((k) => `${key}.${k}`) : [key]));
    await logAction(req.currentUser!.id, 'update', 'setting', 'supplier_integration', { changed });
    return { ok: true, config: configView(await loadSupplierConfig()), message: 'تنظیمات ذخیره شد.' };
  });

  app.post('/admin/settings/suppliers/test-ai', limited(10), async (req) => {
    const { provider, model } = z.object({
      provider: z.enum(AI_PROVIDERS),
      // The model typed in the form, tested before it is saved.
      model: z.string().trim().max(120).optional(),
    }).parse(req.body);
    const config = await getAiConfig(provider, model);
    if (!config) throw badRequest('برای این سرویس کلید یا آدرس API تنظیم نشده است.');
    try {
      const result = await pingAi(config);
      return { ok: true, ...result, model: config.model, message: `اتصال برقرار است (${result.ms.toLocaleString('fa-IR')} میلی‌ثانیه، مدل ${config.model}).` };
    } catch (error) {
      throw badRequest(error instanceof SupplierAiError ? error.message : `تست ناموفق بود: ${(error as Error).message}`);
    }
  });

  app.post('/admin/settings/suppliers/test-telegram', limited(10), async (req) => {
    const { channel } = z.object({ channel: z.string().trim().max(64).regex(/^@?[A-Za-z0-9_]*$/).optional() }).parse(req.body ?? {});
    try {
      const result = await testTelegramUser(channel ? channel.replace(/^@/, '') : undefined);
      const channelText = result.channel
        ? ` کانال «${result.channel.title}» خوانده شد${result.channel.lastListAt ? `؛ آخرین لیست قیمت: ${new Date(result.channel.lastListAt).toLocaleString('fa-IR')}` : '؛ در ۴۰ پست آخر لیست قیمتی پیدا نشد'}.`
        : '';
      return { ok: true, ...result, message: `وارد حساب ${result.account} هستیم.${channelText}` };
    } catch (error) {
      throw badRequest(`تست تلگرام ناموفق بود: ${(error as Error).message}`);
    }
  });

  /* ---------------------------- Telegram sign-in ---------------------------- */

  app.post('/admin/settings/suppliers/telegram/login/start', limited(5), async (req) => {
    const { phone } = z.object({ phone: z.string().trim().regex(/^\+?\d{10,15}$/, 'شماره را با کد کشور وارد کنید، مثل +989121234567') }).parse(req.body);
    try {
      await startTelegramLogin(req.currentUser!.id, phone.startsWith('+') ? phone : `+${phone}`);
    } catch (error) {
      throw badRequest((error as Error).message);
    }
    return { ok: true, step: 'code', message: 'کد ورود در اپ تلگرام (یا پیامک) برای این شماره فرستاده شد.' };
  });

  app.post('/admin/settings/suppliers/telegram/login/code', limited(10), async (req) => {
    const { code } = z.object({ code: z.string().trim().regex(/^\d{4,8}$/, 'کد ورود عددی است.') }).parse(req.body);
    try {
      const result = await submitTelegramCode(req.currentUser!.id, code);
      if (result.step === 'done') await logAction(req.currentUser!.id, 'login', 'telegram_user', result.account);
      return { ok: true, ...result, message: result.step === 'done' ? `وارد حساب ${result.account} شدیم.` : 'این حساب رمز دومرحله‌ای دارد.' };
    } catch (error) {
      throw badRequest((error as Error).message);
    }
  });

  app.post('/admin/settings/suppliers/telegram/login/password', limited(5), async (req) => {
    const { password } = z.object({ password: z.string().min(1).max(256) }).parse(req.body);
    try {
      const result = await submitTelegramPassword(req.currentUser!.id, password);
      await logAction(req.currentUser!.id, 'login', 'telegram_user', result.account);
      return { ok: true, ...result, message: `وارد حساب ${result.account} شدیم.` };
    } catch (error) {
      throw badRequest((error as Error).message);
    }
  });

  app.post('/admin/settings/suppliers/telegram/logout', limited(5), async (req) => {
    await logoutTelegramUser();
    await logAction(req.currentUser!.id, 'logout', 'telegram_user', '');
    return { ok: true, config: configView(await loadSupplierConfig()), message: 'از حساب تلگرام خارج شدیم.' };
  });
};

export default supplierConfigRoutes;
