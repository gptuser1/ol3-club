import { eq, sql } from 'drizzle-orm';
import { CARD_BY_ID } from '../../src/game/data';
import {
  CUP_ROUND_NAMES, DIVISIONS, MAX_ENH, MAX_LEVEL, newOwnedCard,
} from '../../src/game/engine';
import type { OwnedCard, SeasonState } from '../../src/game/types';
import type { Actor } from '../auth';
import type { AppDb } from '../db';
import { marketState } from '../db/schema';
import { assert } from '../errors';
import {
  audit, lockClub, recordTxn, saveClub, withTx,
} from './common';
import { MULT_MAX, MULT_MIN, ensureMarketState } from './marketState';

export interface GmEpInput {
  delta?: number;
  set?: number;
}

export interface GmEpResult {
  ep: number;
  delta: number;
}

/** GM：加钱 / 直接设 EP（下限 0），记录一条 gm 流水 */
export async function gmGrantEp(
  db: AppDb,
  actor: Actor,
  input: GmEpInput,
): Promise<GmEpResult> {
  const hasDelta = typeof input.delta === 'number' && Number.isFinite(input.delta);
  const hasSet = typeof input.set === 'number' && Number.isFinite(input.set);
  assert(hasDelta || hasSet, '需要提供 delta 或 set', 400, 'invalid_input');

  return withTx(db, async (tx) => {
    const club = await lockClub(tx, actor.clubId);
    const state = club.data;
    const before = state.ep;
    const next = hasSet
      ? Math.max(0, Math.round(input.set!))
      : Math.max(0, Math.round(before + input.delta!));
    const delta = next - before;
    state.ep = next;
    await recordTxn(tx, club.id, 'gm', delta, next, { gm: true, action: 'ep' });
    await saveClub(tx, club.id, state);
    await audit(tx, club.id, actor.agentId, 'gm.ep', { before, after: next, delta });
    return { ep: next, delta };
  });
}

export interface GmCardPatch {
  enh?: number;
  level?: number;
  exp?: number;
  contract?: number;
  growthPts?: number;
  stamina?: number;
  injury?: number;
}

function applyCardPatch(card: OwnedCard, patch: GmCardPatch): void {
  if (patch.enh !== undefined) {
    assert(
      Number.isFinite(patch.enh) && patch.enh >= 0 && patch.enh <= MAX_ENH,
      `强化等级需在 0-${MAX_ENH}`,
      400,
      'invalid_input',
    );
    card.enh = Math.round(patch.enh);
  }
  if (patch.level !== undefined) {
    assert(
      Number.isFinite(patch.level) && patch.level >= 1 && patch.level <= MAX_LEVEL,
      `等级需在 1-${MAX_LEVEL}`,
      400,
      'invalid_input',
    );
    card.level = Math.round(patch.level);
  }
  if (patch.exp !== undefined) {
    assert(Number.isFinite(patch.exp) && patch.exp >= 0, '经验不能为负', 400, 'invalid_input');
    card.exp = Math.round(patch.exp);
  }
  if (patch.contract !== undefined) {
    assert(
      Number.isFinite(patch.contract) && patch.contract >= 0 && patch.contract <= 40,
      '合同场次需在 0-40',
      400,
      'invalid_input',
    );
    card.contract = Math.round(patch.contract);
  }
  if (patch.growthPts !== undefined) {
    assert(
      Number.isFinite(patch.growthPts) && patch.growthPts >= 0 && patch.growthPts <= 999,
      '成长点需在 0-999',
      400,
      'invalid_input',
    );
    card.growthPts = Math.round(patch.growthPts);
  }
  if (patch.stamina !== undefined) {
    assert(
      Number.isFinite(patch.stamina) && patch.stamina >= 0 && patch.stamina <= 100,
      '体力需在 0-100',
      400,
      'invalid_input',
    );
    card.stamina = Math.round(patch.stamina);
  }
  if (patch.injury !== undefined) {
    assert(
      Number.isFinite(patch.injury) && patch.injury >= 0 && patch.injury <= 99,
      '伤病场次需在 0-99',
      400,
      'invalid_input',
    );
    card.injury = Math.round(patch.injury);
  }
}

