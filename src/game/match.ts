import { CARDS } from './data';
import {
  CUP_REWARD_MULT, DIVISIONS, analyzeSquad, bestSquadFor, divisionDef,
  mulberry32, ovrOf, statsOf, staffSummary,
} from './engine';
import { DEFAULT_BOARDS, FORMATIONS, boardById, defaultParticipation, fitPenalty } from './tactics';
import type {
  CardDef, FormationId, GameState, MatchEvent, MatchGoal, MatchResult, OwnedCard, Pos,
  SlotParticipation, TacticBoard, TeamMatchStats, TraitId,
} from './types';

export interface MatchTeamInput {
  name: string;
  formation: FormationId;
  analysis: ReturnType<typeof analyzeSquad>;
  board: TacticBoard;
  participation: Record<string, SlotParticipation>;
  leadingBoard: TacticBoard | null;
  trailingBoard: TacticBoard | null;
  staff: ReturnType<typeof staffSummary>;
}

interface PlayerState {
  uid: string;
  name: string;
  slotId: string;
  slotPos: Pos;
  card: OwnedCard;
  def: CardDef;
  participation: SlotParticipation;
  form: number;
  rawOvr: number;
  stamina: number;
  sentOffMinute: number | null;
  goals: number;
  assists: number;
  traits: Set<TraitId>;
  shoot: number;
  pace: number;
  pass: number;
  physical: number;
  height: number;
}

interface TeamRuntime {
  side: 'home' | 'away';
  input: MatchTeamInput;
  players: PlayerState[];
  board: TacticBoard;
  reacted: boolean;
  fouls: number;
  yellow: number;
  red: number;
}

interface TeamMetrics {
  attLine: number;
  midRate: number;
  defLine: number;
  gkRate: number;
  attScore: number;
  defScore: number;
  defCount: number;
  midCount: number;
  attCount: number;
  attHeight: number;
  defHeight: number;
  leaderCount: number;
  playmakerCount: number;
  tacklerCount: number;
  longshotCount: number;
  setpieceCount: number;
  fastCount: number;
  headerCount: number;
}

export interface MatchOptions {
  mode: 'league' | 'cup';
  division: number;
  cupRound?: number;
  seed: number;
}

export interface OpponentSpec {
  name: string;
  targetOvr: number;
  formation: FormationId;
  boardId: string;
  styleLabel: string;
}

const DEF_POS: Pos[] = ['CB', 'LB', 'RB'];
const MID_POS: Pos[] = ['CDM', 'CM', 'CAM', 'LM', 'RM'];
const ATT_POS: Pos[] = ['ST', 'CF', 'LW', 'RW'];
const SEGMENTS: [number, number][] = [[0, 45], [45, 60], [60, 75], [75, 90]];
/** 平均每次机会的转化率，用来把 xG 换算成机会次数 */
const CONVERSION_BASE = 0.14;

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function poisson(lambda: number, rnd: () => number): number {
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k += 1;
    p *= rnd();
  } while (p > L && k < 18);
  return Math.max(0, Math.min(12, k - 1));
}

function pickWeighted<T>(items: T[], weights: number[], rnd: () => number): T {
  const total = weights.reduce((s, w) => s + Math.max(0.0001, w), 0);
  let roll = rnd() * total;
  for (let i = 0; i < items.length; i++) {
    roll -= Math.max(0.0001, weights[i]);
    if (roll <= 0) return items[i];
  }
  return items[items.length - 1];
}

function staminaPenalty(cur: number): number {
  if (cur < 20) return 5;
  if (cur < 40) return 2;
  if (cur < 60) return 1;
  return 0;
}

function rollForm(rnd: () => number, shift: number): number {
  const up = Math.max(0, shift);
  const down = Math.max(0, -shift);
  const w = [
    Math.max(1, 6 * (1 - down * 0.7)),
    Math.max(2, 16 * (1 - down * 0.4)),
    42,
    24 * (1 + up * 0.9),
    10 * (1 + up * 0.8),
  ];
  const total = w.reduce((s, x) => s + x, 0);
  let roll = rnd() * total;
  for (let i = 0; i < 5; i++) {
    roll -= w[i];
    if (roll <= 0) return i - 2;
  }
  return 0;
}

function buildPlayerStates(team: MatchTeamInput, rnd: () => number, edge: number): PlayerState[] {
  const out: PlayerState[] = [];
  for (const entry of team.analysis.entries) {
    const card = entry.card;
    const def = entry.def;
    const stats = statsOf(card);
    const lowLevelBias = card.level <= 2 && def.ovr < 82 ? 0.12 : 0;
    const shift = clamp(-edge * 0.6 + lowLevelBias, -0.55, 0.75);
    const form = rollForm(rnd, shift);
    const rawOvr = ovrOf(card) + form - entry.penalty
      - (card.injury > 0 ? 8 : 0) - (card.contract <= 0 ? 6 : 0);
    out.push({
      uid: card.uid,
      name: def.name,
      slotId: entry.slotId,
      slotPos: entry.slotPos,
      card,
      def,
      participation: team.participation[entry.slotId] ?? { att: 2, def: 2 },
      form,
      rawOvr,
      stamina: card.stamina,
      sentOffMinute: null,
      goals: 0,
      assists: 0,
      traits: new Set(def.traits),
      shoot: stats.shoot,
      pace: stats.pace,
      pass: stats.pass,
      physical: stats.physical,
      height: def.height,
    });
  }
  return out;
}

function curOvr(p: PlayerState): number {
  return p.rawOvr - staminaPenalty(p.stamina);
}

