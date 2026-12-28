import { randomInt, randomUUID } from 'node:crypto';
import { STAFF_NAMES, STAFF_ROLES } from '../../src/game/data';
import {
  MAX_ENH, PACKS, defOf, enhanceChance, enhanceCost, mulberry32, newOwnedCard,
  renewCost, rollPack, staffHireCost,
} from '../../src/game/engine';
import type { GameState, StatKey, StaffMember } from '../../src/game/types';
import { STAT_LABELS, STAT_KEYS } from '../../src/game/types';
import type { Actor } from '../auth';
import type { AppDb } from '../db';
import { assert } from '../errors';
import { applyAchievements, type UnlockedAchievement } from './achievements';
import {
  audit, lockClub, recordTxn, saveClub, withTx,
} from './common';

function randomSeed(): number {
  return randomInt(0, 2 ** 31 - 1);
}

export interface OpenPackResult {
  pack: { id: string; name: string; price: number; epBonus: number };
  pulled: {
    uid: string; defId: string; name: string; season: string; pos: string;
    ovr: number; club: string; nation: string; traits: string[]; shine: string;
  }[];
  ep: number;
  achievements: UnlockedAchievement[];
}

export async function openPack(db: AppDb, actor: Actor, input: { packId: string }): Promise<OpenPackResult> {
  const pack = PACKS.find(p => p.id === input.packId);
  assert(pack, '卡包不存在', 404, 'pack_not_found');
  return withTx(db, async (tx) => {
    const club = await lockClub(tx, actor.clubId);
    const state = club.data;
    assert(
      state.ep >= pack.price,
      `EP 不足：需要 ${pack.price}，当前 ${state.ep}`,
      400,
      'insufficient_ep',
    );
    state.ep -= pack.price;
    state.ep += pack.epBonus;
    state.career.spent += pack.price;
    await recordTxn(tx, club.id, 'pack', -(pack.price - pack.epBonus), state.ep, { packId: pack.id, name: pack.name, epBonus: pack.epBonus });

    const rnd = mulberry32(randomSeed());
    const rolls = rollPack(pack, rnd);
    const shineRank = { purple: 3, gold: 2, green: 1, none: 0 } as const;
    const pulled = rolls
      .slice()
      .sort((a, b) => (shineRank[b.shine] ?? 0) - (shineRank[a.shine] ?? 0))
      .map(({ card: def, shine }) => {
        const card = newOwnedCard(def.id);
        state.cards.push(card);
        return {
          uid: card.uid,
          defId: def.id,
          name: def.name,
          season: def.season,
          pos: def.pos,
          ovr: def.ovr,
          club: def.club,
          nation: def.nation,
          traits: def.traits,
          shine,
        };
      });
    state.packsOpened += 1;

    const achievements = await applyAchievements(tx, club.id, state, actor.agentId);
    await saveClub(tx, club.id, state);
    await audit(tx, club.id, actor.agentId, 'pack.open', {
      packId: pack.id, price: pack.price, pulled: pulled.map(p => p.defId),
    });
    return {
      pack: { id: pack.id, name: pack.name, price: pack.price, epBonus: pack.epBonus },
      pulled,
      ep: state.ep,
      achievements,
    };
  });
}

export interface EnhanceResult {
  ok: boolean;
  before: number;
  after: number;
  chance: number;
  cost: number;
  ep: number;
  text: string;
  achievements: UnlockedAchievement[];
}

export async function enhanceCard(db: AppDb, actor: Actor, input: { uid: string }): Promise<EnhanceResult> {
  return withTx(db, async (tx) => {
    const club = await lockClub(tx, actor.clubId);
    const state = club.data;
    const card = state.cards.find(c => c.uid === input.uid);
    assert(card, '球员卡不存在', 404, 'card_not_found');
    const def = defOf(card);
    assert(card.enh < MAX_ENH, '已经强化到 +10 上限', 400, 'max_enh');
    const cost = enhanceCost(card);
    assert(
      state.ep >= cost,
      `EP 不足：需要 ${cost}，当前 ${state.ep}`,
      400,
      'insufficient_ep',
    );
    const chance = enhanceChance(card.enh);
    const before = card.enh;
    const rnd = mulberry32(randomSeed());
    const ok = rnd() < chance;
    state.ep -= cost;
    state.career.spent += cost;
    await recordTxn(tx, club.id, 'enhance', -cost, state.ep, {
      uid: card.uid, defId: card.defId, name: def.name, before, chance,
    });

    let text: string;
    if (ok) {
      card.enh += 1;
      text = `强化成功：${def.name} +${before} → +${card.enh}`;
    } else if (rnd() < 0.6 && card.enh > 0) {
      card.enh -= 1;
      text = `强化失败：${def.name} 掉级 +${before} → +${card.enh}`;
    } else {
      text = `强化失败：${def.name} 保持 +${card.enh}`;
    }
    state.enhanceLog.unshift({
      id: randomUUID(), text, ok, at: new Date().toISOString(),
    });
    state.enhanceLog = state.enhanceLog.slice(0, 30);

    const achievements = await applyAchievements(tx, club.id, state, actor.agentId);
    await saveClub(tx, club.id, state);
    await audit(tx, club.id, actor.agentId, 'card.enhance', {
      uid: card.uid, defId: card.defId, before, after: card.enh, ok, cost, chance,
    });
    return {
      ok, before, after: card.enh, chance, cost, ep: state.ep, text, achievements,
    };
  });
}

