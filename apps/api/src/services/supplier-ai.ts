import https from 'node:https';
import { HttpsProxyAgent } from 'https-proxy-agent';
import sharp from 'sharp';
import { SocksProxyAgent } from 'socks-proxy-agent';
import {
  AI_PROVIDERS,
  DEFAULT_MODELS,
  loadSupplierConfig,
  providerReady,
  type AiProvider,
  type SupplierConfig,
} from './supplier-config.js';

export { AI_PROVIDER_LABELS, AI_PROVIDERS, DEFAULT_MODELS, type AiProvider } from './supplier-config.js';

/**
 * Reads a supplier's price-list image with whichever AI the admin picked:
 * Claude, OpenAI, Gemini, or any OpenAI-compatible gateway (AvalAI, GapGPT,
 * OpenRouter…). Keys and addresses come from the admin panel (private
 * settings) or the server env; they never reach the browser.
 */

export interface AiConfig {
  provider: AiProvider;
  model: string;
  apiKey: string;
  baseUrl: string;
  proxyUrl: string;
}

/** Providers with both a key and an address. */
export async function configuredProviders(config?: SupplierConfig): Promise<AiProvider[]> {
  const c = config ?? await loadSupplierConfig();
  return AI_PROVIDERS.filter((provider) => providerReady(c, provider));
}

/**
 * The config for one provider (for a test) or the admin's chosen one, falling
 * back to the first ready provider. The model field belongs to the chosen
 * provider; with no provider chosen it is the only model the admin gave. A
 * test may pass the model typed in the form before it is saved.
 */
export async function getAiConfig(only?: AiProvider, modelOverride?: string): Promise<AiConfig | null> {
  const config = await loadSupplierConfig();
  const available = await configuredProviders(config);
  const chosen = config.provider as AiProvider;
  const provider = only ?? (available.includes(chosen) ? chosen : available[0]);
  if (!provider || !available.includes(provider)) return null;
  const savedModel = !chosen || chosen === provider ? config.model : '';
  const model = modelOverride?.trim() || savedModel || DEFAULT_MODELS[provider];
  return {
    provider,
    model,
    apiKey: config.ai[provider].apiKey.value,
    baseUrl: config.ai[provider].baseUrl.value.replace(/\/+$/, ''),
    proxyUrl: config.aiProxyUrl.value,
  };
}

/* ----------------------------- Models ----------------------------- */

export interface ExtractedItem {
  section: string;
  title: string;
  color: string;
  /** Digits as printed (before the supplier's multiplier), or null when no price is readable. */
  price: number | null;
  priceText: string;
  inStock: boolean;
}

export interface ExtractedList {
  date: string;
  items: ExtractedItem[];
}

export class SupplierAiError extends Error {}

/** Output budget of one extraction: a long list is a few hundred JSON rows. */
export const EXTRACTION_MAX_TOKENS = 16000;

function requireModel(config: AiConfig): void {
  if (!config.model.trim()) {
    throw new SupplierAiError('نام مدل تنظیم نشده است. در تنظیمات ← هوش مصنوعی، مدلی را که سرویس برای کلید شما مجاز می‌داند (مثلاً از فهرست مدل‌های آن) وارد کنید.');
  }
}

/* ----------------------------- Prompt ----------------------------- */

/*
 * Rows come back grouped by section and as short arrays: a long list in the
 * old one-object-per-row shape repeated six key names per row and ran past
 * the output limit (the JSON was cut off). The parser still reads that shape.
 */
export const EXTRACTION_PROMPT = `You are reading a wholesale mobile-phone and accessory price list from an Iranian supplier (Persian/English).
The images are consecutive horizontal slices of ONE tall image, top to bottom, with a small overlap: never output a row twice.
Return ONLY compact JSON (no prose, no spaces or line breaks between values) in this shape:
{"date":"1405/09/07","sections":[{"name":"GALAXY A","rows":[["A17 6/128 Vietnam","Black","12450000","12,450,000",1]]}]}
Each row is [title, color, price, price_text, in_stock]:
- One row per product and colour. If a row lists several colours with one price, output one row per colour.
- name: the column/block heading the rows sit under (e.g. "GALAXY S", "XIAOMI", "IPHONE", "ACCESSORIES"), as printed. Put each heading once and all its rows inside it.
- title: the model text exactly as printed, including memory like 8/256 and region like Vietnam/India/CH. Do not translate.
- color: the colour as printed (English or Persian); "" if none.
- price: digits only, exactly the number printed (no unit conversion). If the row shows two prices or a range, use the first one. Use null when the price cell is empty, crossed out, or says ناموجود / تماس / call.
- price_text: the price cell text as printed.
- in_stock: 0 when the row is marked unavailable (ناموجود, ❌, crossed out); otherwise 1.
- date: the list's date as printed (Persian calendar), or "" if not visible.
Read every row of every column. Prefer precision: if a digit is unreadable, set price to null rather than guessing.`;

