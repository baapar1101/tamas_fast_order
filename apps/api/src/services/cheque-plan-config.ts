import {
  CHEQUE_PLAN_SETTING_KEY,
  isChequePlanBrandName,
  parseChequePlanConfig,
  type ChequePlanConfig,
} from '@tamas/shared';
import { isNull } from 'drizzle-orm';
import { db } from '../db/client.js';
import { brands } from '../db/schema.js';
import { getSetting, setSetting } from './settings.js';

/** The plan's settings live behind their own audited screen, not the generic settings one. */
export function isChequePlanSettingKey(key: string): boolean {
  return key === CHEQUE_PLAN_SETTING_KEY;
}

export async function listPlanBrands(): Promise<Array<{ id: number; name: string; faName: string }>> {
  return db.select({ id: brands.id, name: brands.name, faName: brands.faName }).from(brands)
    .where(isNull(brands.deletedAt)).orderBy(brands.name);
}

/** The stored settings, with the default brands resolved to the shop's own ids. */
export async function getChequePlanConfig(): Promise<ChequePlanConfig & { brandIds: number[] }> {
  const config = parseChequePlanConfig(await getSetting(CHEQUE_PLAN_SETTING_KEY));
  if (config.brandIds) return { ...config, brandIds: config.brandIds };
  const all = await listPlanBrands();
  return { ...config, brandIds: all.filter((brand) => isChequePlanBrandName(brand.name, brand.faName)).map((brand) => brand.id) };
}

export async function saveChequePlanConfig(config: ChequePlanConfig): Promise<void> {
  await setSetting(CHEQUE_PLAN_SETTING_KEY, JSON.stringify(parseChequePlanConfig(config)));
}