export interface GmGrantCardInput extends GmCardPatch {
  defId: string;
  count?: number;
}

export interface GmGrantCardResult {
  cards: OwnedCard[];
  count: number;
  ep: number;
}

/** GM：发卡（指定 defId，可带强化/等级/数量） */
export async function gmGrantCard(
  db: AppDb,
  actor: Actor,
  input: GmGrantCardInput,
): Promise<GmGrantCardResult> {
  const def = CARD_BY_ID.get(input.defId);
  assert(def, '未知球员卡', 400, 'unknown_card');
  const count = input.count === undefined ? 1 : Math.round(input.count);
  assert(
    Number.isFinite(count) && count >= 1 && count <= 50,
    '发卡数量需在 1-50',
    400,
    'invalid_input',
  );

  return withTx(db, async (tx) => {
    const club = await lockClub(tx, actor.clubId);
    const state = club.data;
    const cards: OwnedCard[] = [];
    for (let i = 0; i < count; i++) {
      const card = newOwnedCard(def.id);
      applyCardPatch(card, input);
      state.cards.push(card);
      cards.push(card);
    }
    await saveClub(tx, club.id, state);
    await audit(tx, club.id, actor.agentId, 'gm.grant_card', {
      defId: def.id, name: def.name, count,
      patch: {
        enh: input.enh, level: input.level, contract: input.contract, growthPts: input.growthPts,
      },
    });
    return { cards, count, ep: state.ep };
  });
}

/** GM：修改自己已有的一张卡 */
export async function gmUpdateCard(
  db: AppDb,
  actor: Actor,
  input: { uid: string } & GmCardPatch,
): Promise<OwnedCard> {
  return withTx(db, async (tx) => {
    const club = await lockClub(tx, actor.clubId);
    const state = club.data;
    const card = state.cards.find(c => c.uid === input.uid);
    assert(card, '球员卡不存在', 404, 'card_not_found');
    applyCardPatch(card, input);
    await saveClub(tx, club.id, state);
    await audit(tx, club.id, actor.agentId, 'gm.update_card', {
      uid: card.uid, defId: card.defId, patch: input,
    });
    return card;
  });
}

/** GM：删除自己的一张卡（同时清掉首发引用） */
export async function gmDeleteCard(
  db: AppDb,
  actor: Actor,
  input: { uid: string },
): Promise<{ uid: string; cards: number }> {
  return withTx(db, async (tx) => {
    const club = await lockClub(tx, actor.clubId);
    const state = club.data;
    const idx = state.cards.findIndex(c => c.uid === input.uid);
    assert(idx >= 0, '球员卡不存在', 404, 'card_not_found');
    const [removed] = state.cards.splice(idx, 1);
    for (const slotId of Object.keys(state.squad)) {
      if (state.squad[slotId] === input.uid) state.squad[slotId] = null;
    }
    await saveClub(tx, club.id, state);
    await audit(tx, club.id, actor.agentId, 'gm.delete_card', {
      uid: input.uid, defId: removed.defId,
    });
    return { uid: input.uid, cards: state.cards.length };
  });
}

/** GM：一键把全部卡拉满（默认满强化、满级、满合同、治愈、各 99 成长点） */
export async function gmMaxAllCards(
  db: AppDb,
  actor: Actor,
  input: GmCardPatch = {},
): Promise<{ cards: number; patch: GmCardPatch }> {
  const patch: GmCardPatch = {
    enh: input.enh ?? MAX_ENH,
    level: input.level ?? MAX_LEVEL,
    exp: input.exp ?? 0,
    contract: input.contract ?? 40,
    growthPts: input.growthPts ?? 99,
    stamina: input.stamina ?? 100,
    injury: input.injury ?? 0,
  };
  return withTx(db, async (tx) => {
    const club = await lockClub(tx, actor.clubId);
    const state = club.data;
    for (const card of state.cards) applyCardPatch(card, patch);
    await saveClub(tx, club.id, state);
    await audit(tx, club.id, actor.agentId, 'gm.max_all_cards', {
      count: state.cards.length, patch,
    });
    return { cards: state.cards.length, patch };
  });
}

