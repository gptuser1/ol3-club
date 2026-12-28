/**
 * 从 FIFA Online 3 客户端球员数据库 (fifadb.sqlite) 生成增强卡池
 *
 * 输入：fifadb.sqlite（含 players / nameschi 两张核心表，79k 卡记录）
 * 输出：src/game/fo3cards.ts
 *   - 保留原有 FO3DB 1110 张卡（meta / id 不变，避免初始阵容、组合、测试失效）
 *   - 用真实数据库补全六维属性 stats 与隐藏特性 traits（原 traits 是 hash 随机）
 *   - 按 9 个赛季前缀扩充卡池（新增 06W 等赛季，卡池 1110 → 约 4800）
 *
 * 关键映射（由原 1110 张 FO3DB 卡与 sqlite 对照推导）：
 *   - 卡 id == sqlite players.spid（原卡 1109/1110 命中）
 *   - spid // 1_000_000 为赛季前缀：63=06U 65=06W 67=08E 69=10U 35=16EC
 *     88=2017 95=KL02 27=EL 93=WL
 *   - 原 FO3DB ovr 与数据库 overallrating 存在赛季固定偏差（老赛季 -5，2017 约 +1）
 *   - 俱乐部/国籍在 sqlite 中只有数字 id，用原 1110 张卡反查出映射表（111 队 / 67 国）
 *   - 位置：sqlite 的 preferredposition 码 → 本作 13 个位置
 *
 * 用法：npx tsx scripts/import-fifadb.ts <path/to/fifadb.sqlite>
 */

import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { FO3_CARDS, type Fo3RawCard } from '../src/game/fo3cards';
import type { Pos, TraitId } from '../src/game/types';

const OUT = resolve(import.meta.dirname, '../src/game/fo3cards.ts');
const dbArg = process.argv[2];
if (!dbArg) {
  console.error('用法: npx tsx scripts/import-fifadb.ts <path/to/fifadb.sqlite>');
  process.exit(1);
}
const DB_PATH = resolve(dbArg);

interface PlayerRow {
  spid: number;
  playerid: number;
  overallrating: number;
  preferredposition1: number;
  preferredposition2: number;
  preferredposition3: number;
  preferredposition4: number;
  teamid: number | null;
  nationality: number | null;
  height: number;
  attackingworkrate: number;
  defensiveworkrate: number;
  internationalrep: number;
  skillmoves: number;
  acceleration: number;
  sprintspeed: number;
  finishing: number;
  shotpower: number;
  longshots: number;
  positioning: number;
  volleys: number;
  shortpassing: number;
  longpassing: number;
  crossing: number;
  vision: number;
  agility: number;
  balance: number;
  dribbling: number;
  ballcontrol: number;
  marking: number;
  standingtackle: number;
  slidingtackle: number;
  interceptions: number;
  strength: number;
  stamina: number;
  jumping: number;
  aggression: number;
  penalties: number;
  freekickaccuracy: number;
  headingaccuracy: number;
  curve: number;
  reactions: number;
  gkdiving: number;
  gkhandling: number;
  gkkicking: number;
  gkpositioning: number;
  gkreflexes: number;
}

type NameRow = { full: string; short: string };

const SEASONS: { season: string; prefix: number; ovrShift: number }[] = [
  { season: '06U', prefix: 63, ovrShift: -5 },
  { season: '06W', prefix: 65, ovrShift: -5 },
  { season: '08E', prefix: 67, ovrShift: -5 },
  { season: '10U', prefix: 69, ovrShift: -5 },
  { season: '16EC', prefix: 35, ovrShift: -5 },
  { season: '2017', prefix: 88, ovrShift: 1 },
  { season: 'KL02', prefix: 95, ovrShift: -5 },
  { season: 'EL', prefix: 27, ovrShift: -5 },
  { season: 'WL', prefix: 93, ovrShift: -5 },
];

/** sqlite 位置码 → 我方的 13 个位置（依据各位置代表球员归纳） */
const POS_CODE: Record<number, Pos> = {
  0: 'GK',
  2: 'RB', // RWB
  3: 'RB',
  5: 'CB',
  7: 'LB',
  8: 'LB', // LWB
  10: 'CDM',
  12: 'RM',
  14: 'CM',
  16: 'LM',
  18: 'CAM',
  20: 'LW',
  21: 'CF',
  22: 'RW',
  23: 'RW',
  25: 'ST',
  27: 'LW',
};

