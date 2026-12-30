import telegram from 'telegram';
import sessions from 'telegram/sessions/index.js';
import type { TelegramClient as TelegramClientType } from 'telegram';
import { getTelegramConfig } from './telegram.js';
import { normaliseText } from './supplier-pricing.js';
import { loadSupplierConfig, saveSupplierConfig } from './supplier-config.js';

const { TelegramClient, Api } = telegram;
const { StringSession } = sessions;

/**
 * Reads suppliers' public channels as a Telegram *user* (a bot cannot read a
 * channel it does not administer). API id/hash and the session come from the
 * admin panel (private settings, signed in from the panel) or the server env.
 */

export interface ChannelPost {
  id: number;
  date: Date;
  caption: string;
  /** 'photo' (Telegram-compressed) or 'document' (original file). */
  kind: 'photo' | 'document' | 'none';
  mimeType: string;
  sticker?: boolean;
  /** Longer side of an image file in pixels, when Telegram says it. */
  longSide?: number;
}

export interface ChannelReader {
  configured(): Promise<boolean>;
  /** Posts newer than afterId (or the latest `limit` when afterId is 0), oldest first. */
  posts(channel: string, afterId: number, limit: number): Promise<ChannelPost[]>;
  download(channel: string, postId: number): Promise<Buffer>;
}

interface UserClientSettings {
  apiId: number;
  apiHash: string;
  session: string;
  proxyUrl: string;
}

async function userClientSettings(): Promise<UserClientSettings> {
  const config = await loadSupplierConfig();
  return {
    apiId: Number(config.telegram.apiId.value) || 0,
    apiHash: config.telegram.apiHash.value,
    session: config.telegram.session.value,
    // Same proxy as the admin bot unless the user client has its own.
    proxyUrl: config.telegram.proxyUrl.value || (await getTelegramConfig()).proxyUrl,
  };
}

export async function userClientConfigured(): Promise<boolean> {
  const s = await userClientSettings();
  return s.apiId > 0 && Boolean(s.apiHash) && Boolean(s.session);
}

/** socks5://user:pass@host:port → GramJS proxy options. */
export function gramProxy(url: string): { ip: string; port: number; socksType: 4 | 5; username?: string; password?: string } | undefined {
  if (!url) return undefined;
  let parsed: URL;
  try { parsed = new URL(url); } catch { return undefined; }
  if (!/^socks[45]?h?:$/i.test(parsed.protocol)) return undefined;
  return {
    ip: parsed.hostname,
    port: Number(parsed.port || 1080),
    socksType: parsed.protocol.startsWith('socks4') ? 4 : 5,
    ...(parsed.username ? { username: decodeURIComponent(parsed.username), password: decodeURIComponent(parsed.password) } : {}),
  };
}

function newClient(s: Pick<UserClientSettings, 'apiId' | 'apiHash' | 'proxyUrl'>, session: string): TelegramClientType {
  const proxy = gramProxy(s.proxyUrl);
  const client = new TelegramClient(new StringSession(session), s.apiId, s.apiHash, {
    connectionRetries: 3,
    autoReconnect: true,
    ...(proxy ? { proxy } : {}),
  });
  client.setLogLevel('error' as never);
  return client;
}

let client: TelegramClientType | null = null;
let clientSignature = '';
let connecting: Promise<TelegramClientType> | null = null;

/** One connected client, rebuilt when the panel changes the account, session or proxy. */
async function connectedClient(): Promise<TelegramClientType> {
  const s = await userClientSettings();
  if (!(s.apiId > 0 && s.apiHash && s.session)) throw new Error('حساب تلگرام برای خواندن کانال‌ها تنظیم نشده است.');
  const signature = `${s.apiId}|${s.apiHash}|${s.session}|${s.proxyUrl}`;
  if (client && clientSignature === signature && client.connected) return client;
  connecting ??= (async () => {
    if (client) await client.disconnect().catch(() => undefined);
    client = null;
    const next = newClient(s, s.session);
    await next.connect();
    if (!(await next.checkAuthorization())) {
      await next.disconnect().catch(() => undefined);
      throw new Error('نشست تلگرام معتبر نیست؛ از تنظیمات دوباره وارد حساب تلگرام شوید.');
    }
    client = next;
    clientSignature = signature;
    return next;
  })().finally(() => { connecting = null; });
  return connecting;
}

