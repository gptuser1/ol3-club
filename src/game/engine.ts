import { CARD_BY_ID, CARDS, COMBOS, statsFor } from './data';
import {
  DEFAULT_BOARDS, FORMATIONS, defaultParticipation, fitPenalty, posGroup,
} from './tactics';
import type {
  CardDef, FormationId, GameState, OwnedCard, Pos, Season, SlotParticipation, StatKey,
} from './types';
import { STAT_KEYS } from './types';

export const MAX_LEVEL = 10;
export const MAX_ENH = 10;
export const SQUAD_SIZE = 11;
export const START_EP = 150000;

export function uid(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function defOf(card: OwnedCard): CardDef {
  return CARD_BY_ID.get(card.defId)!;
}

export function ovrOf(card: OwnedCard): number {
  const def = defOf(card);
  return def.ovr + (card.level - 1) + card.enh;
}

export function statsOf(card: OwnedCard): Record<StatKey, number> {
  const def = defOf(card);
  const base = statsFor(def);
  const bonus = (card.level - 1) + card.enh;
  const out = {} as Record<StatKey, number>;
  STAT_KEYS.forEach((key, i) => {
    out[key] = Math.min(99, base[i] + bonus + (card.growth[key] ?? 0));
  });
  return out;
}

export function expNeeded(level: number): number {
  return 60 + level * 45;
}

export function marketValue(def: CardDef, enh: number): number {
  const base = 800 * Math.pow(1.15, def.ovr - 60);
  return Math.round((base * (1 + 0.5 * enh)) / 100) * 100;
}

export function sellValue(card: OwnedCard): number {
  return Math.round((marketValue(defOf(card), card.enh) * 0.82) / 100) * 100;
}

export function enhanceCost(card: OwnedCard): number {
  return Math.round((marketValue(defOf(card), card.enh) * (0.12 + 0.08 * card.enh)) / 100) * 100;
}

export function renewCost(card: OwnedCard): number {
  return Math.max(2000, Math.round((marketValue(defOf(card), card.enh) * 0.18) / 100) * 100);
}

export const ENHANCE_RATES = [0.95, 0.9, 0.82, 0.72, 0.6, 0.48, 0.36, 0.26, 0.17, 0.1];

export function enhanceChance(enh: number): number {
  return ENHANCE_RATES[Math.min(enh, ENHANCE_RATES.length - 1)];
}

export interface SquadEntry {
  slotId: string;
  slotPos: Pos;
  card: OwnedCard;
  def: CardDef;
  penalty: number;
  effOvr: number;
}

export interface StaffBonusSummary {
  att: number;
  def: number;
  med: number;
  total: number;
}

export interface SquadAnalysis {
  entries: SquadEntry[];
  filled: number;
  attack: number;
  midfield: number;
  defense: number;
  baseOvr: number;
  clubCount: { name: string; count: number }[];
  nationCount: { name: string; count: number }[];
  clubBonus: number;
  nationBonus: number;
  combos: typeof COMBOS;
  comboBonus: number;
  staffBonus: number;
  staff: StaffBonusSummary;
  chemistry: number;
  teamOvr: number;
  warnings: string[];
}

function groupRating(entries: SquadEntry[], fallback: number): number {
  if (!entries.length) return fallback;
  return Math.round(entries.reduce((s, e) => s + e.effOvr, 0) / entries.length);
}

export function cardEffOvr(card: OwnedCard, slotPos: Pos): { eff: number; penalty: number } {
  const def = defOf(card);
  const penalty = fitPenalty(def.pos, slotPos, def.alt);
  let eff = ovrOf(card) - penalty;
  if (card.injury > 0) eff -= 8;
  if (card.stamina < 40) eff -= 2;
  if (card.stamina < 20) eff -= 3;
  if (card.contract <= 0) eff -= 6;
  return { eff, penalty };
}

export function staffSummary(state: Pick<GameState, 'staff'>): StaffBonusSummary {
  const active = state.staff.filter(s => s.contract > 0);
  const role = (r: 'att' | 'def' | 'med') => Math.min(
    3,
    active.filter(s => s.role === r).reduce((n, s) => n + Math.floor(s.stars / 2), 0),
  );
  const att = role('att');
  const def = role('def');
  const med = role('med');
  return { att, def, med, total: Math.min(4, att + def + med) };
}

export function analyzeSquad(state: GameState): SquadAnalysis {
  const formation = FORMATIONS[state.formation];
  const entries: SquadEntry[] = [];
  const byUid = new Map(state.cards.map(c => [c.uid, c]));

  for (const slot of formation.slots) {
    const uidValue = state.squad[slot.id];
    if (!uidValue) continue;
    const card = byUid.get(uidValue);
    if (!card) continue;
    const def = defOf(card);
    const { eff, penalty } = cardEffOvr(card, slot.pos);
    entries.push({ slotId: slot.id, slotPos: slot.pos, card, def, penalty, effOvr: eff });
  }

  const filled = entries.length;
  const fallback = filled ? Math.round(entries.reduce((s, e) => s + e.effOvr, 0) / filled) : 60;
  const baseOvr = fallback;

  const count = (key: 'club' | 'nation') => {
    const map = new Map<string, number>();
    entries.forEach(e => map.set(e.def[key], (map.get(e.def[key]) ?? 0) + 1));
    return [...map.entries()]
      .map(([name, c]) => ({ name, count: c }))
      .sort((a, b) => b.count - a.count);
  };

  const clubs = count('club');
  const nations = count('nation');

  const tier = (n: number) => (n >= 11 ? 3 : n >= 9 ? 2 : n >= 6 ? 1 : 0);
  const clubBonus = tier(clubs[0]?.count ?? 0);
  const nationBonus = tier(nations[0]?.count ?? 0);

  const starterIds = new Set(entries.map(e => e.card.defId));
  const activeCombos = COMBOS.filter(c => c.require.every(id => starterIds.has(id)));
  const comboBonus = activeCombos.length;

  const staff = staffSummary(state);
  const chemistry = Math.max(clubBonus, nationBonus);

  const attack = groupRating(
    entries.filter(e => ['ST', 'CF', 'LW', 'RW', 'CAM'].includes(e.slotPos)),
    fallback,
  );
  const midfield = groupRating(
    entries.filter(e => ['CM', 'CDM', 'LM', 'RM'].includes(e.slotPos)),
    fallback,
  );
  const defense = groupRating(
    entries.filter(e => ['CB', 'LB', 'RB', 'GK'].includes(e.slotPos)),
    fallback,
  );

  const warnings: string[] = [];
  if (filled < 11) warnings.push(`首发还差 ${11 - filled} 人`);
  entries.forEach(e => {
    if (e.penalty >= 6) warnings.push(`${e.def.name} 打 ${e.slotPos}，能力 -${e.penalty}`);
    if (e.card.injury > 0) warnings.push(`${e.def.name} 伤停 ${e.card.injury} 场`);
    if (e.card.contract <= 0) warnings.push(`${e.def.name} 合同已到期，能力 -6`);
    if (e.card.stamina < 40) warnings.push(`${e.def.name} 体力不足`);
  });

  const teamOvr = filled
    ? Math.round(baseOvr + chemistry + comboBonus + staff.total)
    : 0;

  return {
    entries, filled, attack, midfield, defense, baseOvr,
    clubCount: clubs, nationCount: nations,
    clubBonus, nationBonus, combos: activeCombos, comboBonus,
    staffBonus: staff.total, staff, chemistry, teamOvr, warnings,
  };
}

export function newOwnedCard(defId: string, enh = 0): OwnedCard {
  return {
    uid: uid(),
    defId,
    level: 1,
    exp: 0,
    enh,
    growth: { pace: 0, shoot: 0, pass: 0, dribble: 0, defend: 0, physical: 0 },
    growthPts: 0,
    contract: 40,
    stamina: 100,
    injury: 0,
  };
}

export function starterCards(): OwnedCard[] {
  // 初始队套：2017 巴萨（当前赛季卡，全 0 强化），含一套可排阵的首发
  const ids = [
    '88192448', // 特尔施特根 GK
    '88152729', // 皮克 CB
    '88205600', // 乌姆蒂蒂 CB
    '88189332', // 阿尔巴 LB
    '88199564', // 罗贝托 RB
    '88189511', // 布斯克茨 CDM
    '88168651', // 拉基蒂奇 CAM
    '88000041', // 伊涅斯塔 CAM
    '88158023', // 梅西 LW
    '88231443', // 登贝莱 LW
    '88176580', // 苏亚雷斯 ST
  ];
  return ids.map(id => newOwnedCard(id));
}

export function seasonLabel(season: Season): string {
  return season;
}

export interface PackDef {
  id: string;
  name: string;
  price: number;
  min: number;
  max: number;
  count: number;
  desc: string;
  /** 限定赛季卡池；缺省为全卡池 */
  season?: Season;
  /** 包内附带 EP（开包即返，呼应 FO3 赛季礼包"卡 + EP"结构） */
  epBonus: number;
}

export const PACKS: PackDef[] = [
  {
    id: 'basic', name: '普通球探包', price: 40000, min: 62, max: 84, count: 3,
    desc: '3 张 62–84 OVR。普通商店基础包，便宜但质量偏低，适合起步补强',
    epBonus: 0,
  },
  {
    id: 'floor78', name: '78+ 能力下限包', price: 22000, min: 78, max: 89, count: 1,
    desc: '1 张 78 OVR 以上的卡。能力值下限保底，投入小、稳赚不亏',
    epBonus: 0,
  },
  {
    id: 'season1617', name: '2017 赛季球探包', price: 90000, min: 72, max: 82, count: 5,
    desc: '5 张 2017 赛季卡 + 附 10000 EP。限定期卡池（含巴萨、皇马当季主力）',
    season: '2017',
    epBonus: 10000,
  },
  {
    id: 'season16ec', name: '16EC 球探包', price: 120000, min: 73, max: 84, count: 5,
    desc: '5 张 2016 欧洲杯卡 + 附 20000 EP。C 罗、梅西、贝尔同池的明星赛季',
    season: '16EC',
    epBonus: 20000,
  },
  {
    id: 'elite', name: '精英球探包', price: 150000, min: 80, max: 89, count: 3,
    desc: '3 张 80–89 OVR，稳定出主力，代价是贵',
    epBonus: 0,
  },
  {
    id: 'legend', name: '传奇球探包', price: 600000, min: 86, max: 89, count: 1,
    desc: '1 张 86+ OVR，赌一张镇队之宝（世界/欧洲传奇卡池）',
    epBonus: 0,
  },
];

/** 包的可出卡池：限定赛季 + OVR 区间 */
export function packPool(pack: PackDef): CardDef[] {
  return CARDS.filter(c =>
    (pack.season ? c.season === pack.season : true)
    && c.ovr >= pack.min && c.ovr <= pack.max,
  );
}

/** 卡池预览：可出的 top N 卡（UI 展示用，呼应 FO3 包 hover 卡池预览） */
export function packPreview(pack: PackDef, top = 5): { name: string; ovr: number }[] {
  return packPool(pack)
    .slice()
    .sort((a, b) => b.ovr - a.ovr)
    .slice(0, top)
    .map(c => ({ name: c.name, ovr: c.ovr }));
}

/** 闪卡特效等级：还原 FO3 官方机制——按开出卡的市场身价分级（绿/金/紫光） */
export type Shine = 'none' | 'green' | 'gold' | 'purple';

/** 身价阈值（EP）：绿光 ≥2500 / 金光 ≥10000 / 紫光 ≥30000（对应 OVR ≈68/79/85 的 0 强化卡） */
export const SHINE_THRESHOLDS = { green: 2500, gold: 10000, purple: 30000 };

export function shineFor(def: CardDef): Shine {
  const mv = marketValue(def, 0);
  if (mv >= SHINE_THRESHOLDS.purple) return 'purple';
  if (mv >= SHINE_THRESHOLDS.gold) return 'gold';
  if (mv >= SHINE_THRESHOLDS.green) return 'green';
  return 'none';
}

export interface RollResult {
  card: CardDef;
  shine: Shine;
}

/** 包内各闪卡等级概率（%），UI 概率公示用（FO3 官方 reward group 公示精神） */
export function packShineStats(pack: PackDef): { green: number; gold: number; purple: number } {
  const pool = packPool(pack);
  if (!pool.length) return { green: 0, gold: 0, purple: 0 };
  const n = pool.length;
  const cnt = (s: Shine) => pool.filter(c => shineFor(c) === s).length;
  const r = (c: number) => Math.round((c / n) * 1000) / 10;
  return { green: r(cnt('green')), gold: r(cnt('gold')), purple: r(cnt('purple')) };
}

export function rollPack(pack: PackDef, rnd: () => number): RollResult[] {
  const source = packPool(pack);
  const weights = source.map(c => Math.pow(c.ovr - pack.min + 3, 1.4));
  const total = weights.reduce((s, w) => s + w, 0);
  const out: RollResult[] = [];
  for (let i = 0; i < pack.count; i++) {
    let roll = rnd() * total;
    let pick = source[source.length - 1];
    for (let j = 0; j < source.length; j++) {
      roll -= weights[j];
      if (roll <= 0) { pick = source[j]; break; }
    }
    out.push({ card: pick, shine: shineFor(pick) });
  }
  return out;
}

export interface DivisionDef {
  id: number;
  name: string;
  target: number;
  oppBase: number;
  rewardPromo: number;
}

export const DIVISIONS: DivisionDef[] = [
  { id: 1, name: '业余联赛', target: 12, oppBase: 76, rewardPromo: 30000 },
  { id: 2, name: '职业联赛', target: 15, oppBase: 79, rewardPromo: 60000 },
  { id: 3, name: '世界联赛', target: 18, oppBase: 82, rewardPromo: 100000 },
  { id: 4, name: '传奇联赛', target: 21, oppBase: 85, rewardPromo: 160000 },
  { id: 5, name: '冠军联赛', target: 24, oppBase: 88, rewardPromo: 240000 },
];

export function divisionDef(division: number): DivisionDef {
  return DIVISIONS.find(d => d.id === division) ?? DIVISIONS[DIVISIONS.length - 1];
}

export const CUP_ROUND_NAMES = ['16 强', '8 强', '4 强', '决赛'];
export const CUP_REWARD_MULT = [1.2, 1.4, 1.6, 2.2];

export function cupRoundName(round: number): string {
  return CUP_ROUND_NAMES[Math.min(Math.max(round, 0), CUP_ROUND_NAMES.length - 1)];
}

export function staffHireCost(stars: number): number {
  return Math.round((8000 * Math.pow(stars, 1.6)) / 100) * 100;
}

export interface BestSquadResult {
  squad: Record<string, string | null>;
}

/**
 * 为一套阵型选出当前阵容里最合适的首发 11 人。
 * preferUids 用于阵型切换时尽量保留原有首发。
 */
export function bestSquadFor(
  cards: OwnedCard[],
  formation: FormationId,
  preferUids?: Set<string>,
): BestSquadResult {
  const slots = FORMATIONS[formation].slots;
  const pairs: { slotId: string; uid: string; score: number }[] = [];
  for (const slot of slots) {
    for (const card of cards) {
      if (card.injury > 0) continue;
      const { eff } = cardEffOvr(card, slot.pos);
      const keep = preferUids?.has(card.uid) ? 4 : 0;
      pairs.push({ slotId: slot.id, uid: card.uid, score: eff + keep });
    }
  }
  pairs.sort((a, b) => b.score - a.score);
  const squad: Record<string, string | null> = {};
  slots.forEach(s => { squad[s.id] = null; });
  const usedSlots = new Set<string>();
  const usedCards = new Set<string>();
  for (const pair of pairs) {
    if (usedSlots.has(pair.slotId) || usedCards.has(pair.uid)) continue;
    squad[pair.slotId] = pair.uid;
    usedSlots.add(pair.slotId);
    usedCards.add(pair.uid);
  }
  return { squad };
}

export function autoFillSquad(state: GameState): void {
  const current = new Set(
    Object.values(state.squad).filter((v): v is string => Boolean(v)),
  );
  // 先剔除不存在的卡
  const valid = new Set(state.cards.map(c => c.uid));
  const prefer = new Set([...current].filter(id => valid.has(id)));
  const { squad } = bestSquadFor(state.cards, state.formation, prefer);
  state.squad = squad;
  state.tactics.participation = {
    ...defaultParticipation(state.formation),
    ...state.tactics.participation,
  };
}

export function newGameState(name = '我的俱乐部'): GameState {
  const cards = starterCards();
  const formation: FormationId = '433';
  const { squad } = bestSquadFor(cards, formation);
  return {
    version: 2,
    name,
    ep: START_EP,
    cards,
    squad,
    formation,
    boards: DEFAULT_BOARDS.map(b => ({ ...b })),
    tactics: {
      boardId: 'balanced',
      participation: defaultParticipation(formation),
      leadingBoardId: null,
      trailingBoardId: 'allout',
    },
    season: {
      division: 1, points: 0, played: 0, wins: 0, draws: 0, losses: 0,
      cupRound: 0, cupActive: false, cupsWon: 0,
    },
    staff: [],
    achievements: {},
    packsOpened: 0,
    career: {
      matches: 0, wins: 0, draws: 0, losses: 0,
      cupsWon: 0, spent: 0, earned: 0, bestDivision: 1,
    },
    enhanceLog: [],
    lastMatch: null,
  };
}

/** 计算一张卡在给定阵型下的最佳位置（用于 UI 展示） */
export function bestPosFor(card: OwnedCard, formation: FormationId): { slotId: string; pos: Pos; eff: number } | null {
  const slots = FORMATIONS[formation].slots;
  let best: { slotId: string; pos: Pos; eff: number } | null = null;
  for (const slot of slots) {
    const { eff } = cardEffOvr(card, slot.pos);
    if (!best || eff > best.eff) best = { slotId: slot.id, pos: slot.pos, eff };
  }
  return best;
}

export function defaultParticipationFor(formation: FormationId): Record<string, SlotParticipation> {
  return defaultParticipation(formation);
}

export function isAttackerPos(pos: Pos): boolean {
  return posGroup(pos) === 'att';
}