const STAT_OFFSETS: Record<Pos, [number, number, number, number, number, number]> = {
  GK: [-18, -30, -12, -18, 8, 6],
  CB: [-6, -28, -10, -12, 10, 8],
  LB: [4, -20, -2, 0, 4, 0],
  RB: [4, -20, -2, 0, 4, 0],
  CDM: [-2, -14, 0, -2, 8, 5],
  CM: [0, -8, 6, 3, 0, 0],
  CAM: [3, 2, 8, 8, -18, -4],
  LM: [6, -6, 4, 5, -10, -3],
  RM: [6, -6, 4, 5, -10, -3],
  LW: [9, 4, 0, 8, -20, -5],
  RW: [9, 4, 0, 8, -20, -5],
  ST: [5, 9, -6, 2, -24, 4],
  CF: [3, 8, 0, 5, -22, 2],
};

function clamp(v: number, lo = 40, hi = 99): number {
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

function avg(...xs: number[]): number {
  return xs.reduce((s, x) => s + x, 0) / xs.length;
}

/** 原始六维（0-99），来自真实属性 */
function rawStats(r: PlayerRow, pos: Pos): [number, number, number, number, number, number] {
  if (pos === 'GK') {
    return [
      avg(r.acceleration, r.sprintspeed),
      r.gkkicking,
      avg(r.shortpassing, r.longpassing),
      avg(r.agility, r.balance, r.ballcontrol),
      avg(r.gkdiving, r.gkhandling, r.gkpositioning, r.gkreflexes),
      avg(r.strength, r.jumping, r.stamina, r.aggression),
    ];
  }
  return [
    avg(r.acceleration, r.sprintspeed),
    (r.finishing + r.shotpower + r.longshots + r.positioning + r.volleys * 0.5) / 4.5,
    avg(r.shortpassing, r.longpassing, r.crossing, r.vision),
    avg(r.agility, r.balance, r.dribbling, r.ballcontrol),
    avg(r.marking, r.standingtackle, r.slidingtackle, r.interceptions),
    avg(r.strength, r.stamina, r.jumping, r.aggression),
  ];
}

/**
 * 按位置校准四维（速度/射门/传球/身体），使平均强度与原公式一致，
 * 避免比赛平衡被整体拉低；防守/盘带保留真实低值（不参与比赛判定）。
 */
function calibratedStats(
  r: PlayerRow, pos: Pos, shifts: Record<Pos, number[]>,
): [number, number, number, number, number, number] {
  const raw = rawStats(r, pos);
  if (pos === 'GK') return raw.map(v => clamp(v)) as [number, number, number, number, number, number];
  const s = shifts[pos];
  return [
    clamp(raw[0] + s[0], 25),
    clamp(raw[1] + s[1], 25),
    clamp(raw[2] + s[2], 25),
    clamp(raw[3], 25),
    clamp(raw[4], 25),
    clamp(raw[5] + s[5], 25),
  ];
}

type Candidate = { trait: TraitId; score: number };

/** 按真实属性推导最多 3 个隐藏特性（得分最高者优先） */
function deriveTraits(r: PlayerRow, pos: Pos, height: number, ovr: number): TraitId[] {
  const c: Candidate[] = [];
  const add = (trait: TraitId, score: number) => {
    if (score >= 0) c.push({ trait, score });
  };
  const isFwd = ['ST', 'CF', 'LW', 'RW'].includes(pos);
  const isWide = ['LW', 'RW', 'LM', 'RM', 'LB', 'RB'].includes(pos);
  const isMid = ['CAM', 'CM', 'CDM', 'LM', 'RM'].includes(pos);
  const isDef = ['CB', 'LB', 'RB', 'CDM'].includes(pos);

  if (pos === 'GK') {
    add('penalty_save', avg(r.gkreflexes, r.gkdiving) - 71);
    add('leader', ovr - 82 + (r.internationalrep >= 3 ? 3 : 0));
    return c.sort((a, b) => b.score - a.score).slice(0, 2).map(x => x.trait);
  }

  if (isFwd || isMid) {
    add('finishing', avg(r.finishing, r.positioning) - 73);
    add('box', avg(r.finishing, r.positioning, r.reactions) - 75);
    add('longshot', avg(r.longshots, r.shotpower) - 74);
    add('outside', avg(r.curve, r.longshots) - 72);
    add('setpiece', r.freekickaccuracy - 73);
    add('penalty_master', r.penalties - 82);
  }
  if (['ST', 'CF'].includes(pos)) {
    add('offside', avg(r.positioning, r.acceleration) - 74);
  }
  if (['ST', 'CF', 'CB', 'CDM', 'CM'].includes(pos)) {
    add('header', (r.headingaccuracy * 0.7 + r.jumping * 0.3) - 71 + (height >= 185 ? 2 : 0));
  }
  add('playmaker', avg(r.shortpassing, r.vision, r.longpassing) - 70);
  if (isFwd || isMid) {
    add('flair', avg(r.dribbling, r.ballcontrol, r.agility) - 72 + (r.skillmoves >= 3 ? 2 : 0));
  }
  if (isWide || isFwd) {
    add('dribble', avg(r.acceleration, r.sprintspeed, r.dribbling) - 74);
  }
  if (isDef || pos === 'CM') {
    add('tackler', avg(r.standingtackle, r.slidingtackle, r.aggression) - 70);
  }
  add('leader', ovr - 82 + (r.internationalrep >= 3 ? 3 : 0));

  c.sort((a, b) => b.score - a.score);
  const out: TraitId[] = [];
  for (const item of c) {
    if (!out.includes(item.trait)) out.push(item.trait);
    if (out.length >= 3) break;
  }
  return out;
}

function main() {
  const started = Date.now();
  const db = new DatabaseSync(DB_PATH, { readOnly: true });

  const players = db.prepare('SELECT * FROM players').all() as unknown as PlayerRow[];
  const rows = new Map<number, PlayerRow>();
  for (const r of players) rows.set(r.spid, r);

  const names = new Map<number, NameRow>();
  for (const n of db.prepare('SELECT playerid, full, short FROM nameschi').all() as unknown as
    { playerid: number; full: string; short: string }[]) {
    names.set(n.playerid, { full: n.full, short: n.short });
  }
  db.close();

  // —— 用原 1110 张卡反查 teamid / nationality / 位置均值偏移 ——
  const teamVotes = new Map<number, Map<string, number>>();
  const nationVotes = new Map<number, Map<string, number>>();
  const shiftAcc = new Map<Pos, { sum: number[]; n: number }>();

  for (const c of FO3_CARDS) {
    const r = rows.get(Number(c.fo3Id));
    if (!r) continue;
    if (r.teamid != null) {
      const m = teamVotes.get(r.teamid) ?? new Map<string, number>();
      m.set(c.club, (m.get(c.club) ?? 0) + 1);
      teamVotes.set(r.teamid, m);
    }
    if (r.nationality != null) {
      const m = nationVotes.get(r.nationality) ?? new Map<string, number>();
      m.set(c.nation, (m.get(c.nation) ?? 0) + 1);
      nationVotes.set(r.nationality, m);
    }
    const pos = c.pos as Pos;
    const raw = rawStats(r, pos);
    const old = STAT_OFFSETS[pos].map(off => clamp(c.ovr + off));
    const cur = shiftAcc.get(pos) ?? { sum: [0, 0, 0, 0, 0, 0], n: 0 };
    for (let i = 0; i < 6; i++) cur.sum[i] += old[i] - raw[i];
    cur.n += 1;
    shiftAcc.set(pos, cur);
  }

  const pickVote = (v: Map<string, number>) =>
    [...v.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const teamName = new Map<number, string>();
  for (const [id, votes] of teamVotes) teamName.set(id, pickVote(votes));
  const nationName = new Map<number, string>();
  for (const [id, votes] of nationVotes) nationName.set(id, pickVote(votes));

  const shifts = {} as Record<Pos, number[]>;
  for (const pos of Object.keys(STAT_OFFSETS) as Pos[]) {
    const acc = shiftAcc.get(pos);
    shifts[pos] = acc && acc.n > 0 ? acc.sum.map(s => Math.round(s / acc.n)) : [0, 0, 0, 0, 0, 0];
  }
  // 原卡池没覆盖到的位置（RB/RM/RW/CF），借用对称/近似位置的校准偏移
  const fallback: Partial<Record<Pos, Pos>> = { RB: 'LB', RM: 'LM', RW: 'LW', CF: 'ST' };
  for (const [pos, from] of Object.entries(fallback) as [Pos, Pos][]) {
    if (!shiftAcc.get(pos) || shiftAcc.get(pos)!.n === 0) shifts[pos] = [...shifts[from]];
  }
  for (const pos of Object.keys(STAT_OFFSETS) as Pos[]) {
    // 保留防守/盘带不校准（索引 3/4 置 0），避免真实低防守被拉平
    shifts[pos][3] = 0;
    shifts[pos][4] = 0;
  }

  // —— 原 1110 张卡：meta 不动，补 stats / traits ——
  const used = new Set<number>();
  const result: Fo3RawCard[] = FO3_CARDS.map((c) => {
    const spid = Number(c.fo3Id);
    used.add(spid);
    const r = rows.get(spid);
    if (!r) return c;
    const pos = c.pos as Pos;
    return {
      ...c,
      stats: calibratedStats(r, pos, shifts),
      traits: deriveTraits(r, pos, c.height, c.ovr),
    };
  });

  // —— 扩展其他赛季卡 ——
  const addedBySeason: Record<string, number> = {};
  for (const { season, prefix, ovrShift } of SEASONS) {
    let added = 0;
    const list: Fo3RawCard[] = [];
    for (const r of rows.values()) {
      if (Math.floor(r.spid / 1_000_000) !== prefix) continue;
      if (used.has(r.spid)) continue;
      const nm = names.get(r.playerid);
      if (!nm || !nm.full || nm.full.startsWith('Fullname_')) continue;
      const team = r.teamid != null ? teamName.get(r.teamid) : undefined;
      if (!team || team === 'Other Team') continue;
      const nation = r.nationality != null ? nationName.get(r.nationality) : undefined;
      if (!nation) continue;
      const pos = POS_CODE[r.preferredposition1];
      if (!pos) continue;
      const ovr = Math.min(99, Math.round(r.overallrating + ovrShift));
      if (ovr < 62) continue;
      const altCodes = [r.preferredposition2, r.preferredposition3, r.preferredposition4];
      const alt: Pos[] = [];
      for (const code of altCodes) {
        const p = POS_CODE[code];
        if (p && p !== pos && !alt.includes(p)) alt.push(p);
      }
      const card: Fo3RawCard = {
        fo3Id: String(r.spid),
        name: nm.short && nm.short.length <= 14 ? nm.short : nm.full,
        season: season as Fo3RawCard['season'],
        pos,
        ovr,
        club: team,
        nation,
        height: r.height,
        alt,
        workrate: {
          att: Math.max(1, Math.min(3, (r.attackingworkrate ?? 1) + 1)),
          def: Math.max(1, Math.min(3, (r.defensiveworkrate ?? 1) + 1)),
        },
        stats: calibratedStats(r, pos, shifts),
        traits: deriveTraits(r, pos, r.height, ovr),
      };
      list.push(card);
      added += 1;
    }
    list.sort((a, b) => b.ovr - a.ovr || a.fo3Id.localeCompare(b.fo3Id));
    result.push(...list);
    addedBySeason[season] = added;
  }

  const lines = [
    '// 由 scripts/import-fifadb.ts (fifadb.sqlite) 自动生成，勿手改',
    'export interface Fo3RawCard {',
    "  fo3Id: string; // FO3DB 原始卡 id",
    '  name: string;',
    '  season: Fo3Season;',
    '  pos: string;',
    '  ovr: number;',
    '  club: string;',
    '  nation: string;',
    '  height: number;',
    '  alt: string[];',
    '  workrate: { att: number; def: number };',
    '  /** 真实六维：速度/射门/传球/盘带/防守/身体（来自客户端数据库） */',
    '  stats?: [number, number, number, number, number, number];',
    '  /** 依真实属性推导的隐藏特性 */',
    '  traits?: string[];',
    '}',
    "export type Fo3Season = '2017' | '06U' | '06W' | '08E' | '10U' | '16EC' | 'KL02' | 'EL' | 'WL';",
    // JSON.parse 避免 TS 对上千条对象字面量做联合类型推断（TS2590）
    `export const FO3_CARDS: Fo3RawCard[] = JSON.parse(${JSON.stringify(JSON.stringify(result))}) as Fo3RawCard[];`,
    '',
  ].join('\n');
  writeFileSync(OUT, lines);
  console.log('新增卡数:', addedBySeason);
  console.log(`总卡池 ${FO3_CARDS.length} -> ${result.length} 张 -> ${OUT}`);
  console.log('位置校准偏移:', JSON.stringify(shifts));
  console.log(`耗时 ${((Date.now() - started) / 1000).toFixed(1)}s`);
}

main();
