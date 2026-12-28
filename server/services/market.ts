import { randomInt, randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { CARD_BY_ID, CARDS } from '../../src/game/data';
import {
  defOf, marketValue, mulberry32, newOwnedCard, sellValue,
} from '../../src/game/engine';
import type { CardDef, GameState, OwnedCard, TraitId } from '../../src/game/types';
import type { Actor } from '../auth';
import type { AppDb } from '../db';
import { clubs, kvStore, listings } from '../db/schema';
import { assert } from '../errors';
import {
  audit, lockClub, recordTxn, saveClub, withTx, type ClubRow, type Queryable,
} from './common';
import { tickMarket } from './aiMarket';
import {
  applyTradePrice, currentPrice, loadMultMap, type MultInfo,
} from './marketState';

export const SYSTEM_MARKET_TARGET = 200;
export const SYSTEM_MARKET_MIN = 180;
export const MARKET_FEE_RATE = 0.1;
export const MAX_CLUB_LISTINGS = 20;
/** 市场浏览触发的定时 tick 最小间隔（秒） */
export const MARKET_TICK_INTERVAL_MS = 60_000;

const DEFAULT_MULT_INFO: MultInfo = { mult: 1, dailyDelta: 0, trend: 'flat' };

type ListingRow = typeof listings.$inferSelect;

export interface ListingDefSummary {
  id: string;
  name: string;
  season: string;
  pos: string;
  ovr: number;
  club: string;
  nation: string;
  height: number;
  traits: TraitId[];
}

export interface ListingDto {
  id: string;
  defId: string;
  enh: number;
  price: number;
  bargain: boolean;
  source: string;
  sellerClubId: string | null;
  sellerName: string | null;
  createdAt: string;
  card: OwnedCard | null;
  def: ListingDefSummary | null;
  totalOvr: number;
  marketValue: number;
  /** 现价系数（相对基准身价） */
  mult: number;
  /** 现价 = 基准身价 × mult */
  currentPrice: number;
  /** 今日走势箭头 */
  trend: 'up' | 'down' | 'flat';
}

function randomSeed(): number {
  return randomInt(0, 2 ** 31 - 1);
}

function defSummary(def: CardDef): ListingDefSummary {
  return {
    id: def.id,
    name: def.name,
    season: def.season,
    pos: def.pos,
    ovr: def.ovr,
    club: def.club,
    nation: def.nation,
    height: def.height,
    traits: def.traits,
  };
}

function toListingDto(row: ListingRow, info: MultInfo = DEFAULT_MULT_INFO): ListingDto {
  const def = CARD_BY_ID.get(row.defId) ?? null;
  const card = row.card ?? null;
  const totalOvr = (def?.ovr ?? 0) + row.enh + (card ? card.level - 1 : 0);
  const mv = def ? marketValue(def, row.enh) : 0;
  return {
    id: row.id,
    defId: row.defId,
    enh: row.enh,
    price: Number(row.price),
    bargain: row.bargain,
    source: row.source,
    sellerClubId: row.sellerClubId,
    sellerName: row.sellerName,
    createdAt: row.createdAt.toISOString(),
    card,
    def: def ? defSummary(def) : null,
    totalOvr,
    marketValue: mv,
    mult: info.mult,
    currentPrice: Math.round((mv * info.mult) / 100) * 100,
    trend: info.trend,
  };
}

/** 限频触发完整市场 tick（做市商/AI 经理/价格回归），每 60s 至多一次 */
export async function maybeTickMarket(db: AppDb): Promise<void> {
  const rows = await db.select().from(kvStore).where(eq(kvStore.key, 'market_last_tick')).limit(1);
  const last = rows[0]?.value && typeof rows[0].value === 'object' && 'at' in rows[0].value
    ? new Date((rows[0].value as { at: string }).at)
    : null;
  if (last && Date.now() - last.getTime() < MARKET_TICK_INTERVAL_MS) return;
  await tickMarket(db);
  await db.insert(kvStore).values({
    key: 'market_last_tick',
    value: { at: new Date().toISOString() },
  }).onConflictDoUpdate({
    target: kvStore.key,
    set: { value: { at: new Date().toISOString() } },
  });
}

function makeSystemListingRow(rnd: () => number, multFor: (defId: string) => number): typeof listings.$inferInsert {
  const weights = CARDS.map(def => Math.max(1, Math.round(6 - Math.max(0, def.ovr - 78) * 0.3)));
  const total = weights.reduce((s, w) => s + w, 0);
  let rollPick = rnd() * total;
  let def = CARDS[CARDS.length - 1];
  for (let i = 0; i < CARDS.length; i++) {
    rollPick -= weights[i];
    if (rollPick <= 0) { def = CARDS[i]; break; }
  }
  const roll = rnd();
  const enh = roll < 0.7 ? 0 : roll < 0.88 ? 1 : roll < 0.96 ? 2 : 3;
  const bargain = rnd() < 0.07;
  const variance = 0.9 + rnd() * 0.25;
  // 系统补货价 = 现价（基准身价 × mult）× 上下浮动
  const current = Math.round((marketValue(def, enh) * multFor(def.id)) / 100) * 100;
  const price = Math.max(
    1000,
    Math.round((current * variance * (bargain ? 0.8 : 1)) / 100) * 100,
  );
  return {
    id: randomUUID(),
    defId: def.id,
    enh,
    price,
    bargain,
    source: 'system',
    sellerClubId: null,
    sellerName: '系统市场',
    card: null,
    status: 'active',
  };
}

export async function ensureMarket(db: AppDb, tx?: Queryable): Promise<void> {
  const q: Queryable = tx ?? (db as unknown as Queryable);
  const countRows = await q
    .select({ c: sql<number>`count(*)::int` })
    .from(listings)
    .where(and(eq(listings.status, 'active'), eq(listings.source, 'system')));
  const active = Number(countRows[0]?.c ?? 0);
  if (active >= SYSTEM_MARKET_MIN) return;
  const need = SYSTEM_MARKET_TARGET - active;
  const rnd = mulberry32(randomSeed());
  const mults = await loadMultMap(q);
  const batch: (typeof listings.$inferInsert)[] = [];
  for (let i = 0; i < need; i++) batch.push(makeSystemListingRow(rnd, id => mults.get(id)?.mult ?? 1));
  if (batch.length) await q.insert(listings).values(batch);
}

export interface MarketQuery {
  season?: string;
  pos?: string;
  maxPrice?: number;
  minOvr?: number;
  source?: string;
  bargainOnly?: boolean;
  q?: string;
  sort?: 'newest' | 'price_asc' | 'price_desc' | 'ovr_desc' | 'value';
  limit?: number;
}

export async function listMarket(
  db: AppDb,
  query: MarketQuery = {},
): Promise<{ items: ListingDto[]; total: number; activeCount: number; aiClubs: number }> {
  await maybeTickMarket(db);
  await ensureMarket(db);
  const mults = await loadMultMap(db);
  const rows = await db
    .select()
    .from(listings)
    .where(eq(listings.status, 'active'))
    .orderBy(desc(listings.createdAt))
    .limit(500);

  let items = rows.map(r => toListingDto(r, mults.get(r.defId) ?? DEFAULT_MULT_INFO));
  const activeCount = items.length;

  if (query.season) items = items.filter(x => x.def?.season === query.season);
  if (query.pos) {
    items = items.filter(x => x.def?.pos === query.pos);
  }
  if (typeof query.maxPrice === 'number' && Number.isFinite(query.maxPrice)) {
    items = items.filter(x => x.price <= query.maxPrice!);
  }
  if (typeof query.minOvr === 'number' && Number.isFinite(query.minOvr)) {
    items = items.filter(x => x.totalOvr >= query.minOvr!);
  }
  if (query.source === 'system' || query.source === 'club') {
    items = items.filter(x => x.source === query.source);
  }
  if (query.bargainOnly) items = items.filter(x => x.bargain);
  if (query.q) {
    const needle = query.q.trim().toLowerCase();
    if (needle) {
      items = items.filter(x =>
        (x.def?.name ?? '').toLowerCase().includes(needle)
        || (x.def?.club ?? '').toLowerCase().includes(needle)
        || (x.def?.nation ?? '').toLowerCase().includes(needle));
    }
  }

  const sort = query.sort ?? 'newest';
  if (sort === 'price_asc') items.sort((a, b) => a.price - b.price);
  else if (sort === 'price_desc') items.sort((a, b) => b.price - a.price);
  else if (sort === 'ovr_desc') items.sort((a, b) => b.totalOvr - a.totalOvr || a.price - b.price);
  else if (sort === 'value') {
    items.sort((a, b) => a.price / Math.max(1, a.marketValue) - b.price / Math.max(1, b.marketValue));
  } else {
    items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1) || a.price - b.price);
  }

  const limit = Math.min(Math.max(query.limit ?? 120, 1), 200);
  const total = items.length;
  const aiCountRows = await db
    .select({ c: sql<number>`count(*)::int` })
    .from(clubs)
    .where(sql`kind = 'ai'`);
  const aiClubs = Number(aiCountRows[0]?.c ?? 0);
  return { items: items.slice(0, limit), total, activeCount, aiClubs };
}