function activePlayers(team: TeamRuntime, minute: number): PlayerState[] {
  return team.players.filter(p => p.sentOffMinute === null || p.sentOffMinute > minute);
}

function avg(list: PlayerState[]): number {
  if (!list.length) return 0;
  return list.reduce((s, p) => s + curOvr(p), 0) / list.length;
}

function buildMetrics(team: TeamRuntime, minute: number): TeamMetrics {
  const act = activePlayers(team, minute);
  const all = avg(act);
  const gks = act.filter(p => p.slotPos === 'GK');
  const defs = act.filter(p => DEF_POS.includes(p.slotPos));
  const mids = act.filter(p => MID_POS.includes(p.slotPos));
  const atts = act.filter(p => ATT_POS.includes(p.slotPos));
  const defLine = defs.length ? avg(defs) : all - 3;
  const gkRate = gks.length ? avg(gks) : 62;
  const midRate = mids.length ? avg(mids) : all - 1;
  const attLine = atts.length ? avg(atts) : all - 3;

  const leaderCount = act.filter(p => p.traits.has('leader')).length;
  const playmakerCount = act.filter(p => p.traits.has('playmaker')).length;
  const tacklerCount = act.filter(p => p.traits.has('tackler')).length;

  const allowed = team.input.analysis.staff;
  const chemistry = team.input.analysis.chemistry;
  const combo = team.input.analysis.comboBonus;

  const attScore = 0.62 * attLine + 0.38 * midRate
    + playmakerCount * 1.0 + chemistry * 0.5 + combo * 0.7 + allowed.att;
  const defScore = 0.72 * defLine + 0.28 * gkRate
    + leaderCount * 1.2 + chemistry * 0.5 + combo * 0.4 + allowed.def;

  const attHeight = atts.length
    ? atts.reduce((s, p) => s + p.height, 0) / atts.length
    : 178;
  const defHeight = defs.length
    ? defs.reduce((s, p) => s + p.height, 0) / defs.length
    : 182;

  return {
    attLine, midRate, defLine, gkRate, attScore, defScore,
    defCount: defs.length, midCount: mids.length, attCount: atts.length,
    attHeight, defHeight,
    leaderCount, playmakerCount, tacklerCount,
    longshotCount: act.filter(p => p.traits.has('longshot')).length,
    setpieceCount: act.filter(p => p.traits.has('setpiece')).length,
    fastCount: atts.filter(p => p.traits.has('dribble') || p.pace >= 85).length,
    headerCount: act.filter(p => p.traits.has('header') && !['GK', 'CB', 'LB', 'RB'].includes(p.slotPos)).length,
  };
}

interface Modifiers {
  attackBoost: number;
  expose: number;
}

function modifiers(own: TeamRuntime, opp: TeamRuntime, om: TeamMetrics, opm: TeamMetrics): Modifiers {
  const b = own.board;
  const ob = opp.board;
  let attackBoost = 0;
  let expose = 0;

  const mNorm = (b.mentality - 50) / 50;
  attackBoost += mNorm * 0.3;
  expose += mNorm * 0.26;

  const p = (b.pressure - 50) / 50;
  attackBoost += p * 0.1;
  if (p > 0.5) expose += (p - 0.5) * 0.18;

  const sp = (b.buildUpSpeed - 50) / 50;
  attackBoost += sp * 0.08 * (ob.mentality >= 55 ? 1.3 : 0.7);
  attackBoost += ((b.buildUpPass - 50) / 50) * 0.05;
  attackBoost += ((b.attackPass - 50) / 50) * 0.07;

  const aerialEdge = clamp((om.attHeight - opm.defHeight) / 10, -1, 1);
  attackBoost += (b.crossing / 100) * (0.03 + 0.09 * aerialEdge);

  // 阵型人数与克制
  if (om.attCount >= 5) { attackBoost += 0.12; expose += 0.10; }
  if (om.attCount <= 2) { attackBoost -= 0.05; expose -= 0.02; }
  if (om.attCount === 1) { attackBoost -= 0.10; }
  if (om.attCount <= 2 && b.mentality <= 20) { attackBoost -= 0.10; expose += 0.05; }
  if (om.attCount >= 4 && opm.defCount <= 4) attackBoost += 0.07;
  // 对手大举压上时，擅长快速推进的一方获得反击空间
  if (ob.mentality >= 62) {
    const fast = b.buildUpSpeed >= 62 ? 1 : 0.4;
    attackBoost += Math.max(0, ob.mentality - 60) * 0.005 * fast;
    if (ob.mentality >= 75 && b.buildUpSpeed >= 70) attackBoost += 0.1;
  }
  if (opm.defCount >= 5) {
    attackBoost -= 0.12;
    if (om.attCount >= 4) attackBoost -= 0.04;
  }
  if (om.defCount >= 5) {
    expose -= 0.16 + 0.04 * (om.defCount - 5);
    attackBoost -= 0.10;
  }
  if (om.defCount === 3 && opm.attCount >= 2) expose += 0.05;
  if (om.defCount === 2) expose += 0.16;
  if (om.midCount >= 5) { attackBoost += 0.05; expose -= 0.03; }
  if (om.midCount <= 2) { attackBoost -= 0.05; expose += 0.03; }
  if (opm.attCount >= 5 && om.defCount <= 4) expose += 0.12;

  // 防守间隔 vs 对手进攻方式
  const gapN = (b.defGap - 50) / 50;
  const oppCentral = ob.attackPass >= 62;
  const oppCross = ob.crossing >= 62;
  if (gapN < -0.1) {
    if (oppCentral) expose -= 0.07;
    if (oppCross) expose += 0.08;
  } else if (gapN > 0.1) {
    if (oppCentral) expose += 0.06;
    if (oppCross) expose -= 0.05;
  }

  // 造越位
  if (b.backLine === 'offside') {
    if (opm.fastCount >= 2) expose += 0.11;
    else expose -= 0.06;
  }

  const ag = (b.aggression - 50) / 50;
  attackBoost += ag * 0.03;
  expose += om.tacklerCount * 0.015;

  return { attackBoost, expose };
}

