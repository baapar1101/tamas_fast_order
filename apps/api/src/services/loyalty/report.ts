import { and, asc, desc, eq, gte, isNull, lt, ne, sql } from 'drizzle-orm';
import {
  LOYALTY_TIER_IDS,
  isNearLoyaltyTier,
  loyaltyPhase,
  loyaltyProgress,
  loyaltyRank,
  loyaltySeasonKey,
  type LoyaltyConfig,
  type LoyaltyEventDTO,
  type LoyaltyEventKind,
  type LoyaltyLevel,
  type LoyaltyMemberDTO,
  type LoyaltyReportDTO,
} from '@tamas/shared';
import { db } from '../../db/client.js';
import { loyaltyEvents, loyaltyMembers, orders, users } from '../../db/schema.js';
import { emptyMember, type LoyaltyMemberRow } from './members.js';

type CustomerRow = { id: number; name: string | null; lastName: string | null; storeName: string | null; phone: string };
const fullName = (row: { name: string | null; lastName: string | null }) => [row.name, row.lastName].filter(Boolean).join(' ').trim();

function memberDto(customer: CustomerRow, row: LoyaltyMemberRow, config: LoyaltyConfig): LoyaltyMemberDTO {
  const level = row.level as LoyaltyLevel;
  const spend = { mobile: row.mobileSpend, accessory: row.accessorySpend };
  const progress = loyaltyProgress(spend, level, config);
  return {
    userId: customer.id, name: fullName(customer), storeName: customer.storeName, phone: customer.phone,
    level, manualLevel: row.manualLevel as LoyaltyLevel | null, spend,
    adjustment: { mobile: row.mobileAdjustment, accessory: row.accessoryAdjustment },
    progress, near: isNearLoyaltyTier(progress, config.sms.nearPercent),
    levelSince: row.levelSince?.toISOString() ?? null,
    mobileDiscountStartsAt: row.mobileDiscountStartsAt?.toISOString() ?? null,
    mobileDiscountEndsAt: row.mobileDiscountEndsAt?.toISOString() ?? null,
  };
}

const customerColumns = { id: users.id, name: users.name, lastName: users.lastName, storeName: users.storeName, phone: users.phone };

export interface LoyaltyMemberQuery { q: string; level: LoyaltyLevel | 'near' | 'all'; page: number; perPage: number }

/** Members with purchases or a correction; a search also finds customers who have bought nothing yet. */
export async function loyaltyMemberList(config: LoyaltyConfig, query: LoyaltyMemberQuery): Promise<{ items: LoyaltyMemberDTO[]; total: number }> {
  const season = loyaltySeasonKey(config);
  const words = query.q.replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))).split(/\s+/).filter(Boolean);
  const rows = await db.select({ customer: customerColumns, member: loyaltyMembers }).from(users)
    .leftJoin(loyaltyMembers, and(eq(loyaltyMembers.userId, users.id), eq(loyaltyMembers.season, season)))
    .where(and(
      isNull(users.deletedAt), eq(users.role, 'customer'),
      query.q ? undefined : sql`${loyaltyMembers.userId} IS NOT NULL`,
      ...words.map((word) => {
        const like = `%${word.replace(/[\\%_]/g, '\\$&')}%`;
        return sql`concat_ws(' ', ${users.name}, ${users.lastName}, ${users.storeName}, ${users.phone}) ILIKE ${like}`;
      }),
    ))
    .orderBy(asc(users.id))
    .limit(5_000);
  const members = rows.map((row) => memberDto(row.customer, row.member ?? emptyMember(season, row.customer.id), config))
    .filter((member) => query.level === 'all' || (query.level === 'near' ? member.near : member.level === query.level))
    .sort((a, b) => loyaltyRank(b.level) - loyaltyRank(a.level)
      || (b.spend.mobile + b.spend.accessory) - (a.spend.mobile + a.spend.accessory));
  return { items: members.slice((query.page - 1) * query.perPage, query.page * query.perPage), total: members.length };
}

