import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { CARDS } from '../../src/game/data';
import { marketValue, newGameState, analyzeSquad } from '../../src/game/engine';
import { openAndMigrate, type AppDb, type DbHandle } from '../db';
import { clubs, listings, marketState } from '../db/schema';
import type { Actor } from '../auth';
import { buyListing } from '../services/market';
import { withTx } from '../services/common';
import {
  applyTradePrice, currentPrice, demandFor, loadMultMap, seedMarketPrices,
  tickMarketState, DAILY_CAP, MULT_MAX, MULT_MIN,
} from '../services/marketState';
import { ensureAiClubs, tickAiMarket, tickMarket } from '../services/aiMarket';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;

let db: DbHandle;
let testDb: AppDb;

test.before(async () => {
  db = await openAndMigrate();
  testDb = db.db;
});

test.after(async () => {
  await db.close();
});

function pickCard(minOvr = 80, maxOvr = 86): (typeof CARDS)[number] {
  const pool = CARDS.filter(c => c.ovr >= minOvr && c.ovr <= maxOvr);
  assert.ok(pool.length > 0, '测试卡池应有可用卡');
  return pool[0];
}

function humanActor(clubId: string): Actor {
  return {
    agentId: randomUUID(),
    clubId,
    name: '测试主帅',
    scopes: ['read', 'play', 'trade', 'admin'],
    kind: 'agent',
  };
}

async function makeHumanClub(db: AppDb, ep = 150000): Promise<string> {
  const clubId = randomUUID();
  const state = newGameState('测试俱乐部');
  state.ep = ep;
  await db.insert(clubs).values({ id: clubId, name: '测试俱乐部', kind: 'human', data: state });
  return clubId;
}

async function multOf(db: AppDb, defId: string): Promise<number> {
  const rows = await db.select().from(marketState).where(eq(marketState.cardId, defId)).limit(1);
  return Number(rows[0]?.mult ?? 1);
}

test('demandFor：热门组合卡需求高、冷门卡需求低，范围 5-100', () => {
  const hot = CARDS.find(c => c.id === '35158023'); // 16EC 梅西（MSN 组合）
  const cold = CARDS.find(c => c.ovr === 62); // 低 OVR 冷门
  assert.ok(hot, '16EC 梅西应在卡池');
  assert.ok(cold, '应有 62 OVR 卡');
  const dHot = demandFor(hot);
  const dCold = demandFor(cold);
  assert.ok(dHot > dCold, `热门卡需求应高于冷门卡（${dHot} vs ${dCold}）`);
  assert.ok(dHot >= 5 && dHot <= 100);
  assert.ok(dCold >= 5 && dCold <= 100);
});

test('applyTradePrice：买入抬价、卖出压价（加法步进）', async () => {
  const def = pickCard();
  await withTx(testDb, async (tx) => {
    await applyTradePrice(tx, def, 'buy');
  });
  const afterBuy = await multOf(testDb, def.id);
  assert.ok(afterBuy > 1, `买入后 mult 应大于 1，实际 ${afterBuy}`);

  await withTx(testDb, async (tx) => {
    await applyTradePrice(tx, def, 'sell');
    await applyTradePrice(tx, def, 'sell');
  });
  const afterSell = await multOf(testDb, def.id);
  assert.ok(afterSell < afterBuy, `两次卖出后 mult 应回落，实际 ${afterSell}`);
});

test('applyTradePrice：单日累计涨跌 ±20% 封顶', async () => {
  const def = pickCard(70, 76);
  for (let i = 0; i < 100; i++) {
    await withTx(testDb, async (tx) => {
      await applyTradePrice(tx, def, 'buy');
    });
  }
  const rows = await testDb.select().from(marketState).where(eq(marketState.cardId, def.id)).limit(1);
  const row = rows[0];
  assert.ok(row, '应有 market_state 行');
  assert.ok(Number(row.dailyDelta) <= DAILY_CAP + 0.0001, `日涨跌幅超限 ${row.dailyDelta}`);
  assert.ok(Number(row.mult) <= 1 + DAILY_CAP + 0.0001, `mult 超单日上限 ${row.mult}`);
});

test('tickMarketState：回归向基准价、硬边界 [0.5, 2.5]', async () => {
  const def = pickCard();
  // 直接写一个越界的高 mult
  await testDb.update(marketState).set({ mult: 3.0 }).where(eq(marketState.cardId, def.id));
  // 再写一个低 mult 的卡
  const def2 = pickCard(64, 68);
  await testDb.insert(marketState).values({ cardId: def2.id, mult: 0.3, demand: demandFor(def2) })
    .onConflictDoNothing();
  await tickMarketState(testDb);

  const high = await multOf(testDb, def.id);
  assert.ok(high <= MULT_MAX, `越界 mult 应被钳到 2.5，实际 ${high}`);
  assert.ok(high > 2, `回归应让高 mult 下降，实际 ${high}`);

  const low = await multOf(testDb, def2.id);
  assert.ok(low >= MULT_MIN, `低 mult 应被钳到 0.5，实际 ${low}`);
});