interface SegmentRates {
  homeXg: number;
  awayXg: number;
  hm: TeamMetrics;
  am: TeamMetrics;
}

function computeSegmentRates(home: TeamRuntime, away: TeamRuntime, segStart: number, segLen: number): SegmentRates {
  const hm = buildMetrics(home, segStart);
  const am = buildMetrics(away, segStart);
  const modH = modifiers(home, away, hm, am);
  const modA = modifiers(away, home, am, hm);
  const baseH = 1.38 + (hm.attScore - am.defScore) / 36;
  const baseA = 1.38 + (am.attScore - hm.defScore) / 36;
  const xgH = clamp(baseH + modH.attackBoost + modA.expose, 0.22, 3.8);
  const xgA = clamp(baseA + modA.attackBoost + modH.expose, 0.22, 3.8);
  return { homeXg: xgH * (segLen / 90), awayXg: xgA * (segLen / 90), hm, am };
}

type ChanceType = 'central' | 'wide' | 'longshot' | 'counter' | 'setpiece' | 'penalty';

function chanceWeights(team: TeamRuntime, opp: TeamRuntime, om: TeamMetrics, opm: TeamMetrics): { type: ChanceType; weight: number }[] {
  const b = team.board;
  const ob = opp.board;
  const central = 34
    + (b.attackPass >= 65 ? 8 : 0)
    + (b.shooting <= 35 ? 8 : 0)
    + (b.attackPos === 'free' ? 3 : 0)
    + om.playmakerCount * 2
    - opm.leaderCount * 3
    - (opm.defCount >= 5 ? 8 : 0)
    + (opm.defCount <= 2 ? 8 : 0);

  const wide = 20
    + (b.crossing - 50) * 0.14
    + (om.attHeight >= 184 ? 4 : 0)
    + (om.attCount >= 4 ? 3 : 0)
    + (opm.defCount >= 5 ? -4 : 2)
    + (opm.defCount <= 2 ? 5 : 0)
    + (opp.board.defGap <= 35 ? 5 : 0)
    + om.headerCount * 2
    + (b.crossing >= 65 ? 3 : 0);

  const longshot = 9
    + om.longshotCount * 3
    + (b.shooting - 50) * 0.06
    + (opm.defCount >= 5 ? 8 : 0)
    + (b.attackPass <= 35 ? 3 : 0)
    + (opp.board.defGap <= 35 ? 3 : 0);

  const counter = 4
    + Math.max(0, b.buildUpSpeed - 50) * 0.16
    + Math.max(0, ob.mentality - 50) * 0.10
    + (om.attCount >= 5 ? 3 : 0)
    + om.fastCount * 2
    + Math.max(0, opm.defCount - 4) * 1.5
    + (ob.attackPass >= 65 ? 3 : 0)
    + om.playmakerCount * 1;

  const setpiece = 8
    + om.setpieceCount * 3
    + om.playmakerCount * 1.5
    + Math.max(0, ob.aggression - 50) * 0.06
    + opm.tacklerCount * 2.5
    + (b.crossing >= 65 ? 1 : 0);

  const penalty = 4.5
    + opm.tacklerCount * 2
    + Math.max(0, ob.aggression - 65) * 0.10
    + (opm.defCount <= 3 ? 1 : 0);

  return [
    { type: 'central', weight: Math.max(2, central) },
    { type: 'wide', weight: Math.max(2, wide) },
    { type: 'longshot', weight: Math.max(1, longshot) },
    { type: 'counter', weight: Math.max(1.5, counter) },
    { type: 'setpiece', weight: Math.max(1.5, setpiece) },
    { type: 'penalty', weight: Math.max(0.8, penalty) },
  ];
}

interface ChanceResult {
  pGoal: number;
  onTargetProb: number;
  shooter: PlayerState;
  kind: MatchGoal['kind'];
}