export interface GmSeasonInput {
  division?: number;
  points?: number;
  wins?: number;
  draws?: number;
  losses?: number;
  cupsWon?: number;
  cupRound?: number;
  cupActive?: boolean;
}

/** GM：改联赛/杯赛进度 */
export async function gmSetSeason(
  db: AppDb,
  actor: Actor,
  input: GmSeasonInput,
): Promise<SeasonState> {
  const seasonKeys = ['division', 'points', 'wins', 'draws', 'losses', 'cupsWon', 'cupRound', 'cupActive'];
  assert(
    seasonKeys.some(k => input[k as keyof GmSeasonInput] !== undefined),
    '至少提供一个要修改的赛季字段',
    400,
    'invalid_input',
  );
  if (input.division !== undefined) {
    assert(
      Number.isInteger(input.division) && input.division >= 1 && input.division <= DIVISIONS.length,
      `联赛级别需在 1-${DIVISIONS.length}`,
      400,
      'invalid_input',
    );
  }
  if (input.cupRound !== undefined) {
    assert(
      Number.isInteger(input.cupRound) && input.cupRound >= 0 && input.cupRound < CUP_ROUND_NAMES.length,
      `杯赛轮次需在 0-${CUP_ROUND_NAMES.length - 1}`,
      400,
      'invalid_input',
    );
  }

  return withTx(db, async (tx) => {
    const club = await lockClub(tx, actor.clubId);
    const state = club.data;
    const s = state.season;
    if (input.division !== undefined) {
      s.division = input.division;
      state.career.bestDivision = Math.max(state.career.bestDivision, s.division);
    }
    if (input.points !== undefined) {
      assert(Number.isFinite(input.points) && input.points >= 0 && input.points <= 999, '积分需在 0-999', 400, 'invalid_input');
      s.points = Math.round(input.points);
    }
    if (input.wins !== undefined) s.wins = Math.max(0, Math.round(input.wins));
    if (input.draws !== undefined) s.draws = Math.max(0, Math.round(input.draws));
    if (input.losses !== undefined) s.losses = Math.max(0, Math.round(input.losses));
    if (input.cupsWon !== undefined) {
      s.cupsWon = Math.max(0, Math.round(input.cupsWon));
      state.career.cupsWon = Math.max(state.career.cupsWon, s.cupsWon);
    }
    if (input.cupRound !== undefined) s.cupRound = input.cupRound;
    if (input.cupActive !== undefined) s.cupActive = input.cupActive;
    await saveClub(tx, club.id, state);
    await audit(tx, club.id, actor.agentId, 'gm.set_season', input as unknown as Record<string, unknown>);
    return s;
  });
}

export interface GmMarketMultInput {
  /** 省略表示全卡池一起改 */
  defId?: string;
  mult: number;
}

/** GM：强设某张卡或全部卡的现价系数（仍钳在 [0.5, 2.5]），同时清当日涨跌 */
export async function gmSetMarketMult(
  db: AppDb,
  actor: Actor,
  input: GmMarketMultInput,
): Promise<{ updated: number; mult: number; defId: string | null }> {
  assert(Number.isFinite(input.mult), 'mult 必须是数字', 400, 'invalid_input');
  const mult = Math.max(MULT_MIN, Math.min(MULT_MAX, input.mult));

  return withTx(db, async (tx) => {
    if (input.defId) {
      const def = CARD_BY_ID.get(input.defId);
      assert(def, '未知球员卡', 400, 'unknown_card');
      await ensureMarketState(tx, def);
      await tx.update(marketState)
        .set({ mult, dailyDelta: 0, lastTick: new Date() })
        .where(eq(marketState.cardId, def.id));
      await audit(tx, actor.clubId, actor.agentId, 'gm.market_mult', {
        defId: def.id, mult,
      });
      return { updated: 1, mult, defId: def.id };
    }

    await tx.update(marketState)
      .set({ mult, dailyDelta: 0, lastTick: new Date() });
    const countRows = await tx
      .select({ c: sql<number>`count(*)::int` })
      .from(marketState);
    await audit(tx, actor.clubId, actor.agentId, 'gm.market_mult', {
      defId: null, mult,
    });
    return { updated: Number(countRows[0]?.c ?? 0), mult, defId: null };
  });
}
