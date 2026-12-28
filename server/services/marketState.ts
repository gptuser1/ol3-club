import { eq } from 'drizzle-orm';
import { CARDS, COMBOS } from '../../src/game/data';
import { marketValue, mulberry32 } from '../../src/game/engine';
import type { CardDef, Season } from '../../src/game/types';
import type { AppDb } from '../db';
import { kvStore, marketState } from '../db/schema';
import type { Queryable } from './common';

/** 现价边界：mult 恒在 [0.5, 2.5] */
export const MULT_MIN = 0.5;
export const MULT_MAX = 2.5;
/** 单日累计涨跌封顶 ±20% */
export const DAILY_CAP = 0.2;
/** 每个 tick 向基准价回归 5% */
export const REGRESSION = 0.05;

/** 赛季热度 → 需求分加成（FO3 里热门赛季/组合更容易被追捧） */
const SEASON_DEMAND: Record<Season, number> = {
  '2017': 30, '16EC': 28, '10U': 22, '08E': 20, '06U': 18, '06W': 16,
  EL: 26, WL: 28, KL02: 18, CN02: 20, VS: 24,
};

const COMBO_MEMBERS = new Set<string>(COMBOS.flatMap(c => c.require));

export function demandFor(def: CardDef): number {
  const ovrBase = Math.max(5, Math.min(60, (def.ovr - 60) * 3 + 10));
  const season = SEASON_DEMAND[def.season] ?? 15;
  const combo = COMBO_MEMBERS.has(def.id) ? 20 : 0;
  return Math.max(5, Math.min(100, ovrBase + season + combo));
}

/** 成交权重：demand 0-100 → 0.5-1.5，热门卡价格变化更剧烈 */
export function tradeWeight(demand: number): number {
  return Math.max(0.5, Math.min(1.5, 0.5 + demand / 100));
}

export function trendOf(dailyDelta: number): 'up' | 'down' | 'flat' {
  if (dailyDelta > 0.001) return 'up';
  if (dailyDelta < -0.001) return 'down';
  return 'flat';
}

function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export interface MarketStateRow {
  mult: number;
  demand: number;
  dailyDelta: number;
}

/** 惰性初始化一张卡的市场状态（INSERT ... ON CONFLICT DO NOTHING） */
export async function ensureMarketState(tx: Queryable, def: CardDef): Promise<MarketStateRow> {
  await tx.insert(marketState).values({
    cardId: def.id,
    demand: demandFor(def),
  }).onConflictDoNothing();
  const rows = await tx.select().from(marketState).where(eq(marketState.cardId, def.id)).limit(1);
  const row = rows[0];
  return {
    mult: Number(row?.mult ?? 1),
    demand: Number(row?.demand ?? demandFor(def)),
    dailyDelta: Number(row?.dailyDelta ?? 0),
  };
}

/** 现价 = 基准身价 × mult（百位取整） */
export async function currentPrice(tx: Queryable, def: CardDef, enh: number): Promise<number> {
  const { mult } = await ensureMarketState(tx, def);
  return Math.round((marketValue(def, enh) * mult) / 100) * 100;
}

/**
 * 成交对价格的影响：买入 mult += 0.01×weight，卖出/快卖 mult -= 0.008×weight。
 * 单日累计涨跌 ±20% 封顶（跨天自动重置），硬边界 [0.5, 2.5]。
 */
export async function applyTradePrice(
  tx: Queryable,
  def: CardDef,
  side: 'buy' | 'sell',
  weight?: number,
): Promise<void> {
  await ensureMarketState(tx, def);
  const rows = await tx.select().from(marketState).where(eq(marketState.cardId, def.id)).for('update').limit(1);
  const row = rows[0];
  if (!row) return;

  const today = dayKey(new Date());
  const lastDay = row.lastTick ? dayKey(new Date(row.lastTick)) : today;
  const reset = lastDay !== today;
  const baseDelta = reset ? 0 : Number(row.dailyDelta);

  const w = weight ?? tradeWeight(Number(row.demand));
  const step = (side === 'buy' ? 0.01 : -0.008) * w;
  const capped = Math.max(-DAILY_CAP, Math.min(DAILY_CAP, baseDelta + step)) - baseDelta;
  const mult = Math.max(MULT_MIN, Math.min(MULT_MAX, Number(row.mult) + capped));
  const trades = (reset ? 0 : Number(row.trades24h)) + 1;

  await tx.update(marketState).set({
    mult,
    dailyDelta: baseDelta + capped,
    trades24h: trades,
    lastTick: new Date(),
  }).where(eq(marketState.cardId, def.id));
}

/** 向基准价回归：mult 与 dailyDelta 每 tick 向 1/0 靠拢 5%，跨天重置日线 */
export async function tickMarketState(db: AppDb): Promise<void> {
  const rows = await db.select().from(marketState);
  const today = dayKey(new Date());
  for (const row of rows) {
    const mult = Number(row.mult);
    if (Math.abs(mult - 1) < 0.0001 && Math.abs(Number(row.dailyDelta)) < 0.0001) continue;
    const dayChanged = row.lastTick ? dayKey(new Date(row.lastTick)) !== today : false;
    const next = Math.max(MULT_MIN, Math.min(MULT_MAX, mult + (1 - mult) * REGRESSION));
    await db.update(marketState).set({
      mult: next,
      dailyDelta: (dayChanged ? 0 : Number(row.dailyDelta)) * (1 - REGRESSION),
      trades24h: dayChanged ? 0 : Number(row.trades24h),
      lastTick: new Date(),
    }).where(eq(marketState.cardId, row.cardId));
  }
}

export interface MultInfo {
  mult: number;
  dailyDelta: number;
  trend: 'up' | 'down' | 'flat';
}

/** 一次性载入全部市场状态（供挂牌列表批量渲染；可在事务内调用） */
export async function loadMultMap(tx: Queryable): Promise<Map<string, MultInfo>> {
  const rows = await tx.select().from(marketState);
  const map = new Map<string, MultInfo>();
  for (const row of rows) {
    const dailyDelta = Number(row.dailyDelta);
    map.set(row.cardId, {
      mult: Number(row.mult),
      dailyDelta,
      trend: trendOf(dailyDelta),
    });
  }
  return map;
}

/**
 * 冷启动价格种子：为全卡池初始化 market_state，mult 带 ±25% 内确定性波动，
 * 让市场一开始就有涨跌纹理（幂等，只跑一次）。
 */
export async function seedMarketPrices(db: AppDb): Promise<void> {
  const existing = await db.select().from(kvStore).where(eq(kvStore.key, 'market_seeded')).limit(1);
  if (existing.length) return;

  const rnd = mulberry32(20261228);
  const rows = CARDS.map((def) => {
    const d = demandFor(def);
    // 热门卡初始即溢价、冷门卡折价：mult = 0.75 + (demand/100)*0.5 + 抖动
    const jitter = (rnd() - 0.5) * 0.2;
    const mult = Math.max(MULT_MIN, Math.min(MULT_MAX, 0.75 + (d / 100) * 0.5 + jitter));
    return {
      cardId: def.id,
      mult,
      demand: d,
      dailyDelta: 0,
      lastTick: new Date(),
    };
  });

  // 分批插入，避免单条 SQL 过长
  const BATCH = 200;
  for (let i = 0; i < rows.length; i += BATCH) {
    await db.insert(marketState).values(rows.slice(i, i + BATCH)).onConflictDoNothing();
  }
  await db.insert(kvStore).values({ key: 'market_seeded', value: { at: new Date().toISOString() } });
}
