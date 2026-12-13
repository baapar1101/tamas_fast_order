import { env } from '../env.js';
import { deleteSetting, getAllSettings, setSettings } from './settings.js';

/**
 * Where the supplier price-list pipeline gets its keys and addresses: the
 * admin panel (private settings) first, the server env as fallback. Secret
 * values are only ever read here and in the services that use them — the
 * panel sees whether a value is set and its last four characters, never the
 * value itself.
 */

export const AI_PROVIDERS = ['anthropic', 'openai', 'gemini', 'openai_compatible'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

/**
 * A gateway (Tars, AvalAI, OpenRouter…) offers its own model list, so the
 * OpenAI-compatible service has no default: the admin names the model.
 */
export const DEFAULT_MODELS: Record<AiProvider, string> = {
  anthropic: 'claude-sonnet-5-5',
  openai: 'gpt-4.1',
  gemini: 'gemini-2.5-flash',
  openai_compatible: '',
};

export const DEFAULT_BASE_URLS: Record<AiProvider, string> = {
  anthropic: 'https://api.anthropic.com/v1',
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  openai_compatible: '',
};

export const AI_PROVIDER_LABELS: Record<AiProvider, string> = {
  anthropic: 'Claude (Anthropic)',
  openai: 'OpenAI',
  gemini: 'Gemini (Google)',
  openai_compatible: 'سرویس سازگار با OpenAI',
};

/** Settings keys. All are private_ (never in the public bootstrap) and hidden from the generic settings editor. */
export const SUPPLIER_SETTING_KEYS = {
  provider: 'private_SUPPLIER_AI_PROVIDER',
  model: 'private_SUPPLIER_AI_MODEL',
  aiProxyUrl: 'private_SUPPLIER_AI_PROXY_URL',
  apiKey: {
    anthropic: 'private_AI_ANTHROPIC_API_KEY',
    openai: 'private_AI_OPENAI_API_KEY',
    gemini: 'private_AI_GEMINI_API_KEY',
    openai_compatible: 'private_AI_COMPAT_API_KEY',
  } satisfies Record<AiProvider, string>,
  baseUrl: {
    anthropic: 'private_AI_ANTHROPIC_BASE_URL',
    openai: 'private_AI_OPENAI_BASE_URL',
    gemini: 'private_AI_GEMINI_BASE_URL',
    openai_compatible: 'private_AI_COMPAT_BASE_URL',
  } satisfies Record<AiProvider, string>,
  telegramApiId: 'private_TG_USER_API_ID',
  telegramApiHash: 'private_TG_USER_API_HASH',
  telegramSession: 'private_TG_USER_SESSION',
  telegramProxyUrl: 'private_TG_USER_PROXY_URL',
} as const;

const HIDDEN_KEYS = new Set<string>([
  SUPPLIER_SETTING_KEYS.provider,
  SUPPLIER_SETTING_KEYS.model,
  SUPPLIER_SETTING_KEYS.aiProxyUrl,
  ...Object.values(SUPPLIER_SETTING_KEYS.apiKey),
  ...Object.values(SUPPLIER_SETTING_KEYS.baseUrl),
  SUPPLIER_SETTING_KEYS.telegramApiId,
  SUPPLIER_SETTING_KEYS.telegramApiHash,
  SUPPLIER_SETTING_KEYS.telegramSession,
  SUPPLIER_SETTING_KEYS.telegramProxyUrl,
]);

/** The generic settings editor must not show (and so never echo) these secrets. */
export function isSupplierSettingKey(key: string): boolean {
  return HIDDEN_KEYS.has(key);
}

const ENV_API_KEY: Record<AiProvider, () => string> = {
  anthropic: () => env.ANTHROPIC_API_KEY,
  openai: () => env.OPENAI_API_KEY,
  gemini: () => env.GEMINI_API_KEY,
  openai_compatible: () => env.OPENAI_COMPATIBLE_API_KEY,
};
const ENV_BASE_URL: Record<AiProvider, () => string> = {
  anthropic: () => env.ANTHROPIC_BASE_URL,
  openai: () => env.OPENAI_BASE_URL,
  gemini: () => env.GEMINI_BASE_URL,
  openai_compatible: () => env.OPENAI_COMPATIBLE_BASE_URL,
};

export type ValueSource = 'panel' | 'env' | 'default' | null;

interface Sourced { value: string; source: ValueSource }

function pick(panel: string | undefined, envValue: string, fallback = ''): Sourced {
  if (panel?.trim()) return { value: panel.trim(), source: 'panel' };
  if (envValue.trim()) return { value: envValue.trim(), source: 'env' };
  if (fallback) return { value: fallback, source: 'default' };
  return { value: '', source: null };
}

export interface SupplierConfig {
  provider: string;
  model: string;
  ai: Record<AiProvider, { apiKey: Sourced; baseUrl: Sourced }>;
  aiProxyUrl: Sourced;
  telegram: { apiId: Sourced; apiHash: Sourced; session: Sourced; proxyUrl: Sourced };
}

export async function loadSupplierConfig(): Promise<SupplierConfig> {
  const s = await getAllSettings();
  const ai = Object.fromEntries(AI_PROVIDERS.map((provider) => [provider, {
    apiKey: pick(s[SUPPLIER_SETTING_KEYS.apiKey[provider]], ENV_API_KEY[provider]()),
    baseUrl: pick(s[SUPPLIER_SETTING_KEYS.baseUrl[provider]], ENV_BASE_URL[provider](), DEFAULT_BASE_URLS[provider]),
  }])) as SupplierConfig['ai'];
  return {
    provider: s[SUPPLIER_SETTING_KEYS.provider]?.trim() ?? '',
    model: s[SUPPLIER_SETTING_KEYS.model]?.trim() ?? '',
    ai,
    aiProxyUrl: pick(s[SUPPLIER_SETTING_KEYS.aiProxyUrl], env.SUPPLIER_AI_PROXY_URL),
    telegram: {
      apiId: pick(s[SUPPLIER_SETTING_KEYS.telegramApiId], env.TELEGRAM_API_ID ? String(env.TELEGRAM_API_ID) : ''),
      apiHash: pick(s[SUPPLIER_SETTING_KEYS.telegramApiHash], env.TELEGRAM_API_HASH),
      session: pick(s[SUPPLIER_SETTING_KEYS.telegramSession], env.TELEGRAM_USER_SESSION),
      proxyUrl: pick(s[SUPPLIER_SETTING_KEYS.telegramProxyUrl], env.TELEGRAM_USER_PROXY_URL),
    },
  };
}

export function providerReady(config: SupplierConfig, provider: AiProvider): boolean {
  return Boolean(config.ai[provider].apiKey.value && config.ai[provider].baseUrl.value);
}

/* ------------------------------ Panel view ------------------------------ */

/** «…a1b2» for a set secret; nothing more ever leaves the server. */
export function secretHint(value: string): string {
  return value ? `…${value.slice(-4)}` : '';
}

/** Proxy URLs can carry a password: show scheme, host and port only. */
export function proxyHint(value: string): string {
  if (!value) return '';
  try {
    const url = new URL(value);
    return `${url.protocol}//${url.username ? '***@' : ''}${url.host}`;
  } catch {
    return 'نامعتبر';
  }
}

export function configView(config: SupplierConfig) {
  return {
    provider: config.provider || null,
    model: config.model,
    providers: AI_PROVIDERS.map((id) => ({
      id,
      label: AI_PROVIDER_LABELS[id],
      defaultModel: DEFAULT_MODELS[id],
      defaultBaseUrl: DEFAULT_BASE_URLS[id],
      baseUrl: config.ai[id].baseUrl.value,
      baseUrlSource: config.ai[id].baseUrl.source,
      hasKey: Boolean(config.ai[id].apiKey.value),
      keySource: config.ai[id].apiKey.source,
      keyHint: secretHint(config.ai[id].apiKey.value),
      ready: providerReady(config, id),
    })),
    aiProxy: { set: Boolean(config.aiProxyUrl.value), source: config.aiProxyUrl.source, hint: proxyHint(config.aiProxyUrl.value) },
    telegram: {
      apiId: config.telegram.apiId.value,
      apiIdSource: config.telegram.apiId.source,
      hasApiHash: Boolean(config.telegram.apiHash.value),
      apiHashSource: config.telegram.apiHash.source,
      hasSession: Boolean(config.telegram.session.value),
      sessionSource: config.telegram.session.source,
      proxy: { set: Boolean(config.telegram.proxyUrl.value), source: config.telegram.proxyUrl.source, hint: proxyHint(config.telegram.proxyUrl.value) },
    },
  };
}

/* ------------------------------ Saving ------------------------------ */

/** A string sets the value, null clears the panel value (env then applies), undefined leaves it. */
export type Patch = string | null | undefined;

export interface SupplierConfigPatch {
  provider?: Patch;
  model?: Patch;
  aiProxyUrl?: Patch;
  apiKeys?: Partial<Record<AiProvider, Patch>>;
  baseUrls?: Partial<Record<AiProvider, Patch>>;
  telegramApiId?: Patch;
  telegramApiHash?: Patch;
  telegramSession?: Patch;
  telegramProxyUrl?: Patch;
}

export async function saveSupplierConfig(patch: SupplierConfigPatch): Promise<void> {
  const writes: Record<string, string> = {};
  const clears: string[] = [];
  const apply = (key: string, value: Patch) => {
    if (value === undefined) return;
    if (value === null || !value.trim()) clears.push(key);
    else writes[key] = value.trim();
  };
  apply(SUPPLIER_SETTING_KEYS.provider, patch.provider);
  apply(SUPPLIER_SETTING_KEYS.model, patch.model);
  apply(SUPPLIER_SETTING_KEYS.aiProxyUrl, patch.aiProxyUrl);
  for (const provider of AI_PROVIDERS) {
    apply(SUPPLIER_SETTING_KEYS.apiKey[provider], patch.apiKeys?.[provider]);
    apply(SUPPLIER_SETTING_KEYS.baseUrl[provider], patch.baseUrls?.[provider]);
  }
  apply(SUPPLIER_SETTING_KEYS.telegramApiId, patch.telegramApiId);
  apply(SUPPLIER_SETTING_KEYS.telegramApiHash, patch.telegramApiHash);
  apply(SUPPLIER_SETTING_KEYS.telegramSession, patch.telegramSession);
  apply(SUPPLIER_SETTING_KEYS.telegramProxyUrl, patch.telegramProxyUrl);
  if (Object.keys(writes).length) await setSettings(writes);
  for (const key of clears) await deleteSetting(key);
}