export async function listMyListings(db: AppDb, actor: Actor): Promise<ListingDto[]> {
  const mults = await loadMultMap(db);
  const rows = await db
    .select()
    .from(listings)
    .where(and(eq(listings.sellerClubId, actor.clubId), eq(listings.status, 'active')))
    .orderBy(desc(listings.createdAt));
  return rows.map(r => toListingDto(r, mults.get(r.defId) ?? DEFAULT_MULT_INFO));
}

export interface BuyResult {
  listingId: string;
  card: OwnedCard;
  def: ListingDefSummary;
  price: number;
  fee: number;
  ep: number;
}

export async function buyListing(
  db: AppDb,
  actor: Actor,
  input: { listingId: string },
): Promise<BuyResult> {
  return withTx(db, async (tx) => {
    const lrows = await tx.select().from(listings).where(eq(listings.id, input.listingId)).for('update');
    const listing = lrows[0];
    assert(listing, '挂牌不存在', 404, 'listing_not_found');
    assert(listing.status === 'active', '该挂牌已成交或已下架', 409, 'listing_unavailable');
    assert(listing.sellerClubId !== actor.clubId, '不能购买自己挂牌的球员', 400, 'own_listing');

    const ids = [actor.clubId, ...(listing.sellerClubId ? [listing.sellerClubId] : [])];
    ids.sort();
    const locked = new Map<string, ClubRow>();
    for (const id of ids) locked.set(id, await lockClub(tx, id));
    const buyer = locked.get(actor.clubId)!;
    const seller = listing.sellerClubId ? locked.get(listing.sellerClubId)! : null;

    const def = CARD_BY_ID.get(listing.defId);
    assert(def, '未知球员卡', 400, 'unknown_card');
    const price = Number(listing.price);
    assert(
      buyer.data.ep >= price,
      `EP 不足：需要 ${price}，当前 ${buyer.data.ep}`,
      400,
      'insufficient_ep',
    );

    let newCard: OwnedCard;
    const snapshot = listing.card;
    if (snapshot) {
      newCard = {
        ...snapshot,
        uid: randomUUID(),
        growth: { ...snapshot.growth },
        growthPts: snapshot.growthPts ?? 0,
      };
    } else {
      newCard = newOwnedCard(listing.defId, listing.enh);
    }

    buyer.data.cards.push(newCard);
    buyer.data.ep -= price;
    buyer.data.career.spent += price;
    await saveClub(tx, buyer.id, buyer.data);
    await recordTxn(tx, buyer.id, 'buy', -price, buyer.data.ep, {
      listingId: listing.id, defId: listing.defId, name: def.name, enh: listing.enh,
      price, sellerClubId: listing.sellerClubId,
    });

    const fee = seller ? Math.round(price * MARKET_FEE_RATE) : 0;
    if (seller) {
      const net = price - fee;
      seller.data.ep += net;
      seller.data.career.earned += net;
      await saveClub(tx, seller.id, seller.data);
      await recordTxn(tx, seller.id, 'sell', net, seller.data.ep, {
        listingId: listing.id, defId: listing.defId, name: def.name, enh: listing.enh,
        price, fee, buyerClubId: buyer.id,
      });
      await audit(tx, seller.id, null, 'market.sold', {
        listingId: listing.id, defId: listing.defId, price, fee, buyerClubId: buyer.id,
      });
    }

    await tx.update(listings)
      .set({ status: 'sold', soldAt: new Date(), buyerClubId: buyer.id })
      .where(eq(listings.id, listing.id));
    await audit(tx, buyer.id, actor.agentId, 'market.buy', {
      listingId: listing.id, defId: listing.defId, name: def.name, price, fee,
      sellerClubId: listing.sellerClubId,
    });

    // 成交影响现价：买方抬价、卖方压价
    await applyTradePrice(tx, def, 'buy');
    if (seller) await applyTradePrice(tx, def, 'sell');

    return {
      listingId: listing.id,
      card: newCard,
      def: defSummary(def),
      price,
      fee,
      ep: buyer.data.ep,
    };
  });
}

