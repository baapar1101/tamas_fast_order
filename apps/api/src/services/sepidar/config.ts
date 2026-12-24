import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { db } from '../../db/client.js';
import { settings } from '../../db/schema.js';
import { env } from '../../env.js';
import { getAllSettings, setSettings } from '../settings.js';
import { inArray } from 'drizzle-orm';

/**
 * Where the Sepidar connection comes from: the senior admin's own settings
 * (password encrypted with APP_SECRET), else the SEPIDAR_DATABASE_URL server
 * variable. The password never leaves the server again once saved.
 */

export const SEPIDAR_SETTING_PREFIX = 'sepidar_';
export const SEPIDAR_PASSWORD_KEY = 'private_sepidar_password';
const KEYS = {
  host: 'sepidar_host',
  port: 'sepidar_port',
  user: 'sepidar_user',
  encrypt: 'sepidar_encrypt',
  databases: 'sepidar_databases',
  syncMinutes: 'sepidar_sync_minutes',
  enabled: 'sepidar_enabled',
} as const;

/** Keys this module owns; the generic settings screen neither shows nor writes them. */
export function isSepidarSettingKey(key: string): boolean {
  return key.startsWith(SEPIDAR_SETTING_PREFIX) || key === SEPIDAR_PASSWORD_KEY;
}

function key(): Buffer {
  return createHash('sha256').update(`${env.APP_SECRET}:sepidar-connection:v1`).digest();
}

export function encryptSepidarPassword(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `enc:v1:${iv.toString('base64url')}:${cipher.getAuthTag().toString('base64url')}:${data.toString('base64url')}`;
}

export function decryptSepidarPassword(value: string): string {
  if (!value.startsWith('enc:v1:')) return '';
  try {
    const [, , iv, tag, data] = value.split(':');
    if (!iv || !tag || data == null) return '';
    const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export interface SepidarConnectionFields {
  host: string;
  port: number | null;
  user: string;
  /** Plain text; only ever held in memory. */
  password: string;
  encrypt: boolean;
}

/** How to reach the server: the admin's fields, or the server variable's ADO string. */
export type SepidarConnection = { kind: 'fields'; fields: SepidarConnectionFields } | { kind: 'string'; value: string };

export interface SepidarConfig {
  /** settings: the admin's own; env: the server variable; none: not set up. */
  source: 'settings' | 'env' | 'none';
  connection: SepidarConnection | null;
  databases: string[];
  syncMinutes: number;
  enabled: boolean;
}

/** Server and login of the server variable, for display only (never the password). */
export function describeEnvConnection(): { host: string; port: number | null; user: string; encrypt: boolean } | null {
  const raw = env.SEPIDAR_DATABASE_URL.trim();
  if (!raw) return null;
  const parts = new Map<string, string>();
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) parts.set(part.slice(0, i).trim().toLowerCase(), part.slice(i + 1).trim());
  }
  const server = (parts.get('server') ?? parts.get('data source') ?? parts.get('address') ?? '').replace(/^tcp:/i, '');
  const [host, port] = server.split(',');
  return {
    host: host ?? '',
    port: port ? Number(port) || null : null,
    user: parts.get('user id') ?? parts.get('uid') ?? parts.get('user') ?? '',
    encrypt: ['true', 'yes', 'mandatory', 'strict'].includes((parts.get('encrypt') ?? '').toLowerCase()),
  };
}

