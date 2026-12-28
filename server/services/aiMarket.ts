import { randomInt, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { CARDS, CARD_BY_ID } from '../../src/game/data';
import {
  analyzeSquad, autoFillSquad, defOf, marketValue, mulberry32,
  newGameState, newOwnedCard, ovrOf,
} from '../../src/game/engine';
import { FORMATIONS, FORMATION_IDS } from '../../src/game/tactics';
import type { CardDef, FormationId, GameState, OwnedCard, Pos } from '../../src/game/types';
import type { AppDb } from '../db';
import { clubs, listings, kvStore } from '../db/schema';
import { audit, lockClub, recordTxn, saveClub, withTx, type ClubRow } from './common';
import {
  applyTradePrice, loadMultMap, tickMarketState, type MultInfo,
} from './marketState';

const AI_MANAGER_COUNT = Math.max(1, Number(process.env.AI_MANAGER_COUNT ?? 2));
const AI_LISTING_CAP = 20;
const ACTIVE_LIMIT = 300;

const MANAGER_NAMES = ['钢铁之师', '银河舰队', '绿茵教父', '北境狼群', '南港海盗', '山城雄鹰'];
const MAKER_NAMES = ['AI 做市商', '金主财团'];

export interface TickSummary {
  aiClubs: number;
  trades: number;
}

function rnd(seed?: number): () => number {
  return mulberry32(seed ?? randomInt(0, 2 ** 31 - 1));
}

function posCompatible(def: CardDef, pos: Pos): boolean {
  return def.pos === pos || def.alt.includes(pos);
}

/** 用随机的中档球员搭一套 AI 俱乐部首发（保证有真实补强需求） */
function buildAiState(name: string, marketMaker: boolean): GameState {
  const r = rnd();
  const formation = FORMATION_IDS[Math.floor(r() * FORMATION_IDS.length)] as FormationId;
  const slots = FORMATIONS[formation].slots;
  const pool = CARDS.filter(c => (marketMaker ? c.ovr >= 76 && c.ovr <= 88 : c.ovr >= 70 && c.ovr <= 84));
  const used = new Set<string>();
  const cards: OwnedCard[] = [];
  for (const slot of slots) {
    const fits = pool.filter(c => !used.has(c.id) && posCompatible(c, slot.pos));
    if (!fits.length) continue;
    const pick = fits[Math.floor(r() * fits.length)];
    used.add(pick.id);
    cards.push(newOwnedCard(pick.id, r() < 0.25 ? 1 : 0));
  }
  const state = {
    ...newGameState(name),
    formation,
    cards,
    ep: marketMaker ? 200000 : Math.round((80000 + r() * 40000) / 1000) * 1000,
  };
  autoFillSquad(state);
  return state;
}

/** 创建 AI 经理俱乐部与做市商（幂等，只建一次） */
export async function ensureAiClubs(db: AppDb): Promise<void> {
  const existing = await db.select().from(kvStore).where(eq(kvStore.key, 'ai_clubs_seeded')).limit(1);
  if (existing.length) return;
  await withTx(db, async (tx) => {
    const again = await tx.select().from(kvStore).where(eq(kvStore.key, 'ai_clubs_seeded')).limit(1);
    if (again.length) return;
    const r = rnd();
    for (let i = 0; i < AI_MANAGER_COUNT; i++) {
      const name = MANAGER_NAMES[Math.floor(r() * MANAGER_NAMES.length)];
      await tx.insert(clubs).values({ id: randomUUID(), name, kind: 'ai', data: buildAiState(name, false) });
    }
    await tx.insert(clubs).values({ id: randomUUID(), name: MAKER_NAMES[0], kind: 'ai', data: buildAiState(MAKER_NAMES[0], true) });
    await tx.insert(kvStore).values({ key: 'ai_clubs_seeded', value: { at: new Date().toISOString() } });
  });
}

function priceOf(def: CardDef, enh: number, mult: number): number {
  return Math.round((marketValue(def, enh) * mult) / 100) * 100;
}

export interface ListingLike {
  id: string;
  defId: string;
  enh: number;
  price: number;
  bargain: boolean;
  source: string;
  sellerClubId: string | null;
  sellerName: string | null;
  card: OwnedCard | null;
  status: string;
}

function listingOf(row: typeof listings.$inferSelect): ListingLike {
  return {
    id: row.id,
    defId: row.defId,
    enh: row.enh,
    price: Number(row.price),
    bargain: row.bargain,
    source: row.source,
    sellerClubId: row.sellerClubId,
    sellerName: row.sellerName,
    card: row.card,
    status: row.status,
  };
}

async function activeListings(db: AppDb): Promise<ListingLike[]> {
  const rows = await db
    .select()
    .from(listings)
    .where(eq(listings.status, 'active'))
    .orderBy(listings.createdAt)
    .limit(ACTIVE_LIMIT);
  return rows.map(listingOf);
}

async function aiBuy(
  db: AppDb,
  clubRow: ClubRow,
  listing: ListingLike,
): Promise<boolean> {
  const def = CARD_BY_ID.get(listing.defId);
  if (!def) return false;
  return withTx(db, async (tx) => {
    const lrows = await tx.select().from(listings).where(eq(listings.id, listing.id)).for('update');
    const current = lrows[0];
    if (!current || current.status !== 'active') return false;

    const ids = [clubRow.id, ...(current.sellerClubId ? [current.sellerClubId] : [])].sort();
    const locked = new Map<string, ClubRow>();
    for (const id of ids) locked.set(id, await lockClub(tx, id));
    const buyer = locked.get(clubRow.id)!;
    const seller = current.sellerClubId ? locked.get(current.sellerClubId)! : null;

    const price = Number(current.price);
    if (buyer.data.ep < price) return false;

    const snapshot = current.card;
    const newCard = snapshot
      ? { ...snapshot, uid: randomUUID(), growth: { ...snapshot.growth }, growthPts: snapshot.growthPts ?? 0 }
      : newOwnedCard(current.defId, current.enh);
    buyer.data.cards.push(newCard);
    buyer.data.ep -= price;
    buyer.data.career.spent += price;
    autoFillSquad(buyer.data);
    await saveClub(tx, buyer.id, buyer.data);
    await recordTxn(tx, buyer.id, 'buy', -price, buyer.data.ep, {
      listingId: current.id, defId: current.defId, name: def.name, enh: current.enh,
      price, sellerClubId: current.sellerClubId, ai: true,
    });

    if (seller) {
      const fee = Math.round(price * 0.1);
      const net = price - fee;
      seller.data.ep += net;
      seller.data.career.earned += net;
      await saveClub(tx, seller.id, seller.data);
      await recordTxn(tx, seller.id, 'sell', net, seller.data.ep, {
        listingId: current.id, defId: current.defId, name: def.name, enh: current.enh,
        price, fee, buyerClubId: buyer.id, ai: true,
      });
    }

    await tx.update(listings).set({ status: 'sold', soldAt: new Date(), buyerClubId: buyer.id })
      .where(eq(listings.id, current.id));
    await audit(tx, buyer.id, null, 'market.buy', {
      listingId: current.id, defId: current.defId, name: def.name, price, ai: true,
    });

    await applyTradePrice(tx, def, 'buy');
    if (seller) await applyTradePrice(tx, def, 'sell');
    return true;
  });
}

async function aiSell(
  db: AppDb,
  clubRow: ClubRow,
  card: OwnedCard,
  mults: Map<string, MultInfo>,
  priceMult: number,
): Promise<boolean> {
  const def = defOf(card);
  const info = mults.get(def.id);
  const current = priceOf(def, card.enh, info?.mult ?? 1);
  const price = Math.max(1000, Math.round((current * priceMult) / 100) * 100);
  return withTx(db, async (tx) => {
    const club = await lockClub(tx, clubRow.id);
    const state = club.data;
    const idx = state.cards.findIndex(c => c.uid === card.uid);
    if (idx < 0) return false;

    const rows = await tx
      .select({ n: listings.id })
      .from(listings)
      .where(and(eq(listings.sellerClubId, club.id), eq(listings.status, 'active')));
    if (rows.length >= AI_LISTING_CAP) return false;

    const [removed] = state.cards.splice(idx, 1);
    await saveClub(tx, club.id, state);
    await tx.insert(listings).values({
      id: randomUUID(),
      defId: removed.defId,
      enh: removed.enh,
      price,
      bargain: price <= Math.round(current * 0.82),
      source: 'club',
      sellerClubId: club.id,
      sellerName: state.name,
      card: removed,
      status: 'active',
      createdAt: new Date(),
    });
    await audit(tx, club.id, null, 'market.list', {
      defId: removed.defId, name: def.name, price, ai: true,
    });
    return true;
  });
}

/** AI 经理：补齐首发 → 升级最弱位置 → 卖冗余替补，每次 tick 至多一笔 */
async function managerAct(db: AppDb, clubRow: ClubRow, mults: Map<string, MultInfo>): Promise<boolean> {
  const state = clubRow.data;
  state.ep = Math.min(state.ep + 1200, 500000);
  autoFillSquad(state);
  const analysis = analyzeSquad(state);

  if (analysis.filled < 11) {
    const emptySlot = FORMATIONS[state.formation].slots.find(s => !state.squad[s.id]);
    if (!emptySlot) return false;
    const listings = (await activeListings(db)).filter(l => {
      const def = CARD_BY_ID.get(l.defId);
      return def && posCompatible(def, emptySlot.pos) && l.price <= state.ep * 0.9;
    });
    const pick = listings.sort((a, b) => a.price - b.price)[0];
    if (pick) return aiBuy(db, clubRow, pick);
    return false;
  }

  const weakest = [...analysis.entries].sort((a, b) => a.effOvr - b.effOvr)[0];
  if (!weakest) return false;
  const candidates = (await activeListings(db))
    .map(l => {
      const def = CARD_BY_ID.get(l.defId);
      if (!def) return null;
      if (!posCompatible(def, weakest.slotPos)) return null;
      if (def.ovr <= weakest.def.ovr) return null;
      if (l.price > state.ep * 0.9) return null;
      return { l, def, value: (def.ovr - weakest.def.ovr) / Math.max(1, l.price) };
    })
    .filter((x): x is { l: ListingLike; def: CardDef; value: number } => x !== null);
  const best = candidates.sort((a, b) => b.value - a.value)[0];
  if (best) return aiBuy(db, clubRow, best.l);

  // 无合适的升级目标 → 卖一条最差的替补（超出首发 + 1 后备）
  if (state.cards.length > 12) {
    const squadIds = new Set(Object.values(state.squad).filter((v): v is string => Boolean(v)));
    const bench = state.cards.filter(c => !squadIds.has(c.uid)).sort((a, b) => ovrOf(a) - ovrOf(b));
    if (bench[0]) return aiSell(db, clubRow, bench[0], mults, 0.95);
  }
  return false;
}

/** 做市商：低价扫货（<现价 85%）→ 高价挂出（1.1×现价）赚价差，提供双边流动性 */
async function makerAct(db: AppDb, clubRow: ClubRow, mults: Map<string, MultInfo>): Promise<boolean> {
  const state = clubRow.data;
  state.ep = Math.min(state.ep + 1500, 600000);

  const undervalued = (await activeListings(db))
    .filter(l => l.sellerClubId !== clubRow.id)
    .map(l => {
      const def = CARD_BY_ID.get(l.defId);
      if (!def) return null;
      const info = mults.get(def.id);
      const current = priceOf(def, l.enh, info?.mult ?? 1);
      if (current <= 0 || l.price >= current * 0.85) return null;
      if (l.price > state.ep * 0.9) return null;
      return { l, def, discount: current - l.price };
    })
    .filter((x): x is { l: ListingLike; def: CardDef; discount: number } => x !== null)
    .sort((a, b) => b.discount - a.discount);
  if (undervalued[0]) return aiBuy(db, clubRow, undervalued[0].l);

  // 没有低价货可扫 → 把手里非主力的卡按 1.1×现价挂出
  if (state.cards.length > 8) {
    const squadIds = new Set(Object.values(state.squad).filter((v): v is string => Boolean(v)));
    const bench = state.cards.filter(c => !squadIds.has(c.uid)).sort((a, b) => ovrOf(a) - ovrOf(b));
    if (bench[0]) return aiSell(db, clubRow, bench[0], mults, 1.1);
  }
  return false;
}

/** 让所有 AI 俱乐部各行动一次（买/卖/闲置） */
export async function tickAiMarket(db: AppDb): Promise<TickSummary> {
  await ensureAiClubs(db);
  const rows = await db.select().from(clubs).where(eq(clubs.kind, 'ai'));
  const mults = await loadMultMap(db);
  let trades = 0;
  for (const row of rows) {
    const isMaker = row.name === MAKER_NAMES[0];
    const acted = isMaker ? await makerAct(db, row, mults) : await managerAct(db, row, mults);
    if (acted) {
      trades += 1;
    } else {
      // 空闲 tick 也要把被动收入落盘，避免白挂机不涨钱
      await saveClub(db, row.id, row.data);
    }
  }
  return { aiClubs: rows.length, trades };
}

/** 完整市场 tick：价格回归 + AI 行动 */
export async function tickMarket(db: AppDb): Promise<TickSummary> {
  await tickMarketState(db);
  return tickAiMarket(db);
}