/* ------------------------- Image preparation ------------------------- */

export interface ImageSlice {
  mediaType: 'image/jpeg';
  base64: string;
}

/**
 * Tall lists lose detail when a provider shrinks them to its pixel budget, so
 * they are sent as overlapping horizontal slices of readable size.
 */
export async function sliceImage(buffer: Buffer): Promise<ImageSlice[]> {
  const image = sharp(buffer, { failOn: 'none' }).rotate();
  const meta = await image.metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (!width || !height) throw new SupplierAiError('تصویر لیست قیمت خوانده نشد.');
  const sliceHeight = Math.max(600, Math.round(width * 1.1));
  const overlap = Math.round(sliceHeight * 0.06);
  const slices: ImageSlice[] = [];
  for (let top = 0; top < height && slices.length < 8; top += sliceHeight - overlap) {
    const h = Math.min(sliceHeight, height - top);
    const data = await sharp(buffer, { failOn: 'none' }).rotate()
      .extract({ left: 0, top, width, height: h })
      .resize({ width: Math.min(width, 1800), withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer();
    slices.push({ mediaType: 'image/jpeg', base64: data.toString('base64') });
    if (top + h >= height) break;
  }
  return slices;
}

/* ------------------------------ HTTP ------------------------------ */

function agentFor(proxyUrl: string): https.Agent | undefined {
  if (!proxyUrl) return undefined;
  if (/^socks/i.test(proxyUrl)) return new SocksProxyAgent(proxyUrl) as unknown as https.Agent;
  return new HttpsProxyAgent(proxyUrl) as unknown as https.Agent;
}

export type JsonPost = (url: string, headers: Record<string, string>, body: unknown, proxyUrl: string, timeoutMs?: number) => Promise<{ status: number; json: unknown }>;

/** Connection tests answer in seconds; reading a long list can take a gateway several minutes. */
export const DEFAULT_AI_TIMEOUT_MS = 180_000;
export const EXTRACTION_TIMEOUT_MS = 600_000;

/** POST JSON with a timeout; the error never contains the request headers (keys). */
export const postJson: JsonPost = (url, headers, body, proxyUrl, timeoutMs = DEFAULT_AI_TIMEOUT_MS) => new Promise((resolve, reject) => {
  const payload = Buffer.from(JSON.stringify(body));
  const target = new URL(url);
  const req = https.request({
    hostname: target.hostname,
    port: target.port || 443,
    path: `${target.pathname}${target.search}`,
    method: 'POST',
    agent: agentFor(proxyUrl),
    headers: { 'content-type': 'application/json', 'content-length': String(payload.length), ...headers },
    timeout: timeoutMs,
  }, (res) => {
    const chunks: Buffer[] = [];
    res.on('data', (chunk: Buffer) => chunks.push(chunk));
    res.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      let json: unknown;
      try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 300) }; }
      resolve({ status: res.statusCode ?? 0, json });
    });
  });
  req.setTimeout(timeoutMs);
  req.on('timeout', () => req.destroy(new SupplierAiError('پاسخ هوش مصنوعی بیش از حد طول کشید.')));
  req.on('error', (error) => reject(error instanceof SupplierAiError ? error : new SupplierAiError(`اتصال به سرویس هوش مصنوعی ناموفق بود: ${error.message}`)));
  req.end(payload);
});

/* --------------------------- Providers --------------------------- */

/**
 * The provider's error, with the model named and, for «model not allowed /
 * output limit» answers (Tars: plan_model_or_output_limit), what to change.
 */
export function providerError(status: number, json: unknown, model = ''): SupplierAiError {
  const body = json as { error?: { message?: string; code?: string } | string; message?: string; code?: string };
  const message = typeof body?.error === 'string' ? body.error : body?.error?.message ?? body?.message ?? '';
  const code = (typeof body?.error === 'object' ? body?.error?.code : undefined) ?? body?.code ?? '';
  const modelProblem = [403, 404].includes(status)
    && /model|output limit|not permitted|plan|scope/i.test(`${message} ${code}`);
  const hint = modelProblem
    ? ' — این مدل برای کلید یا پلن شما مجاز نیست یا سقف خروجی بیش از حد مجاز است. در تنظیمات ← هوش مصنوعی، مدلی از فهرست مدل‌های همان سرویس وارد کنید و «تست» بزنید.'
    : '';
  const who = model ? ` (مدل ${model})` : '';
  return new SupplierAiError(`سرویس هوش مصنوعی${who} خطای ${status} داد${message ? `: ${String(message).slice(0, 300)}` : ''}${hint}`);
}