const list = (value: string | undefined) => (value ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export async function sepidarConfig(): Promise<SepidarConfig> {
  const all = await getAllSettings();
  const host = (all[KEYS.host] ?? '').trim();
  const minutesSetting = all[KEYS.syncMinutes];
  const syncMinutes = minutesSetting != null && minutesSetting !== '' && Number.isFinite(Number(minutesSetting))
    ? Math.max(0, Math.min(1440, Math.round(Number(minutesSetting))))
    : env.SEPIDAR_SYNC_MINUTES;
  const enabled = (all[KEYS.enabled] ?? 'true') !== 'false';
  if (host) {
    const password = decryptSepidarPassword(all[SEPIDAR_PASSWORD_KEY] ?? '');
    return {
      source: 'settings',
      connection: {
        kind: 'fields',
        fields: {
          host,
          port: Number(all[KEYS.port]) || null,
          user: (all[KEYS.user] ?? '').trim(),
          password,
          encrypt: all[KEYS.encrypt] === 'true',
        },
      },
      databases: list(all[KEYS.databases]),
      syncMinutes,
      enabled,
    };
  }
  if (env.SEPIDAR_DATABASE_URL.trim()) {
    return {
      source: 'env',
      connection: { kind: 'string', value: env.SEPIDAR_DATABASE_URL.trim() },
      databases: list(all[KEYS.databases]).length ? list(all[KEYS.databases]) : list(env.SEPIDAR_DATABASES),
      syncMinutes,
      enabled,
    };
  }
  return { source: 'none', connection: null, databases: [], syncMinutes, enabled };
}

export interface SepidarSettingsView {
  source: SepidarConfig['source'];
  host: string;
  port: number | null;
  user: string;
  hasPassword: boolean;
  encrypt: boolean;
  databases: string;
  syncMinutes: number;
  enabled: boolean;
  /** The server variable is set (what is used when the settings are cleared). */
  env: { host: string; port: number | null; user: string } | null;
}

export async function sepidarSettingsView(): Promise<SepidarSettingsView> {
  const all = await getAllSettings();
  const config = await sepidarConfig();
  const fromEnv = describeEnvConnection();
  const host = (all[KEYS.host] ?? '').trim();
  return {
    source: config.source,
    host: host || (config.source === 'env' ? fromEnv?.host ?? '' : ''),
    port: host ? Number(all[KEYS.port]) || null : config.source === 'env' ? fromEnv?.port ?? null : null,
    user: host ? (all[KEYS.user] ?? '') : config.source === 'env' ? fromEnv?.user ?? '' : '',
    hasPassword: host ? Boolean(decryptSepidarPassword(all[SEPIDAR_PASSWORD_KEY] ?? '')) : config.source === 'env',
    encrypt: host ? all[KEYS.encrypt] === 'true' : fromEnv?.encrypt ?? false,
    databases: config.databases.join(', '),
    syncMinutes: config.syncMinutes,
    enabled: config.enabled,
    env: fromEnv ? { host: fromEnv.host, port: fromEnv.port, user: fromEnv.user } : null,
  };
}

export interface SepidarSettingsInput {
  host: string;
  port: number | null;
  user: string;
  /** Empty: keep the saved password. */
  password: string;
  encrypt: boolean;
  databases: string;
  syncMinutes: number;
  enabled: boolean;
}

/** The connection a test or a save would use: a blank password means the one already saved. */
export async function resolveConnectionFields(input: Pick<SepidarSettingsInput, 'host' | 'port' | 'user' | 'password' | 'encrypt'>): Promise<SepidarConnectionFields> {
  let password = input.password;
  if (!password) {
    const all = await getAllSettings();
    password = decryptSepidarPassword(all[SEPIDAR_PASSWORD_KEY] ?? '');
  }
  return { host: input.host.trim(), port: input.port, user: input.user.trim(), password, encrypt: input.encrypt };
}

/** Saves the schedule and switch; with a host, the connection too (a blank password keeps the saved one). */
export async function saveSepidarSettings(input: SepidarSettingsInput): Promise<void> {
  const values: Record<string, string> = {
    [KEYS.databases]: list(input.databases).join(','),
    [KEYS.syncMinutes]: String(input.syncMinutes),
    [KEYS.enabled]: input.enabled ? 'true' : 'false',
  };
  if (input.host.trim()) {
    values[KEYS.host] = input.host.trim();
    values[KEYS.port] = input.port ? String(input.port) : '';
    values[KEYS.user] = input.user.trim();
    values[KEYS.encrypt] = input.encrypt ? 'true' : 'false';
    if (input.password) values[SEPIDAR_PASSWORD_KEY] = encryptSepidarPassword(input.password);
  }
  await setSettings(values);
}

/** «host,port», «tcp:host» or «host:port» typed into the server box. */
export function splitServer(host: string, port: number | null): { host: string; port: number | null } {
  let h = host.trim().replace(/^tcp:/i, '');
  let p = port;
  const m = /^(.+?)[,:](\d{1,5})$/.exec(h);
  if (m) {
    h = m[1]!;
    p = p ?? Number(m[2]);
  }
  return { host: h, port: p && p > 0 && p < 65536 ? p : null };
}

/** Forgets the saved connection (the server variable, if any, takes over); schedule and switch stay. */
export async function clearSepidarConnection(): Promise<void> {
  await db.delete(settings).where(inArray(settings.key, [KEYS.host, KEYS.port, KEYS.user, KEYS.encrypt, SEPIDAR_PASSWORD_KEY]));
  await setSettings({});
}
