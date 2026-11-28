import telegram from 'telegram';
import sessions from 'telegram/sessions/index.js';
import type { TelegramClient as TelegramClientType } from 'telegram';
import { env } from '../env.js';
import { getTelegramConfig } from './telegram.js';
import { normaliseText } from './supplier-pricing.js';

const { TelegramClient } = telegram;
const { StringSession } = sessions;

/**
 * Reads suppliers' public channels as a Telegram *user* (a bot cannot read a
 * channel it does not administer). The session string comes from
 * scripts/telegram-login.mjs, run once by the owner; it lives only in env.
 */

export interface ChannelPost {
  id: number;
  date: Date;
  caption: string;
  /** 'photo' (Telegram-compressed) or 'document' (original file). */
  kind: 'photo' | 'document' | 'none';
  mimeType: string;
}

export interface ChannelReader {
  configured: boolean;
  /** Posts newer than afterId (or the latest `limit` when afterId is 0), oldest first. */
  posts(channel: string, afterId: number, limit: number): Promise<ChannelPost[]>;
  download(channel: string, postId: number): Promise<Buffer>;
}

export function userClientConfigured(): boolean {
  return env.TELEGRAM_API_ID > 0 && Boolean(env.TELEGRAM_API_HASH) && Boolean(env.TELEGRAM_USER_SESSION);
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

let client: TelegramClientType | null = null;
let connecting: Promise<TelegramClientType> | null = null;

async function connectedClient(): Promise<TelegramClientType> {
  if (client?.connected) return client;
  connecting ??= (async () => {
    const proxyUrl = env.TELEGRAM_USER_PROXY_URL.trim() || (await getTelegramConfig()).proxyUrl;
    const proxy = gramProxy(proxyUrl);
    const next = new TelegramClient(new StringSession(env.TELEGRAM_USER_SESSION), env.TELEGRAM_API_ID, env.TELEGRAM_API_HASH, {
      connectionRetries: 3,
      autoReconnect: true,
      ...(proxy ? { proxy } : {}),
    });
    next.setLogLevel('error' as never);
    await next.connect();
    if (!(await next.checkAuthorization())) {
      await next.disconnect().catch(() => undefined);
      throw new Error('نشست تلگرام معتبر نیست؛ اسکریپت ورود تلگرام را دوباره اجرا کنید.');
    }
    client = next;
    return next;
  })().finally(() => { connecting = null; });
  return connecting;
}

function postFrom(message: any): ChannelPost {
  const media = message?.media;
  const document = media?.document;
  const kind: ChannelPost['kind'] = message?.photo ? 'photo' : document ? 'document' : 'none';
  return {
    id: Number(message.id),
    date: new Date(Number(message.date) * 1000),
    caption: String(message.message ?? ''),
    kind,
    mimeType: kind === 'photo' ? 'image/jpeg' : String(document?.mimeType ?? ''),
  };
}

export const telegramChannelReader: ChannelReader = {
  get configured() { return userClientConfigured(); },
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

/** An uncaptioned image file right after a list post: the full-resolution copy of that list. */
export function isOriginalFileFor(post: ChannelPost, list: { postedAt: Date; telegramMessageId: number | null }): boolean {
  return post.kind === 'document'
    && post.mimeType.startsWith('image/')
    && !post.caption.trim()
    && list.telegramMessageId !== null
    && post.id > list.telegramMessageId
    && post.date.getTime() - list.postedAt.getTime() >= 0
    && post.date.getTime() - list.postedAt.getTime() <= ORIGINAL_FILE_WINDOW_MS;
}

export async function disconnectTelegramUser(): Promise<void> {
  await client?.disconnect().catch(() => undefined);
  client = null;
}