function chooseShooter(
  team: TeamRuntime, minute: number, type: ChanceType, rnd: () => number, opm: TeamMetrics,
): PlayerState {
  const act = activePlayers(team, minute);
  const atts = act.filter(p => ATT_POS.includes(p.slotPos));
  const mids = act.filter(p => MID_POS.includes(p.slotPos));
  const others = act.filter(p => p.slotPos !== 'GK');
  let pool: PlayerState[] = [];
  const weights: number[] = [];

  const push = (p: PlayerState, w: number) => {
    pool.push(p);
    weights.push(Math.max(0.5, w));
  };

  if (type === 'central' || type === 'wide' || type === 'counter') {
    (atts.length ? atts : others).forEach(p => push(p, type === 'counter' ? 6 : 3));
    (mids.length ? mids : others).forEach(p => push(p, 1));
  } else if (type === 'longshot' || type === 'setpiece' || type === 'penalty') {
    (atts.length ? atts : others).forEach(p => push(p, 1));
    (mids.length ? mids : others).forEach(p => push(p, 1));
    if (!mids.length && !atts.length) others.forEach(p => push(p, 1));
  } else {
    (atts.length ? atts : others).forEach(p => push(p, 1));
  }
  if (!pool.length) {
    const fallback = act[0];
    return fallback;
  }

  const score = (p: PlayerState): number => {
    const shoot = p.shoot + p.form * 2;
    switch (type) {
      case 'central':
        return shoot + (p.traits.has('finishing') ? 22 : 0) + (p.traits.has('box') ? 16 : 0)
          + (p.traits.has('offside') ? 8 : 0) + (['ST', 'CF'].includes(p.slotPos) ? 12 : 0);
      case 'wide':
        return 40 + (p.height >= 184 ? 18 : 0) + (p.traits.has('header') ? 45 : 0)
          + (p.height - opm.defHeight) * 2 + (p.slotPos === 'ST' || p.slotPos === 'CF' ? 10 : 0);
      case 'longshot':
        return shoot + (p.traits.has('longshot') ? 35 : 0) + (p.traits.has('outside') ? 18 : 0);
      case 'counter':
        return (p.pace + p.form * 2) + (p.traits.has('dribble') ? 30 : 0)
          + (p.traits.has('offside') ? 18 : 0) + (p.traits.has('finishing') ? 10 : 0);
      case 'setpiece':
        return shoot + (p.traits.has('setpiece') ? 35 : 0) + p.pass * 0.2;
      case 'penalty':
        return shoot + (p.traits.has('penalty_master') ? 35 : 0) + (p.traits.has('flair') ? 6 : 0);
    }
  };

  const chosen = pickWeighted(pool, pool.map((p, i) => weights[i] * score(p) * 0.05 + weights[i]), rnd);
  return chosen;
}

function computeChance(
  team: TeamRuntime, opp: TeamRuntime, type: ChanceType, minute: number,
  om: TeamMetrics, opm: TeamMetrics, rnd: () => number,
): ChanceResult {
  const shooter = chooseShooter(team, minute, type, rnd, opm);
  const b = team.board;
  const shoot = shooter.shoot + shooter.form * 2;
  const pace = shooter.pace + shooter.form * 2;
  const attLine = om.attLine + shooter.form;
  let p = 0.1;
  let onTarget = 0.35;
  let kind: MatchGoal['kind'] = 'goal';

  if (type === 'central') {
    p = 0.105
      + (shoot - 82) * 0.0024
      + (attLine - 80) * 0.0015
      - (opm.defLine - 80) * 0.003
      - (opm.gkRate - 80) * 0.002
      + (shooter.traits.has('finishing') ? 0.045 : 0)
      + (shooter.traits.has('box') ? 0.03 : 0)
      + (shooter.traits.has('offside') ? 0.015 : 0)
      - opm.leaderCount * 0.01;
    onTarget = 0.36;
    kind = 'goal';
  } else if (type === 'wide') {
    p = 0.07
      + (shooter.traits.has('header') ? 0.045 : 0)
      + (shooter.height - opm.defHeight) * 0.003
      + ((b.crossing - 50) / 100) * 0.02
      + (shoot - 78) * 0.0012
      - (opm.defLine - 80) * 0.0025
      - (opm.gkRate - 80) * 0.0018
      + (opp.board.defGap <= 35 ? 0.018 : 0)
      - (opp.board.defGap >= 65 ? 0.01 : 0)
      - opm.leaderCount * 0.008;
    onTarget = 0.32;
    kind = 'header';
  } else if (type === 'longshot') {
    p = 0.03
      + (shoot - 80) * 0.0018
      + (shooter.traits.has('longshot') ? 0.035 : 0)
      + (shooter.traits.has('outside') ? 0.022 : 0)
      + (b.shooting >= 65 ? 0.006 : 0)
      - (opm.gkRate - 80) * 0.002
      - (opm.defLine - 80) * 0.001
      + (opm.defCount >= 5 ? 0.018 : 0);
    onTarget = 0.3;
    kind = 'longshot';
  } else if (type === 'counter') {
    p = 0.1
      + (pace - 82) * 0.0018
      + (shooter.traits.has('dribble') ? 0.035 : 0)
      + (shooter.traits.has('offside') ? 0.025 : 0)
      + ((b.buildUpSpeed - 50) / 100) * 0.025
      + (opm.attCount >= 5 ? 0.02 : 0)
      - (opm.gkRate - 80) * 0.002
      - opm.leaderCount * 0.01
      + (opp.board.backLine === 'offside'
        ? (shooter.traits.has('dribble') || pace >= 85 ? 0.035 : -0.02)
        : 0);
    onTarget = 0.4;
    kind = 'counter';
  } else if (type === 'setpiece') {
    p = 0.055
      + (shooter.traits.has('setpiece') ? 0.05 : 0)
      + (shoot - 80) * 0.002
      - (opm.gkRate - 80) * 0.0018
      - (opm.defHeight - 183) * 0.0015
      + (b.crossing >= 65 ? 0.008 : 0);
    onTarget = 0.42;
    kind = 'freekick';
  } else {
    p = 0.76
      + (shooter.traits.has('penalty_master') ? 0.08 : 0)
      - (oppGkHas(opp, 'penalty_save') ? 0.07 : 0)
      - (opm.gkRate - 80) * 0.0015;
    onTarget = 0.85;
    kind = 'penalty';
  }

  p = clamp(p, 0.02, 0.92);
  return { pGoal: p, onTargetProb: onTarget, shooter, kind };
}