function postFrom(message: any): ChannelPost {
  const media = message?.media;
  const document = media?.document;
  const kind: ChannelPost['kind'] = message?.photo ? 'photo' : document ? 'document' : 'none';
  const attributes: any[] = document?.attributes ?? [];
  const size = attributes.find((attribute) => attribute?.className === 'DocumentAttributeImageSize');
  return {
    id: Number(message.id),
    date: new Date(Number(message.date) * 1000),
    caption: String(message.message ?? ''),
    kind,
    mimeType: kind === 'photo' ? 'image/jpeg' : String(document?.mimeType ?? ''),
    sticker: attributes.some((attribute) => attribute?.className === 'DocumentAttributeSticker'),
    ...(size ? { longSide: Math.max(Number(size.w) || 0, Number(size.h) || 0) } : {}),
  };
}

export const telegramChannelReader: ChannelReader = {
  configured: userClientConfigured,
  async posts(channel, afterId, limit) {
    const tg = await connectedClient();
    const messages = await tg.getMessages(channel, afterId > 0 ? { minId: afterId, limit } : { limit });
    return [...messages].map(postFrom).filter((post) => post.id > afterId).sort((a, b) => a.id - b.id);
  },
  async download(channel, postId) {
    const tg = await connectedClient();
    const [message] = await tg.getMessages(channel, { ids: [postId] });
    if (!message) throw new Error('پست تلگرام پیدا نشد.');
    const data = await tg.downloadMedia(message, {});
    if (!data || typeof data === 'string') throw new Error('دانلود تصویر از تلگرام ناموفق بود.');
    return Buffer.from(data);
  },
};

export function isImagePost(post: ChannelPost): boolean {
  return post.kind === 'photo' || (post.kind === 'document' && post.mimeType.startsWith('image/'));
}

/** A post is a price list when it carries an image and its caption contains the supplier's keyword. */
export function isPriceListPost(post: ChannelPost, keyword: string): boolean {
  const needle = normaliseText(keyword);
  return isImagePost(post) && Boolean(needle) && normaliseText(post.caption).includes(needle);
}

/** Channels often follow the compressed photo with the original file; it is used when it comes within this window. */
export const ORIGINAL_FILE_WINDOW_MS = 90 * 60_000;
/** A list has hundreds of rows; anything smaller is a sticker («فروش بسته شد») or a logo. */
const MIN_LIST_SIDE = 1000;

/** An uncaptioned image file right after a list post: the full-resolution copy of that list. */
export function isOriginalFileFor(post: ChannelPost, list: { postedAt: Date; telegramMessageId: number | null }): boolean {
  return post.kind === 'document'
    && post.mimeType.startsWith('image/')
    && !post.sticker
    && (post.longSide === undefined || post.longSide >= MIN_LIST_SIDE)
    && !post.caption.trim()
    && list.telegramMessageId !== null
    && post.id > list.telegramMessageId
    && post.date.getTime() - list.postedAt.getTime() >= 0
    && post.date.getTime() - list.postedAt.getTime() <= ORIGINAL_FILE_WINDOW_MS;
}

export async function disconnectTelegramUser(): Promise<void> {
  await client?.disconnect().catch(() => undefined);
  client = null;
  clientSignature = '';
}

/* ------------------------------ Panel test ------------------------------ */

export interface TelegramTestResult {
  account: string;
  channel?: { title: string; lastPostId: number; lastListAt: string | null };
}

/** Signs in with the saved session and, when given, reads the channel's latest posts. */
export async function testTelegramUser(channel?: string, keyword = 'لیست قیمت'): Promise<TelegramTestResult> {
  const tg = await connectedClient();
  const me: any = await tg.getMe();
  const account = [me?.firstName, me?.lastName].filter(Boolean).join(' ') + (me?.username ? ` (@${me.username})` : '');
  if (!channel) return { account };
  const entity: any = await tg.getEntity(channel);
  const posts = [...await tg.getMessages(channel, { limit: 40 })].map(postFrom);
  const lastList = posts.filter((post) => isPriceListPost(post, keyword)).sort((a, b) => b.id - a.id)[0];
  return {
    account,
    channel: {
      title: String(entity?.title ?? channel),
      lastPostId: posts.reduce((max, post) => Math.max(max, post.id), 0),
      lastListAt: lastList ? lastList.date.toISOString() : null,
    },
  };
}

/* ------------------------------ Panel sign-in ------------------------------ */

interface PendingLogin {
  client: TelegramClientType;
  phone: string;
  phoneCodeHash: string;
  apiId: number;
  apiHash: string;
  expires: number;
}

const pendingLogins = new Map<number, PendingLogin>();
const LOGIN_TTL_MS = 10 * 60_000;