export async function listCard(
  db: AppDb,
  actor: Actor,
  input: { uid: string; price: number },
): Promise<ListingDto> {
  assert(Number.isFinite(input.price), '价格必须是数字');
  return withTx(db, async (tx) => {
    const club = await lockClub(tx, actor.clubId);
    const state = club.data;
    const idx = state.cards.findIndex(c => c.uid === input.uid);
    assert(idx >= 0, '球员卡不存在', 404, 'card_not_found');
    const card = state.cards[idx];
    const def = defOf(card);
    // 挂牌范围随现价浮动（现价 = 基准身价 × mult）
    const current = await currentPrice(tx, def, card.enh);
    const min = Math.max(1000, Math.round((current * 0.5) / 100) * 100);
    const max = Math.round((current * 2.5) / 100) * 100;
    const price = Math.round(input.price);
    assert(
      price >= min && price <= max,
      `挂牌价需在 ${min}–${max} EP 之间（现价 ${current}）`,
      400,
      'price_out_of_range',
    );

    const countRows = await tx
      .select({ c: sql<number>`count(*)::int` })
      .from(listings)
      .where(and(eq(listings.sellerClubId, actor.clubId), eq(listings.status, 'active')));
    const active = Number(countRows[0]?.c ?? 0);
    assert(active < MAX_CLUB_LISTINGS, `最多同时挂牌 ${MAX_CLUB_LISTINGS} 张卡`, 400, 'too_many_listings');

    state.cards.splice(idx, 1);
    for (const key of Object.keys(state.squad)) {
      if (state.squad[key] === input.uid) state.squad[key] = null;
    }
    await saveClub(tx, club.id, state);

    const row: typeof listings.$inferInsert = {
      id: randomUUID(),
      defId: card.defId,
      enh: card.enh,
      price,
      bargain: price <= Math.round(current * 0.82),
      source: 'club',
      sellerClubId: club.id,
      sellerName: state.name,
      card,
      status: 'active',
      createdAt: new Date(),
    };
    await tx.insert(listings).values(row);
    await audit(tx, club.id, actor.agentId, 'market.list', {
      listingId: row.id, uid: input.uid, defId: card.defId, name: def.name, price,
    });
    const info = (await loadMultMap(tx)).get(card.defId) ?? DEFAULT_MULT_INFO;
    return toListingDto(row as ListingRow, info);
  });
}