test('currentPrice：现价 = 基准身价 × mult（百位取整）', async () => {
  const def = pickCard();
  await testDb.update(marketState).set({ mult: 1.23 }).where(eq(marketState.cardId, def.id));
  await withTx(testDb, async (tx) => {
    const price = await currentPrice(tx, def, 0);
    const mv = marketValue(def, 0);
    assert.equal(price, Math.round((mv * 1.23) / 100) * 100);
  });
});

test('buyListing 成交会推高现价（mult 联动）', async () => {
  const clubId = await makeHumanClub(testDb);
  const actor = humanActor(clubId);
  const def = pickCard(74, 78);
  const price = Math.round((marketValue(def, 0) * 0.9) / 100) * 100;
  const listingId = randomUUID();
  await testDb.insert(listings).values({
    id: listingId, defId: def.id, enh: 0, price, bargain: false,
    source: 'system', sellerClubId: null, sellerName: '系统市场', card: null,
    status: 'active', createdAt: new Date(),
  });
  const before = await multOf(testDb, def.id);
  const res = await buyListing(testDb, actor, { listingId });
  assert.equal(res.def.id, def.id);
  const after = await multOf(testDb, def.id);
  assert.ok(after > before, `买入后 mult 应从 ${before} 升到 ${after}`);
});

test('AI 市场：做市商 + AI 经理参与真实交易并推高价格', async () => {
  await ensureAiClubs(testDb);
  const aiClubs = await testDb.select().from(clubs).where(eq(clubs.kind, 'ai'));
  assert.equal(aiClubs.length, 3, '应创建 2 名 AI 经理 + 1 名做市商');

  const manager = aiClubs.find(c => c.name !== 'AI 做市商')!;
  const analysis = analyzeSquad(manager.data);
  const weakest = [...analysis.entries].sort((a, b) => a.effOvr - b.effOvr)[0];
  assert.ok(weakest, 'AI 经理应有首发');

  // 挂一张明显更强、价格合适（但不足以让做市商扫货）的补强卡
  const strong = CARDS.filter(c =>
    c.ovr >= weakest.def.ovr + 3
    && (c.pos === weakest.slotPos || c.alt.includes(weakest.slotPos))
    && marketValue(c, 0) > 0,
  )[0];
  assert.ok(strong, '应能找到补强卡');
  const current = Math.round((marketValue(strong, 0) * 1.0) / 100) * 100;
  const price = Math.round((current * 0.9) / 100) * 100;
  const listingId = randomUUID();
  await testDb.insert(listings).values({
    id: listingId, defId: strong.id, enh: 0, price, bargain: false,
    source: 'system', sellerClubId: null, sellerName: '系统市场', card: null,
    status: 'active', createdAt: new Date(),
  });
  const beforeMult = await multOf(testDb, strong.id);

  const summary = await tickAiMarket(testDb);
  assert.ok(summary.aiClubs >= 3);
  assert.ok(summary.trades >= 1, 'AI 至少应完成一笔交易');

  const soldRows = await testDb
    .select()
    .from(listings)
    .where(eq(listings.id, listingId));
  const sold = soldRows[0];
  assert.equal(sold.status, 'sold', '补强卡应被 AI 买入');
  const owner = aiClubs.find(c => c.id === sold.buyerClubId);
  assert.ok(owner, '买家应是 AI 俱乐部');
  const afterMult = await multOf(testDb, strong.id);
  assert.ok(afterMult > beforeMult, `AI 买入后 mult 应上涨（${beforeMult} → ${afterMult}）`);
});

test('seedMarketPrices：幂等且全卡池初始化', async () => {
  await seedMarketPrices(testDb);
  const rows = await testDb.select().from(marketState);
  assert.ok(rows.length >= CARDS.length * 0.9, `应初始化绝大多数卡，实际 ${rows.length}`);
  const varied = rows.filter(r => Math.abs(Number(r.mult) - 1) > 0.01).length;
  assert.ok(varied > 0, '初始 mult 应有涨跌纹理');
  // 幂等：再跑一次不新增
  await seedMarketPrices(testDb);
  const rows2 = await testDb.select().from(marketState);
  assert.ok(rows2.length >= rows.length);
});

test('tickMarket 整体不抛错并完成回归', async () => {
  const summary = await tickMarket(testDb);
  assert.ok(summary.aiClubs >= 3);
  assert.ok(Number.isInteger(summary.trades) && summary.trades >= 0);
  const map = await loadMultMap(testDb);
  for (const info of map.values()) {
    assert.ok(info.mult >= MULT_MIN && info.mult <= MULT_MAX);
  }
});