async function dropLogin(adminId: number): Promise<void> {
  const pending = pendingLogins.get(adminId);
  pendingLogins.delete(adminId);
  await pending?.client.disconnect().catch(() => undefined);
}

function telegramErrorMessage(error: unknown): string {
  const code = String((error as { errorMessage?: string })?.errorMessage ?? (error as Error)?.message ?? '');
  if (code.includes('PHONE_NUMBER_INVALID')) return 'شمارهٔ موبایل نامعتبر است.';
  if (code.includes('PHONE_CODE_INVALID')) return 'کد ورود اشتباه است.';
  if (code.includes('PHONE_CODE_EXPIRED')) return 'کد ورود منقضی شده؛ دوباره کد بگیرید.';
  if (code.includes('PASSWORD_HASH_INVALID')) return 'رمز دومرحله‌ای اشتباه است.';
  if (code.includes('API_ID_INVALID')) return 'api_id یا api_hash نامعتبر است.';
  if (code.includes('FLOOD')) return 'تلگرام موقتاً جلوی تلاش دوباره را گرفته؛ چند دقیقه بعد امتحان کنید.';
  return `خطای تلگرام: ${code.slice(0, 200) || 'نامشخص'}`;
}

async function finishLogin(adminId: number, pending: PendingLogin): Promise<string> {
  const session = String(pending.client.session.save());
  await saveSupplierConfig({ telegramSession: session });
  pendingLogins.delete(adminId);
  await pending.client.disconnect().catch(() => undefined);
  await disconnectTelegramUser();
  const test = await testTelegramUser();
  return test.account;
}

/** Step 1: Telegram sends a login code to the account's apps (or SMS). */
export async function startTelegramLogin(adminId: number, phone: string): Promise<void> {
  await dropLogin(adminId);
  const s = await userClientSettings();
  if (!(s.apiId > 0 && s.apiHash)) throw new Error('اول api_id و api_hash را ذخیره کنید.');
  const loginClient = newClient(s, '');
  try {
    await loginClient.connect();
    const sent = await loginClient.sendCode({ apiId: s.apiId, apiHash: s.apiHash }, phone);
    pendingLogins.set(adminId, { client: loginClient, phone, phoneCodeHash: sent.phoneCodeHash, apiId: s.apiId, apiHash: s.apiHash, expires: Date.now() + LOGIN_TTL_MS });
  } catch (error) {
    await loginClient.disconnect().catch(() => undefined);
    throw new Error(telegramErrorMessage(error), { cause: error });
  }
}

function pendingFor(adminId: number): PendingLogin {
  const pending = pendingLogins.get(adminId);
  if (!pending || pending.expires < Date.now()) {
    void dropLogin(adminId);
    throw new Error('مهلت ورود تمام شده؛ دوباره کد بگیرید.');
  }
  return pending;
}

/** Step 2: the code. Returns 'password' when the account has two-step verification. */
export async function submitTelegramCode(adminId: number, code: string): Promise<{ step: 'password' } | { step: 'done'; account: string }> {
  const pending = pendingFor(adminId);
  try {
    await pending.client.invoke(new Api.auth.SignIn({ phoneNumber: pending.phone, phoneCodeHash: pending.phoneCodeHash, phoneCode: code }));
  } catch (error) {
    if (String((error as { errorMessage?: string })?.errorMessage ?? '').includes('SESSION_PASSWORD_NEEDED')) return { step: 'password' };
    throw new Error(telegramErrorMessage(error), { cause: error });
  }
  return { step: 'done', account: await finishLogin(adminId, pending) };
}

/** Step 3 (only with two-step verification): the account password. Never stored or logged. */
export async function submitTelegramPassword(adminId: number, password: string): Promise<{ step: 'done'; account: string }> {
  const pending = pendingFor(adminId);
  let failure: unknown = null;
  await pending.client.signInWithPassword(
    { apiId: pending.apiId, apiHash: pending.apiHash },
    { password: async () => password, onError: async (error) => { failure = error; return true; } },
  ).catch((error: unknown) => { failure ??= error; });
  if (failure) throw new Error(telegramErrorMessage(failure));
  return { step: 'done', account: await finishLogin(adminId, pending) };
}

/** Signs the panel session out of Telegram and forgets it. */
export async function logoutTelegramUser(): Promise<void> {
  try {
    const tg = await connectedClient();
    await tg.invoke(new Api.auth.LogOut());
  } catch {
    // Already invalid or unreachable: forgetting it locally is what matters.
  }
  await disconnectTelegramUser();
  await saveSupplierConfig({ telegramSession: null });
}