export async function loyaltyReport(config: LoyaltyConfig, now = new Date()): Promise<LoyaltyReportDTO> {
  const season = loyaltySeasonKey(config);
  const [members, levelEvents, [placed]] = await Promise.all([
    db.select({ member: loyaltyMembers }).from(loyaltyMembers).innerJoin(users, eq(users.id, loyaltyMembers.userId))
      .where(and(eq(loyaltyMembers.season, season), isNull(users.deletedAt))),
    db.select({ from: loyaltyEvents.fromLevel, to: loyaltyEvents.toLevel }).from(loyaltyEvents)
      .where(and(eq(loyaltyEvents.season, season), eq(loyaltyEvents.kind, 'level'))),
    db.select({
      orders: sql<string>`COUNT(*)`,
      discount: sql<string>`COALESCE(SUM((${orders.club}->>'discountAmount')::bigint), 0)`,
    }).from(orders).where(and(
      sql`${orders.club} IS NOT NULL`, isNull(orders.deletedAt), ne(orders.status, 'cancelled'),
      gte(orders.createdAt, new Date(config.startsAt)),
      config.benefitsEndAt ? lt(orders.createdAt, new Date(config.benefitsEndAt)) : undefined,
    )),
  ]);
  const counts = Object.fromEntries([...LOYALTY_TIER_IDS, 'regular'].map((id) => [id, 0])) as LoyaltyReportDTO['counts'];
  const spend = { mobile: 0, accessory: 0 };
  let near = 0;
  for (const { member } of members) {
    const level = member.level as LoyaltyLevel;
    counts[level] += 1;
    spend.mobile += member.mobileSpend;
    spend.accessory += member.accessorySpend;
    if (isNearLoyaltyTier(loyaltyProgress({ mobile: member.mobileSpend, accessory: member.accessorySpend }, level, config), config.sms.nearPercent)) near += 1;
  }
  return {
    phase: loyaltyPhase(config, now), counts, near, spend,
    upgrades: levelEvents.filter((event) => loyaltyRank((event.to ?? 'regular') as LoyaltyLevel) > loyaltyRank((event.from ?? 'regular') as LoyaltyLevel)).length,
    orders: Number(placed?.orders ?? 0), discountAmount: Number(placed?.discount ?? 0),
  };
}

/** Newest first. Purchase lines are left out of the club-wide list: there is one for nearly every order. */
export async function loyaltyHistory(config: LoyaltyConfig, userId?: number, limit = 100): Promise<LoyaltyEventDTO[]> {
  const actors = db.select({ id: users.id, name: users.name, lastName: users.lastName }).from(users).as('actors');
  const rows = await db.select({
    event: loyaltyEvents, name: users.name, lastName: users.lastName, storeName: users.storeName,
    actorName: actors.name, actorLastName: actors.lastName,
  }).from(loyaltyEvents)
    .innerJoin(users, eq(users.id, loyaltyEvents.userId))
    .leftJoin(actors, eq(actors.id, loyaltyEvents.actorId))
    .where(and(
      eq(loyaltyEvents.season, loyaltySeasonKey(config)),
      userId ? eq(loyaltyEvents.userId, userId) : ne(loyaltyEvents.kind, 'purchase'),
    ))
    .orderBy(desc(loyaltyEvents.createdAt), desc(loyaltyEvents.id)).limit(limit);
  return rows.map((row) => ({
    id: row.event.id, userId: row.event.userId,
    customerName: fullName(row) || row.storeName || 'مشتری',
    kind: row.event.kind as LoyaltyEventKind,
    fromLevel: row.event.fromLevel as LoyaltyLevel | null, toLevel: row.event.toLevel as LoyaltyLevel | null,
    spend: { mobile: row.event.mobileSpend, accessory: row.event.accessorySpend },
    note: row.event.note,
    actorName: row.event.actorId ? fullName({ name: row.actorName, lastName: row.actorLastName }) || 'مدیر' : null,
    createdAt: row.event.createdAt.toISOString(),
  }));
}

export async function loyaltyMemberDetail(config: LoyaltyConfig, userId: number, row: LoyaltyMemberRow): Promise<LoyaltyMemberDTO | null> {
  const [customer] = await db.select(customerColumns).from(users).where(and(eq(users.id, userId), isNull(users.deletedAt))).limit(1);
  return customer ? memberDto(customer, row, config) : null;
}