export function requestFor(config: AiConfig, slices: ImageSlice[]): { url: string; headers: Record<string, string>; body: unknown } {
  if (config.provider === 'anthropic') {
    return {
      url: `${config.baseUrl}/messages`,
      headers: { 'x-api-key': config.apiKey, 'anthropic-version': '2023-06-01' },
      body: {
        model: config.model,
        max_tokens: EXTRACTION_MAX_TOKENS,
        messages: [{
          role: 'user',
          content: [
            ...slices.map((slice) => ({ type: 'image', source: { type: 'base64', media_type: slice.mediaType, data: slice.base64 } })),
            { type: 'text', text: EXTRACTION_PROMPT },
          ],
        }],
      },
    };
  }
  if (config.provider === 'gemini') {
    return {
      url: `${config.baseUrl}/models/${encodeURIComponent(config.model)}:generateContent`,
      headers: { 'x-goog-api-key': config.apiKey },
      body: {
        contents: [{ role: 'user', parts: [...slices.map((slice) => ({ inline_data: { mime_type: slice.mediaType, data: slice.base64 } })), { text: EXTRACTION_PROMPT }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0 },
      },
    };
  }
  return {
    url: `${config.baseUrl}/chat/completions`,
    headers: { authorization: `Bearer ${config.apiKey}` },
    body: {
      model: config.model,
      temperature: 0,
      // Gateways otherwise apply their own (possibly plan-exceeding) maximum.
      // OpenAI itself is left alone: its newer models reject max_tokens.
      ...(config.provider === 'openai_compatible' ? { max_tokens: EXTRACTION_MAX_TOKENS } : {}),
      response_format: { type: 'json_object' },
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: EXTRACTION_PROMPT },
          ...slices.map((slice) => ({ type: 'image_url', image_url: { url: `data:${slice.mediaType};base64,${slice.base64}`, detail: 'high' } })),
        ],
      }],
    },
  };
}

/** Whether the provider stopped because the answer reached the output limit. */
export function hitOutputLimit(provider: AiProvider, json: unknown): boolean {
  const body = json as Record<string, any>;
  if (provider === 'anthropic') return body?.stop_reason === 'max_tokens';
  if (provider === 'gemini') return body?.candidates?.[0]?.finishReason === 'MAX_TOKENS';
  return body?.choices?.[0]?.finish_reason === 'length';
}

/** The model's text answer out of each provider's envelope. */
export function responseText(provider: AiProvider, json: unknown): string {
  const body = json as Record<string, any>;
  if (provider === 'anthropic') {
    return (Array.isArray(body?.content) ? body.content : []).filter((part: any) => part?.type === 'text').map((part: any) => part.text).join('');
  }
  if (provider === 'gemini') {
    return (body?.candidates?.[0]?.content?.parts ?? []).map((part: any) => part?.text ?? '').join('');
  }
  return String(body?.choices?.[0]?.message?.content ?? '');
}

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

function digitsOnly(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const text = String(value)
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
    .replace(/[^\d]/g, '');
  if (!text || text.length > 15) return null;
  const n = Number(text);
  return n > 0 ? n : null;
}