export async function cancelListing(
  db: AppDb,
  actor: Actor,
  input: { listingId: string },
): Promise<{ state: GameState }> {
  return withTx(db, async (tx) => {
    const lrows = await tx.select().from(listings).where(eq(listings.id, input.listingId)).for('update');
    const listing = lrows[0];
    assert(listing, '挂牌不存在', 404, 'listing_not_found');
    assert(listing.sellerClubId === actor.clubId, '只能下架自己俱乐部的挂牌', 403, 'forbidden');
    assert(listing.status === 'active', '该挂牌已成交或已下架', 409, 'listing_unavailable');
    const club = await lockClub(tx, actor.clubId);
    const state = club.data;
    const restored: OwnedCard = listing.card
      ? {
        ...listing.card,
        uid: randomUUID(),
        growth: { ...listing.card.growth },
        growthPts: listing.card.growthPts ?? 0,
      }
      : newOwnedCard(listing.defId, listing.enh);
    state.cards.push(restored);
    await saveClub(tx, club.id, state);
    await tx.update(listings)
      .set({ status: 'cancelled', soldAt: new Date() })
      .where(eq(listings.id, listing.id));
    await audit(tx, club.id, actor.agentId, 'market.cancel', {
      listingId: listing.id, defId: listing.defId, price: Number(listing.price),
    });
    return { state };
  });
}

export async function quickSell(
  db: AppDb,
  actor: Actor,
  input: { uid: string },
): Promise<{ price: number; ep: number; removedFromSquad: boolean }> {
  return withTx(db, async (tx) => {
    const club = await lockClub(tx, actor.clubId);
    const state = club.data;
    const idx = state.cards.findIndex(c => c.uid === input.uid);
    assert(idx >= 0, '球员卡不存在', 404, 'card_not_found');
    const card = state.cards[idx];
    const def = defOf(card);
    const price = sellValue(card);
    state.cards.splice(idx, 1);
    let removedFromSquad = false;
    for (const key of Object.keys(state.squad)) {
      if (state.squad[key] === input.uid) {
        state.squad[key] = null;
        removedFromSquad = true;
      }
    }
    state.ep += price;
    state.career.earned += price;
    await saveClub(tx, club.id, state);
    await recordTxn(tx, club.id, 'sell', price, state.ep, {
      quick: true, defId: card.defId, name: def.name, enh: card.enh, level: card.level,
    });
    await audit(tx, club.id, actor.agentId, 'market.quick_sell', {
      uid: input.uid, defId: card.defId, name: def.name, price,
    });
    // 快速出售给系统 = 供给增加，压价
    await applyTradePrice(tx, def, 'sell');
    return { price, ep: state.ep, removedFromSquad };
  });
}