function oppGkHas(team: TeamRuntime, trait: TraitId): boolean {
  const gk = team.players.find(p => p.slotPos === 'GK');
  return Boolean(gk?.traits.has(trait));
}

function drainSegment(team: TeamRuntime, segLen: number): void {
  for (const p of team.players) {
    if (p.sentOffMinute !== null) continue;
    const base = 16
      + p.participation.att * 2
      + p.participation.def * 2.2
      + team.board.pressure * 0.06
      + Math.max(0, team.board.mentality - 50) * 0.05;
    let mult = 1.05;
    if (p.slotPos === 'GK') mult = 0.35;
    else if (DEF_POS.includes(p.slotPos)) mult = 0.85;
    else if (p.slotPos === 'CDM') mult = 1;
    p.stamina = Math.max(0, p.stamina - base * mult * (segLen / 90));
  }
}

function rollDiscipline(team: TeamRuntime, rnd: () => number, events: MatchEvent[]): void {
  const b = team.board;
  const tacklers = team.players.filter(p => p.traits.has('tackler')).length;
  const fouls = Math.round(5 + b.aggression * 0.05 + b.pressure * 0.015 + tacklers * 1.6 + rnd() * 3);
  team.fouls = fouls;
  const yellowExp = fouls * (0.045 + b.aggression * 0.0006 + tacklers * 0.02);
  const yellows = Math.min(fouls, Math.max(0, Math.round(yellowExp + (rnd() - 0.5))));
  team.yellow = yellows;
  const redP = Math.min(0.08, 0.008 + b.aggression * 0.0005 + tacklers * 0.025 + (b.aggression >= 75 ? 0.02 : 0));
  team.red = rnd() < redP ? 1 : 0;

  const fieldPlayers = team.players.filter(p => p.slotPos !== 'GK');
  for (let i = 0; i < yellows; i++) {
    const p = pickWeighted(fieldPlayers, fieldPlayers.map(x => (DEF_POS.includes(x.slotPos) ? 2 : 1)), rnd);
    events.push({
      minute: 5 + Math.floor(rnd() * 85),
      side: team.side,
      type: 'yellow',
      text: `${p.name} 吃到黄牌`,
    });
  }
  if (team.red > 0 && fieldPlayers.length) {
    const p = pickWeighted(fieldPlayers, fieldPlayers.map(x => (DEF_POS.includes(x.slotPos) ? 3 : 1)), rnd);
    const minute = 25 + Math.floor(rnd() * 65);
    p.sentOffMinute = minute;
    events.push({
      minute,
      side: team.side,
      type: 'red',
      text: `${p.name} 被红牌罚下`,
    });
  }
}

function rollInjuries(
  team: TeamRuntime, opp: TeamRuntime, rnd: () => number, events: MatchEvent[],
  record: { uid: string; name: string; games: number }[],
): void {
  const med = team.input.staff.med;
  const chance = Math.max(0.01, 0.06 + opp.board.aggression * 0.0006 - med * 0.02);
  if (rnd() >= chance) return;
  const fieldPlayers = team.players.filter(p => p.slotPos !== 'GK');
  if (!fieldPlayers.length) return;
  const p = pickWeighted(fieldPlayers, fieldPlayers.map(x => (x.stamina < 45 ? 2 : 1)), rnd);
  const games = 1 + Math.floor(rnd() * 3);
  if (record.some(r => r.uid === p.uid)) return;
  record.push({ uid: p.uid, name: p.name, games });
  events.push({
    minute: 10 + Math.floor(rnd() * 80),
    side: team.side,
    type: 'injury',
    text: `${p.name} 受伤，预计缺阵 ${games} 场`,
  });
}

function emptyStats(): TeamMatchStats {
  return { possession: 50, shots: 0, onTarget: 0, xG: 0, corners: 0, fouls: 0, yellow: 0, red: 0 };
}

function statAdd(stats: TeamMatchStats, type: ChanceType, pGoal: number, result: 'goal' | 'save' | 'miss'): void {
  stats.shots += 1;
  stats.xG = Math.round((stats.xG + pGoal) * 100) / 100;
  if (result !== 'miss') stats.onTarget += 1;
  if (result === 'miss' && (type === 'wide' || type === 'setpiece')) {
    stats.corners += 0.35;
  }
}

function simulateShootout(
  home: TeamRuntime, away: TeamRuntime, rnd: () => number,
): { home: number; away: number } {
  const takers = (team: TeamRuntime): PlayerState[] => {
    const list = team.players.filter(p => p.slotPos !== 'GK');
    return [...list].sort((a, b) =>
      (b.shoot + (b.traits.has('penalty_master') ? 15 : 0) + b.form * 2)
      - (a.shoot + (a.traits.has('penalty_master') ? 15 : 0) + a.form * 2),
    );
  };
  const ht = takers(home);
  const at = takers(away);
  const gkSave = (team: TeamRuntime): number => {
    const gk = team.players.find(p => p.slotPos === 'GK');
    if (!gk) return 0;
    const base = gk.traits.has('penalty_save') ? 0.1 : 0;
    return base + clamp((curOvr(gk) - 80) * 0.002, -0.04, 0.06);
  };
  const homeGk = gkSave(home);
  const awayGk = gkSave(away);
  if (!ht.length || !at.length) return { home: 0, away: 0 };

  const kick = (taker: PlayerState, gkBonus: number): boolean => {
    const p = 0.76 + (taker.traits.has('penalty_master') ? 0.08 : 0) - gkBonus + taker.form * 0.02;
    return rnd() < clamp(p, 0.45, 0.95);
  };

  let h = 0;
  let a = 0;
  for (let i = 0; i < 5; i++) {
    if (kick(ht[i % ht.length], awayGk)) h++;
    if (kick(at[i % at.length], homeGk)) a++;
  }
  let sudden = 0;
  while (h === a && sudden < 20) {
    sudden += 1;
    const hs = kick(ht[(5 + sudden - 1) % ht.length], awayGk);
    const as = kick(at[(5 + sudden - 1) % at.length], homeGk);
    if (hs) h++;
    if (as) a++;
  }
  if (h === a) h += 1;
  return { home: h, away: a };
}