/** Parses the model's JSON (tolerating code fences or prose around it) into clean items. */
export function parseExtraction(text: string): ExtractedList {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new SupplierAiError('پاسخ هوش مصنوعی JSON نبود.');
  let data: any;
  try {
    data = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new SupplierAiError('JSON پاسخ هوش مصنوعی ناقص بود (احتمالاً پاسخ بریده شده است).');
  }
  // Grouped compact rows ([title, color, price, price_text, in_stock] under a
  // section), or the older flat list of objects.
  const rows: any[] = Array.isArray(data?.sections)
    ? data.sections.flatMap((section: any) => (Array.isArray(section?.rows) ? section.rows : []).map((row: unknown) => (Array.isArray(row)
      ? { section: section?.name, title: row[0], color: row[1], price: row[2], price_text: row[3], in_stock: row[4] !== 0 && row[4] !== false && row[4] !== '0' }
      : { section: section?.name, ...(row as object) })))
    : Array.isArray(data?.items) ? data.items : [];
  const seen = new Set<string>();
  const items: ExtractedItem[] = [];
  for (const row of rows) {
    const title = String(row?.title ?? '').trim().slice(0, 300);
    if (!title) continue;
    const item: ExtractedItem = {
      section: String(row?.section ?? '').trim().slice(0, 120),
      title,
      color: String(row?.color ?? '').trim().slice(0, 80),
      price: digitsOnly(row?.price),
      priceText: String(row?.price_text ?? row?.price ?? '').trim().slice(0, 80),
      inStock: row?.in_stock !== false,
    };
    // Overlapping slices can repeat a row; keep the first.
    const key = `${item.section}|${item.title}|${item.color}|${item.price}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item);
  }
  return { date: String(data?.date ?? '').trim().slice(0, 40), items };
}

const PING_PROMPT = 'Reply with exactly: OK';

/** The smallest text-only request each provider accepts; used by the panel's «test» button. */
export function pingRequest(config: AiConfig): { url: string; headers: Record<string, string>; body: unknown } {
  if (config.provider === 'anthropic') {
    return {
      url: `${config.baseUrl}/messages`,
      headers: { 'x-api-key': config.apiKey, 'anthropic-version': '2023-06-01' },
      body: { model: config.model, max_tokens: 16, messages: [{ role: 'user', content: PING_PROMPT }] },
    };
  }
  if (config.provider === 'gemini') {
    return {
      url: `${config.baseUrl}/models/${encodeURIComponent(config.model)}:generateContent`,
      headers: { 'x-goog-api-key': config.apiKey },
      body: { contents: [{ role: 'user', parts: [{ text: PING_PROMPT }] }], generationConfig: { maxOutputTokens: 16 } },
    };
  }
  return {
    url: `${config.baseUrl}/chat/completions`,
    headers: { authorization: `Bearer ${config.apiKey}` },
    body: { model: config.model, max_tokens: 16, messages: [{ role: 'user', content: PING_PROMPT }] },
  };
}

/** Checks key, address, model and proxy with one tiny request. Throws SupplierAiError on failure. */
export async function pingAi(config: AiConfig, post: JsonPost = postJson): Promise<{ reply: string; ms: number }> {
  requireModel(config);
  const started = Date.now();
  const request = pingRequest(config);
  const { status, json } = await post(request.url, request.headers, request.body, config.proxyUrl);
  if (status < 200 || status >= 300) throw providerError(status, json, config.model);
  return { reply: responseText(config.provider, json).trim().slice(0, 80), ms: Date.now() - started };
}

/** One text question whose answer is a JSON object. Throws SupplierAiError with a Persian message on failure. */
export async function askAiJson(config: AiConfig, prompt: string, maxTokens: number, post: JsonPost = postJson): Promise<unknown> {
  requireModel(config);
  const ping = pingRequest(config);
  const body = config.provider === 'gemini'
    ? { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0, maxOutputTokens: maxTokens } }
    : { model: config.model, max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }],
      ...(config.provider === 'anthropic' ? {} : { temperature: 0, response_format: { type: 'json_object' } }) };
  const { status, json } = await post(ping.url, ping.headers, body, config.proxyUrl);
  if (status < 200 || status >= 300) throw providerError(status, json, config.model);
  if (hitOutputLimit(config.provider, json)) throw new SupplierAiError('پاسخ هوش مصنوعی به سقف خروجی رسید و نیمه‌کاره ماند.');
  const text = responseText(config.provider, json);
  try {
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {
    throw new SupplierAiError('پاسخ هوش مصنوعی JSON نبود.');
  }
}

/** Reads one price-list image. Throws SupplierAiError with a Persian message on failure. */
export async function extractPriceList(image: Buffer, config: AiConfig, post: JsonPost = postJson): Promise<ExtractedList> {
  requireModel(config);
  const slices = await sliceImage(image);
  const request = requestFor(config, slices);
  const { status, json } = await post(request.url, request.headers, request.body, config.proxyUrl, EXTRACTION_TIMEOUT_MS);
  if (status < 200 || status >= 300) throw providerError(status, json, config.model);
  if (hitOutputLimit(config.provider, json)) {
    throw new SupplierAiError(`پاسخ هوش مصنوعی (مدل ${config.model}) به سقف خروجی ${EXTRACTION_MAX_TOKENS.toLocaleString('fa-IR')} توکن رسید و نیمه‌کاره ماند؛ لیست برای یک بار خواندن خیلی طولانی است.`);
  }
  const text = responseText(config.provider, json);
  if (!text.trim()) throw new SupplierAiError('هوش مصنوعی پاسخی برنگرداند.');
  const list = parseExtraction(text);
  if (!list.items.length) throw new SupplierAiError('هوش مصنوعی هیچ ردیفی از لیست نخواند.');
  return list;
}