export async function allocateGrowth(
  db: AppDb, actor: Actor, input: { uid: string; stat: StatKey },
): Promise<{ uid: string; stat: StatKey; value: number; growthPts: number }> {
  assert(STAT_KEYS.includes(input.stat), '无效属性', 400, 'invalid_stat');
  return withTx(db, async (tx) => {
    const club = await lockClub(tx, actor.clubId);
    const state = club.data;
    const card = state.cards.find(c => c.uid === input.uid);
    assert(card, '球员卡不存在', 404, 'card_not_found');
    assert(card.growthPts > 0, '没有可用成长点', 400, 'no_growth_points');
    assert((card.growth[input.stat] ?? 0) < 15, `${STAT_LABELS[input.stat]} 已达到加点上限 15`, 400, 'growth_cap');
    card.growth[input.stat] = (card.growth[input.stat] ?? 0) + 1;
    card.growthPts -= 1;
    await saveClub(tx, club.id, state);
    await audit(tx, club.id, actor.agentId, 'card.growth', {
      uid: input.uid, stat: input.stat, value: card.growth[input.stat],
    });
    return {
      uid: input.uid, stat: input.stat, value: card.growth[input.stat], growthPts: card.growthPts,
    };
  });
}

export async function renewContract(
  db: AppDb, actor: Actor, input: { uid: string },
): Promise<{ cost: number; ep: number; contract: number }> {
  return withTx(db, async (tx) => {
    const club = await lockClub(tx, actor.clubId);
    const state: GameState = club.data;
    const card = state.cards.find(c => c.uid === input.uid);
    assert(card, '球员卡不存在', 404, 'card_not_found');
    assert(card.contract < 40, '合同已满 40 场，无需续约', 400, 'contract_full');
    const def = defOf(card);
    const cost = renewCost(card);
    assert(
      state.ep >= cost,
      `EP 不足：需要 ${cost}，当前 ${state.ep}`,
      400,
      'insufficient_ep',
    );
    state.ep -= cost;
    state.career.spent += cost;
    card.contract = 40;
    await recordTxn(tx, club.id, 'contract', -cost, state.ep, {
      uid: card.uid, defId: card.defId, name: def.name,
    });
    await saveClub(tx, club.id, state);
    await audit(tx, club.id, actor.agentId, 'card.renew', {
      uid: card.uid, defId: card.defId, cost,
    });
    return { cost, ep: state.ep, contract: 40 };
  });
}

export async function hireStaff(
  db: AppDb, actor: Actor, input: { role: 'att' | 'def' | 'med'; stars: number },
): Promise<{ staff: StaffMember; cost: number; ep: number }> {
  assert(input.role in STAFF_ROLES, '无效职员类型', 400, 'invalid_role');
  const stars = Math.round(input.stars);
  assert(Number.isFinite(stars) && stars >= 1 && stars <= 5, '星级需在 1-5 之间', 400, 'invalid_stars');
  return withTx(db, async (tx) => {
    const club = await lockClub(tx, actor.clubId);
    const state = club.data;
    assert(state.staff.filter(s => s.contract > 0).length < 4, '职员最多 4 人', 400, 'staff_full');
    assert(
      state.staff.filter(s => s.role === input.role && s.contract > 0).length < 2,
      '同一职位最多 2 人',
      400,
      'role_full',
    );
    const cost = staffHireCost(stars);
    assert(
      state.ep >= cost,
      `EP 不足：需要 ${cost}，当前 ${state.ep}`,
      400,
      'insufficient_ep',
    );
    const name = STAFF_NAMES[randomInt(0, STAFF_NAMES.length)];
    const member: StaffMember = {
      id: randomUUID(), name, role: input.role, stars, contract: 20, cost,
    };
    state.ep -= cost;
    state.career.spent += cost;
    state.staff.push(member);
    await recordTxn(tx, club.id, 'staff', -cost, state.ep, {
      staffId: member.id, name, role: input.role, stars,
    });
    await saveClub(tx, club.id, state);
    await audit(tx, club.id, actor.agentId, 'staff.hire', {
      staffId: member.id, role: input.role, stars, cost,
    });
    return { staff: member, cost, ep: state.ep };
  });
}

export async function fireStaff(
  db: AppDb, actor: Actor, input: { staffId: string },
): Promise<{ staffId: string }> {
  return withTx(db, async (tx) => {
    const club = await lockClub(tx, actor.clubId);
    const state = club.data;
    const idx = state.staff.findIndex(s => s.id === input.staffId);
    assert(idx >= 0, '职员不存在', 404, 'staff_not_found');
    const [removed] = state.staff.splice(idx, 1);
    await saveClub(tx, club.id, state);
    await audit(tx, club.id, actor.agentId, 'staff.fire', {
      staffId: removed.id, name: removed.name, role: removed.role,
    });
    return { staffId: removed.id };
  });
}