export function simulateTacticalMatch(
  homeInput: MatchTeamInput, awayInput: MatchTeamInput, opts: MatchOptions,
): MatchResult {
  const rnd = mulberry32(opts.seed);
  const ovrH = homeInput.analysis.teamOvr;
  const ovrA = awayInput.analysis.teamOvr;
  const edgeH = clamp((ovrH - ovrA) / 20, -1, 1);
  const edgeA = -edgeH;

  const home: TeamRuntime = {
    side: 'home', input: homeInput, players: buildPlayerStates(homeInput, rnd, edgeH),
    board: homeInput.board, reacted: false, fouls: 0, yellow: 0, red: 0,
  };
  const away: TeamRuntime = {
    side: 'away', input: awayInput, players: buildPlayerStates(awayInput, rnd, edgeA),
    board: awayInput.board, reacted: false, fouls: 0, yellow: 0, red: 0,
  };
  const goals: MatchGoal[] = [];
  const events: MatchEvent[] = [];
  const injuries: { uid: string; name: string; games: number }[] = [];
  const stats: { home: TeamMatchStats; away: TeamMatchStats } = { home: emptyStats(), away: emptyStats() };
  let scoreH = 0;
  let scoreA = 0;

  rollDiscipline(home, rnd, events);
  rollDiscipline(away, rnd, events);
  rollInjuries(home, away, rnd, events, injuries);
  rollInjuries(away, home, rnd, events, []);

  stats.home.fouls = home.fouls;
  stats.home.yellow = home.yellow;
  stats.home.red = home.red;
  stats.away.fouls = away.fouls;
  stats.away.yellow = away.yellow;
  stats.away.red = away.red;

  const possessionHome = Math.round(clamp(
    50
    + (buildMetrics(home, 0).midRate - buildMetrics(away, 0).midRate) * 0.85
    + ((home.board.attackPass - away.board.attackPass) / 50) * 2.5
    + ((home.board.mentality - away.board.mentality) / 50) * 3,
    25, 75,
  ));

  for (let segIdx = 0; segIdx < SEGMENTS.length; segIdx++) {
    const [start, end] = SEGMENTS[segIdx];
    const segLen = end - start;

    if (segIdx > 0) {
      // 临场策略：领先/落后自动切换战术板
      const diff = scoreH - scoreA;
      for (const team of [home, away]) {
        if (team.reacted) continue;
        const teamDiff = team.side === 'home' ? diff : -diff;
        const target = teamDiff > 0 ? team.input.leadingBoard : teamDiff < 0 ? team.input.trailingBoard : null;
        if (target && target.id !== team.board.id) {
          team.board = target;
          team.reacted = true;
          events.push({
            minute: start,
            side: team.side,
            type: 'info',
            text: `${team.input.name} 调整战术：${teamDiff > 0 ? '领先' : '落后'}后切换为「${target.name}」`,
          });
        }
      }
    }

    const rates = computeSegmentRates(home, away, start, segLen);

    const runSide = (team: TeamRuntime, opp: TeamRuntime, segXg: number, ownM: TeamMetrics, oppM: TeamMetrics) => {
      const lambda = segXg / CONVERSION_BASE;
      const count = poisson(lambda, rnd);
      for (let i = 0; i < count; i++) {
        const minute = clamp(start + Math.floor(rnd() * segLen), 1, 90);
        const weights = chanceWeights(team, opp, ownM, oppM);
        const type = pickWeighted(
          weights.map(w => w.type),
          weights.map(w => w.weight),
          rnd,
        );
        const chance = computeChance(team, opp, type, minute, ownM, oppM, rnd);
        const ownStats = team.side === 'home' ? stats.home : stats.away;
        const roll = rnd();
        if (roll < chance.pGoal) {
          statAdd(ownStats, type, chance.pGoal, 'goal');
          chance.shooter.goals += 1;
          if (team.side === 'home') scoreH += 1; else scoreA += 1;
          const assist = rnd() < 0.55 ? chooseAssist(team, minute, chance.shooter, rnd) : null;
          if (assist) assist.assists += 1;
          goals.push({
            minute,
            side: team.side,
            scorer: chance.shooter.name,
            assist: assist?.name,
            kind: chance.kind,
          });
          events.push({
            minute,
            side: team.side,
            type: 'goal',
            text: goalText(chance.shooter.name, chance.kind, type, assist?.name),
          });
        } else if (roll < chance.pGoal + chance.onTargetProb) {
          statAdd(ownStats, type, chance.pGoal, 'save');
          events.push({
            minute,
            side: team.side,
            type: 'save',
            text: type === 'penalty'
              ? `${chance.shooter.name} 点球被扑出`
              : `${chance.shooter.name} 的${chanceLabel(type)}被扑出`,
          });
        } else {
          statAdd(ownStats, type, chance.pGoal, 'miss');
          events.push({
            minute,
            side: team.side,
            type: 'miss',
            text: type === 'penalty'
              ? `${chance.shooter.name} 点球罚偏`
              : `${chance.shooter.name} 的${chanceLabel(type)}偏出`,
          });
        }
      }
    };

    runSide(home, away, rates.homeXg, rates.hm, rates.am);
    runSide(away, home, rates.awayXg, rates.am, rates.hm);

    drainSegment(home, segLen);
    drainSegment(away, segLen);
  }

  let outcome: 'win' | 'draw' | 'loss' = scoreH > scoreA ? 'win' : scoreH < scoreA ? 'loss' : 'draw';
  let shootout: { home: number; away: number } | undefined;
  const cupRound = opts.cupRound ?? 0;
  if (opts.mode === 'cup' && scoreH === scoreA) {
    shootout = simulateShootout(home, away, rnd);
    outcome = shootout.home > shootout.away ? 'win' : 'loss';
    events.push({
      minute: 120,
      side: 'home',
      type: 'info',
      text: `点球大战：${homeInput.name} ${shootout.home}-${shootout.away} ${awayInput.name}`,
    });
  }

  stats.home.corners = Math.round(stats.home.corners + rnd() * 2);
  stats.away.corners = Math.round(stats.away.corners + rnd() * 2);
  stats.home.possession = possessionHome;
  stats.away.possession = 100 - possessionHome;

  events.sort((a, b) => a.minute - b.minute);
  goals.sort((a, b) => a.minute - b.minute);

  // 奖励与经验（服务端权威）
  const div = opts.division;
  let reward: number;
  const goalsFor = scoreH;
  if (opts.mode === 'cup') {
    const mult = CUP_REWARD_MULT[Math.min(cupRound, CUP_REWARD_MULT.length - 1)];
    const base = outcome === 'win' ? 15000 + div * 5000 + goalsFor * 800 : 5000;
    reward = Math.round(base * mult);
    if (cupRound === 3 && outcome === 'win') reward += 80000;
  } else if (outcome === 'win') {
    reward = 12000 + div * 5000 + goalsFor * 800;
  } else if (outcome === 'draw') {
    reward = 6000 + div * 2500;
  } else {
    reward = 3000;
  }
  const expGain = 30 + (outcome === 'win' ? 20 : 0) + goalsFor * 8;

  const resultWin = outcome === 'win';
  const resultDraw = outcome === 'draw';
  const playerRatings = home.players
    .map(p => {
      const rating = clamp(
        5.6 + (curOvr(p) - 75) * 0.055 + p.form * 0.25 + p.goals * 0.9 + p.assists * 0.5
        + (resultWin ? 0.4 : resultDraw ? 0.05 : -0.3),
        4, 10,
      );
      return { uid: p.uid, name: p.name, rating: Math.round(rating * 10) / 10, goals: p.goals };
    })
    .sort((a, b) => b.rating - a.rating);

  const playerStamina = home.players.map(p => ({ uid: p.uid, stamina: Math.round(p.stamina) }));

  return {
    mode: opts.mode,
    division: opts.division,
    cupRound: opts.mode === 'cup' ? cupRound : undefined,
    opponent: awayInput.name,
    opponentOvr: ovrA,
    opponentFormation: awayInput.formation,
    opponentBoard: away.board.name,
    homeFormation: homeInput.formation,
    homeBoard: homeInput.board.name,
    homeGoals: scoreH,
    awayGoals: scoreA,
    outcome,
    shootout,
    possession: possessionHome,
    shots: stats.home.shots,
    goals,
    events,
    stats,
    reward,
    expGain,
    seed: opts.seed,
    cupWon: opts.mode === 'cup' && cupRound === 3 && outcome === 'win',
    playerRatings,
    injuries,
    playerStamina,
    createdAt: new Date().toISOString(),
  };
}

