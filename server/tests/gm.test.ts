import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { CARDS } from '../../src/game/data';
import { newGameState } from '../../src/game/engine';
import { openAndMigrate, type AppDb, type DbHandle } from '../db';
import { clubs, marketState, transactions } from '../db/schema';
import type { Actor } from '../auth';
import {
  gmDeleteCard, gmGrantCard, gmGrantEp, gmMaxAllCards, gmSetMarketMult, gmSetSeason,
  gmUpdateCard,
} from '../services/gm';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;

let handle: DbHandle;
let db: AppDb;

test.before(async () => {
  handle = await openAndMigrate();
  db = handle.db;
});

test.after(async () => {
  await handle.close();
});

function actorOf(clubId: string): Actor {
  return {
    agentId: randomUUID(),
    clubId,
    name: 'GM 测试员',
    scopes: ['read', 'play', 'trade', 'admin'],
    kind: 'agent',
  };
}

async function makeClub(): Promise<{ clubId: string; actor: Actor }> {
  const clubId = randomUUID();
  const state = newGameState('GM 测试俱乐部');
  await db.insert(clubs).values({ id: clubId, name: state.name, kind: 'human', data: state });
  return { clubId, actor: actorOf(clubId) };
}

async function readState(clubId: string) {
  const rows = await db.select().from(clubs).where(eq(clubs.id, clubId)).limit(1);
  return rows[0].data;
}

test('gmGrantEp：delta 增减、set 直接设置、下限 0', async () => {
  const { clubId, actor } = await makeClub();
  const before = (await readState(clubId)).ep;

  const r1 = await gmGrantEp(db, actor, { delta: 50000 });
  assert.equal(r1.ep, before + 50000);
  assert.equal((await readState(clubId)).ep, before + 50000);

  const r2 = await gmGrantEp(db, actor, { set: 9999999 });
  assert.equal(r2.ep, 9999999);

  const r3 = await gmGrantEp(db, actor, { delta: -100000000 });
  assert.equal(r3.ep, 0);

  const txns = await db.select().from(transactions).where(eq(transactions.clubId, clubId));
  assert.ok(txns.some(t => t.type === 'gm'), '应记录 gm 流水');
});

test('gmGrantCard：批量发卡并应用强化/等级', async () => {
  const { clubId, actor } = await makeClub();
  const def = CARDS.find(c => c.ovr >= 85)!;
  const before = (await readState(clubId)).cards.length;

  const res = await gmGrantCard(db, actor, {
    defId: def.id, count: 2, enh: 5, level: 3, contract: 30, growthPts: 12,
  });
  assert.equal(res.count, 2);
  assert.equal(res.cards.length, 2);
  for (const c of res.cards) {
    assert.equal(c.defId, def.id);
    assert.equal(c.enh, 5);
    assert.equal(c.level, 3);
    assert.equal(c.contract, 30);
    assert.equal(c.growthPts, 12);
  }
  assert.equal((await readState(clubId)).cards.length, before + 2);
});

test('gmUpdateCard：改卡生效且越界参数被拒', async () => {
  const { clubId, actor } = await makeClub();
  const state = await readState(clubId);
  const card = state.cards[0];

  const updated = await gmUpdateCard(db, actor, {
    uid: card.uid, enh: 10, level: 10, contract: 40, growthPts: 99, stamina: 100, injury: 0,
  });
  assert.equal(updated.enh, 10);
  assert.equal(updated.level, 10);
  assert.equal(updated.contract, 40);
  assert.equal(updated.growthPts, 99);

  await assert.rejects(
    () => gmUpdateCard(db, actor, { uid: card.uid, enh: 11 }),
    /强化等级需在 0-10/,
  );
  await assert.rejects(
    () => gmUpdateCard(db, actor, { uid: card.uid, level: 0 }),
    /等级需在 1-10/,
  );
  await assert.rejects(
    () => gmGrantCard(db, actor, { defId: 'not-exist-id' }),
    /未知球员卡/,
  );
});

test('gmDeleteCard：删除卡并清理首发引用', async () => {
  const { clubId, actor } = await makeClub();
  const state = await readState(clubId);
  const starterUid = state.cards[0].uid;
  assert.ok(Object.values(state.squad).includes(starterUid), '初始首发应包含第一张卡');

  await gmDeleteCard(db, actor, { uid: starterUid });
  const after = await readState(clubId);
  assert.ok(!after.cards.some(c => c.uid === starterUid), '卡应被删除');
  assert.ok(!Object.values(after.squad).includes(starterUid), '首发引用应被清空');
});

test('gmMaxAllCards：全部卡拉满', async () => {
  const { clubId, actor } = await makeClub();
  const res = await gmMaxAllCards(db, actor);
  const state = await readState(clubId);
  assert.equal(res.cards, state.cards.length);
  for (const c of state.cards) {
    assert.equal(c.enh, 10);
    assert.equal(c.level, 10);
    assert.equal(c.contract, 40);
    assert.equal(c.growthPts, 99);
    assert.equal(c.stamina, 100);
    assert.equal(c.injury, 0);
  }
});

test('gmSetSeason：修改联赛与杯赛进度，非法级别被拒', async () => {
  const { clubId, actor } = await makeClub();
  const season = await gmSetSeason(db, actor, {
    division: 5, points: 88, cupsWon: 2, cupRound: 3, cupActive: true,
  });
  assert.equal(season.division, 5);
  assert.equal(season.points, 88);
  assert.equal(season.cupsWon, 2);
  assert.equal(season.cupActive, true);
  const state = await readState(clubId);
  assert.equal(state.career.bestDivision, 5);

  await assert.rejects(
    () => gmSetSeason(db, actor, { division: 6 }),
    /联赛级别需在 1-5/,
  );
});

test('gmSetMarketMult：单卡/全市场强设并以 [0.5, 2.5] 钳制', async () => {
  const { actor } = await makeClub();
  const def = CARDS.find(c => c.ovr >= 80)!;

  const one = await gmSetMarketMult(db, actor, { defId: def.id, mult: 1.8 });
  assert.equal(one.mult, 1.8);
  const row = (await db.select().from(marketState).where(eq(marketState.cardId, def.id)).limit(1))[0];
  assert.equal(Number(row.mult), 1.8);
  assert.equal(Number(row.dailyDelta), 0);

  const clamped = await gmSetMarketMult(db, actor, { defId: def.id, mult: 9 });
  assert.equal(clamped.mult, 2.5);
  const row2 = (await db.select().from(marketState).where(eq(marketState.cardId, def.id)).limit(1))[0];
  assert.equal(Number(row2.mult), 2.5);

  // 先给全市场准备一些行，再统一设为 0.8
  const def2 = CARDS.find(c => c.id !== def.id && c.ovr >= 70)!;
  await gmSetMarketMult(db, actor, { defId: def2.id, mult: 1.2 });
  const all = await gmSetMarketMult(db, actor, { mult: 0.8 });
  assert.ok(all.updated >= 2);
  assert.equal(all.mult, 0.8);
  const row3 = (await db.select().from(marketState).where(eq(marketState.cardId, def2.id)).limit(1))[0];
  assert.equal(Number(row3.mult), 0.8);
});