function chanceLabel(type: ChanceType): string {
  switch (type) {
    case 'central': return '禁区抢点';
    case 'wide': return '边路传中抢点';
    case 'longshot': return '远射';
    case 'counter': return '快速反击';
    case 'setpiece': return '定位球攻门';
    case 'penalty': return '点球';
  }
}

function goalText(scorer: string, kind: MatchGoal['kind'], type: ChanceType, assist?: string): string {
  const tail = assist ? `（${assist} 助攻）` : '';
  switch (kind) {
    case 'header': return `${scorer} 头球破门${tail}`;
    case 'penalty': return `${scorer} 点球命中`;
    case 'longshot': return `${scorer} 远射世界波${tail}`;
    case 'freekick': return `${scorer} 定位球直接破门`;
    case 'counter': return `${scorer} 反击得手${tail}`;
    default:
      return type === 'setpiece'
        ? `${scorer} 定位球混战破门${tail}`
        : `${scorer} 禁区内推射破门${tail}`;
  }
}

function chooseAssist(team: TeamRuntime, minute: number, scorer: PlayerState, rnd: () => number): PlayerState | null {
  const act = activePlayers(team, minute).filter(p => p.slotPos !== 'GK' && p.uid !== scorer.uid);
  if (!act.length) return null;
  const weights = act.map(p => Math.max(1, p.pass + (p.traits.has('playmaker') ? 12 : 0) + (p.traits.has('flair') ? 6 : 0)));
  return pickWeighted(act, weights, rnd);
}

// ---------------- NPC 对手生成 ----------------

const OPPONENT_NAMES: string[][] = [
  ['周末野球队', '街道联队', '网吧战队', '社区联队'],
  ['城市预备队', '青年近卫军', '工厂铁人队', '港口联队'],
  ['职业梯队', '北方劲旅', '南方之星', '老牌球会'],
  ['老牌劲旅', '豪门预备队', '欧洲红魔', '伊比利亚之星'],
  ['冠军之师', '银河战舰', '宇宙队', '红蓝帝国'],
];

const STYLE_TABLE: { boardId: string; label: string; formations: FormationId[] }[] = [
  { boardId: 'balanced', label: '均衡推进', formations: ['433', '442', '4231', '41212', '352'] },
  { boardId: 'possession', label: '控球渗透', formations: ['433', '4231', '41212', '4141'] },
  { boardId: 'counter', label: '稳守反击', formations: ['442', '424', '4231', '352'] },
  { boardId: 'parkbus', label: '铁桶大巴', formations: ['6121', '4231', '4141', '442'] },
  { boardId: 'allout', label: '全攻全守', formations: ['4114', '424', '343', '325'] },
];

export function makeOpponentSpec(division: number, seed: number, mode: 'league' | 'cup', cupRound = 0): OpponentSpec {
  const rnd = mulberry32(seed ^ 0x51ed270b);
  const def = divisionDef(division);
  const names = OPPONENT_NAMES[Math.min(Math.max(division - 1, 0), OPPONENT_NAMES.length - 1)];
  let styleIdx = Math.floor(rnd() * STYLE_TABLE.length);
  // 高段位更常出现大巴与全攻阵
  if (division >= 3 && rnd() < 0.45) styleIdx = rnd() < 0.5 ? 3 : 4;
  const style = STYLE_TABLE[styleIdx];
  const formation = style.formations[Math.floor(rnd() * style.formations.length)];
  let target = def.oppBase + Math.floor(rnd() * 3) - 1;
  if (mode === 'cup') target += 1 + cupRound;
  target = clamp(target, 68, 94);
  return {
    name: mode === 'cup' ? `${names[Math.floor(rnd() * names.length)]}（杯赛）` : names[Math.floor(rnd() * names.length)],
    targetOvr: target,
    formation,
    boardId: style.boardId,
    styleLabel: style.label,
  };
}

export function buildNpcTeam(spec: OpponentSpec, seed: number): MatchTeamInput {
  const rnd = mulberry32(seed ^ 0xa53c9e17);
  const formation = spec.formation;
  const slots = FORMATIONS[formation].slots;
  const pool = [...CARDS];
  const chosen: { card: OwnedCard; def: CardDef }[] = [];
  const usedIds = new Set<string>();
  // 先按略低于目标的 OVR 选人，再用强化等级把球队总评补到目标附近
  const aim = clamp(spec.targetOvr - 2, 68, 94);

  for (const slot of slots) {
    const candidates = pool.filter(c => !usedIds.has(c.id));
    const score = (c: CardDef) => {
      const penalty = fitPenalty(c.pos, slot.pos, c.alt);
      if (slot.pos === 'GK' && c.pos !== 'GK') return -9999;
      return -Math.abs(c.ovr - aim) * 1.1 - penalty * 2.2 + rnd() * 2.5;
    };
    candidates.sort((a, b) => score(b) - score(a));
    const pick = candidates[0];
    if (!pick) continue;
    usedIds.add(pick.id);
    const card: OwnedCard = {
      uid: `npc-${spec.name}-${pick.id}`,
      defId: pick.id,
      level: 1,
      exp: 0,
      enh: 0,
      growth: { pace: 0, shoot: 0, pass: 0, dribble: 0, defend: 0, physical: 0 },
      growthPts: 0,
      contract: 40,
      stamina: 100,
      injury: 0,
    };
    chosen.push({ card, def: pick });
  }

  const cards = chosen.map(c => c.card);
  const { squad } = bestSquadFor(cards, formation);
  const fakeState = {
    formation, cards, squad, staff: [], name: spec.name,
  } as unknown as GameState;
  const analysis0 = analyzeSquad(fakeState);
  const enh = Math.round(clamp(spec.targetOvr - analysis0.teamOvr, 0, 10));
  chosen.forEach(c => { c.card.enh = enh; });
  const analysis = enh === 0 ? analysis0 : analyzeSquad(fakeState);

  const board = boardById(DEFAULT_BOARDS, spec.boardId);
  const parkbus = boardById(DEFAULT_BOARDS, 'parkbus');
  const allout = boardById(DEFAULT_BOARDS, 'allout');
  return {
    name: spec.name,
    formation,
    analysis,
    board,
    participation: defaultParticipation(formation),
    leadingBoard: board.id === 'parkbus' ? null : parkbus,
    trailingBoard: board.id === 'allout' ? null : allout,
    staff: { att: 0, def: 0, med: 0, total: 0 },
  };
}

export function buildUserTeam(state: GameState): MatchTeamInput {
  const analysis = analyzeSquad(state);
  const activeBoard = boardById(state.boards, state.tactics.boardId);
  const leading = state.tactics.leadingBoardId
    ? state.boards.find(b => b.id === state.tactics.leadingBoardId) ?? null
    : null;
  const trailing = state.tactics.trailingBoardId
    ? state.boards.find(b => b.id === state.tactics.trailingBoardId) ?? null
    : null;
  return {
    name: state.name,
    formation: state.formation,
    analysis,
    board: activeBoard,
    participation: state.tactics.participation,
    leadingBoard: leading,
    trailingBoard: trailing,
    staff: staffSummary(state),
  };
}

export function divisionOpponentBase(division: number): number {
  return divisionDef(division).oppBase;
}

export { DIVISIONS };
