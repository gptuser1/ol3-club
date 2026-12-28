import type {
  FormationId, Pos, Slot, SlotParticipation, TacticBoard,
} from './types';

export interface FormationDef {
  name: string;
  desc: string;
  style: 'balanced' | 'defensive' | 'attacking' | 'extreme';
  slots: Slot[];
}

const S = (id: string, pos: Pos, x: number, y: number): Slot => ({ id, pos, x, y });

export const FORMATIONS: Record<FormationId, FormationDef> = {
  '433': {
    name: '4-3-3',
    desc: '均衡经典：边路推进 + 单后腰',
    style: 'balanced',
    slots: [
      S('gk', 'GK', 50, 91),
      S('lb', 'LB', 12, 73), S('cb1', 'CB', 34, 78), S('cb2', 'CB', 66, 78), S('rb', 'RB', 88, 73),
      S('cdm', 'CDM', 50, 59), S('cm1', 'CM', 28, 49), S('cm2', 'CM', 72, 49),
      S('lw', 'LW', 17, 24), S('st', 'ST', 50, 16), S('rw', 'RW', 83, 24),
    ],
  },
  '442': {
    name: '4-4-2',
    desc: '攻守平衡：双前锋 + 边前卫',
    style: 'balanced',
    slots: [
      S('gk', 'GK', 50, 91),
      S('lb', 'LB', 12, 73), S('cb1', 'CB', 34, 78), S('cb2', 'CB', 66, 78), S('rb', 'RB', 88, 73),
      S('lm', 'LM', 13, 48), S('cm1', 'CM', 38, 53), S('cm2', 'CM', 62, 53), S('rm', 'RM', 87, 48),
      S('st1', 'ST', 36, 21), S('st2', 'ST', 64, 21),
    ],
  },
  '4231': {
    name: '4-2-3-1',
    desc: '双后腰 + 前腰，控场稳但反击偏慢',
    style: 'balanced',
    slots: [
      S('gk', 'GK', 50, 91),
      S('lb', 'LB', 12, 74), S('cb1', 'CB', 34, 79), S('cb2', 'CB', 66, 79), S('rb', 'RB', 88, 74),
      S('cdm1', 'CDM', 35, 61), S('cdm2', 'CDM', 65, 61),
      S('cam', 'CAM', 50, 41), S('lw', 'LW', 17, 33), S('rw', 'RW', 83, 33), S('st', 'ST', 50, 17),
    ],
  },
  '41212': {
    name: '4-1-2-1-2',
    desc: '窄菱形中场，双前锋交叉跑位',
    style: 'balanced',
    slots: [
      S('gk', 'GK', 50, 91),
      S('lb', 'LB', 12, 74), S('cb1', 'CB', 34, 79), S('cb2', 'CB', 66, 79), S('rb', 'RB', 88, 74),
      S('cdm', 'CDM', 50, 62), S('cm1', 'CM', 27, 52), S('cm2', 'CM', 73, 52),
      S('cam', 'CAM', 50, 38), S('st1', 'ST', 37, 18), S('st2', 'ST', 63, 18),
    ],
  },
  '4141': {
    name: '4-1-4-1',
    desc: '单后腰 + 四中场，中场人数优势',
    style: 'balanced',
    slots: [
      S('gk', 'GK', 50, 91),
      S('lb', 'LB', 12, 74), S('cb1', 'CB', 34, 79), S('cb2', 'CB', 66, 79), S('rb', 'RB', 88, 74),
      S('cdm', 'CDM', 50, 64),
      S('lm', 'LM', 11, 48), S('cm1', 'CM', 35, 51), S('cm2', 'CM', 65, 51), S('rm', 'RM', 89, 48),
      S('st', 'ST', 50, 17),
    ],
  },
  '4114': {
    name: '4-1-1-4',
    desc: '四前锋搏命阵，反击与压上极强、中场薄',
    style: 'attacking',
    slots: [
      S('gk', 'GK', 50, 91),
      S('lb', 'LB', 12, 75), S('cb1', 'CB', 34, 80), S('cb2', 'CB', 66, 80), S('rb', 'RB', 88, 75),
      S('cdm', 'CDM', 50, 64), S('cam', 'CAM', 50, 46),
      S('lw', 'LW', 14, 28), S('rw', 'RW', 86, 28), S('st1', 'ST', 37, 17), S('st2', 'ST', 63, 17),
    ],
  },
  '424': {
    name: '4-2-4',
    desc: '双边锋双中锋，稳守反击利器',
    style: 'attacking',
    slots: [
      S('gk', 'GK', 50, 91),
      S('lb', 'LB', 12, 74), S('cb1', 'CB', 34, 79), S('cb2', 'CB', 66, 79), S('rb', 'RB', 88, 74),
      S('cm1', 'CM', 36, 55), S('cm2', 'CM', 64, 55),
      S('lw', 'LW', 13, 30), S('rw', 'RW', 87, 30), S('st1', 'ST', 38, 17), S('st2', 'ST', 62, 17),
    ],
  },
  '325': {
    name: '3-2-5',
    desc: '五前锋极端压上，专门冲击四后卫',
    style: 'extreme',
    slots: [
      S('gk', 'GK', 50, 91),
      S('cb1', 'CB', 24, 80), S('cb2', 'CB', 50, 84), S('cb3', 'CB', 76, 80),
      S('cm1', 'CM', 35, 58), S('cm2', 'CM', 65, 58),
      S('lw', 'LW', 10, 32), S('rw', 'RW', 90, 32),
      S('st1', 'ST', 29, 18), S('st2', 'ST', 50, 14), S('st3', 'ST', 71, 18),
    ],
  },
  '235': {
    name: '2-3-5',
    desc: '挂机神阵：双后卫三中场五前锋，攻极强守极险',
    style: 'extreme',
    slots: [
      S('gk', 'GK', 50, 91),
      S('cb1', 'CB', 32, 82), S('cb2', 'CB', 68, 82),
      S('cm1', 'CM', 24, 58), S('cm2', 'CM', 50, 62), S('cm3', 'CM', 76, 58),
      S('lw', 'LW', 10, 34), S('rw', 'RW', 90, 34),
      S('st1', 'ST', 29, 18), S('st2', 'ST', 50, 14), S('st3', 'ST', 71, 18),
    ],
  },
  '415': {
    name: '4-1-5',
    desc: '四后卫单后腰五前锋，433 的暴力变体',
    style: 'extreme',
    slots: [
      S('gk', 'GK', 50, 91),
      S('lb', 'LB', 11, 76), S('cb1', 'CB', 35, 81), S('cb2', 'CB', 65, 81), S('rb', 'RB', 89, 76),
      S('cdm', 'CDM', 50, 62),
      S('lw', 'LW', 10, 33), S('rw', 'RW', 90, 33),
      S('st1', 'ST', 29, 18), S('st2', 'ST', 50, 14), S('st3', 'ST', 71, 18),
    ],
  },
  '6121': {
    name: '6-1-2-1',
    desc: '六后卫双前腰摆大巴，极难被打穿',
    style: 'defensive',
    slots: [
      S('gk', 'GK', 50, 92),
      S('lb', 'LB', 9, 78), S('cb1', 'CB', 29, 84), S('cb2', 'CB', 44, 86),
      S('cb3', 'CB', 56, 86), S('cb4', 'CB', 71, 84), S('rb', 'RB', 91, 78),
      S('cdm', 'CDM', 50, 66),
      S('cam1', 'CAM', 35, 42), S('cam2', 'CAM', 65, 42),
      S('st', 'ST', 50, 18),
    ],
  },
  '352': {
    name: '3-5-2',
    desc: '三中卫 + 五中场，中路人数压制',
    style: 'balanced',
    slots: [
      S('gk', 'GK', 50, 91),
      S('cb1', 'CB', 25, 82), S('cb2', 'CB', 50, 86), S('cb3', 'CB', 75, 82),
      S('lm', 'LM', 10, 54), S('cm1', 'CM', 36, 56), S('cdm', 'CDM', 50, 62), S('cm2', 'CM', 64, 56), S('rm', 'RM', 90, 54),
      S('st1', 'ST', 38, 19), S('st2', 'ST', 62, 19),
    ],
  },
  '343': {
    name: '3-4-3',
    desc: '三中卫四中场三前锋，攻守转换快',
    style: 'attacking',
    slots: [
      S('gk', 'GK', 50, 91),
      S('cb1', 'CB', 26, 82), S('cb2', 'CB', 50, 86), S('cb3', 'CB', 74, 82),
      S('lm', 'LM', 10, 52), S('cm1', 'CM', 37, 55), S('cm2', 'CM', 63, 55), S('rm', 'RM', 90, 52),
      S('lw', 'LW', 16, 28), S('st', 'ST', 50, 16), S('rw', 'RW', 84, 28),
    ],
  },
};

export const FORMATION_IDS = Object.keys(FORMATIONS) as FormationId[];

export function isFormationId(value: unknown): value is FormationId {
  return typeof value === 'string' && value in FORMATIONS;
}

const POS_GROUP: Record<Pos, 'gk' | 'def' | 'mid' | 'att'> = {
  GK: 'gk',
  CB: 'def', LB: 'def', RB: 'def',
  CDM: 'mid', CM: 'mid', CAM: 'mid', LM: 'mid', RM: 'mid',
  LW: 'att', RW: 'att', ST: 'att', CF: 'att',
};

export function posGroup(pos: Pos): 'gk' | 'def' | 'mid' | 'att' {
  return POS_GROUP[pos];
}

export function fitPenalty(cardPos: Pos, slotPos: Pos, alt: Pos[]): number {
  if (cardPos === slotPos) return 0;
  if (alt.includes(slotPos)) return 3;
  const a = posGroup(cardPos);
  const b = posGroup(slotPos);
  if (a === b) return 6;
  if (a === 'gk' || b === 'gk') return 20;
  const adjacent =
    (a === 'att' && b === 'mid') || (a === 'mid' && b === 'att') ||
    (a === 'mid' && b === 'def') || (a === 'def' && b === 'mid');
  return adjacent ? 9 : 14;
}

export function defaultParticipationForPos(pos: Pos): SlotParticipation {
  switch (pos) {
    case 'GK': return { att: 0, def: 3 };
    case 'CB': return { att: 0, def: 3 };
    case 'LB': case 'RB': return { att: 1, def: 3 };
    case 'CDM': return { att: 1, def: 3 };
    case 'CM': return { att: 2, def: 2 };
    case 'LM': case 'RM': return { att: 2, def: 2 };
    case 'CAM': return { att: 3, def: 1 };
    case 'LW': case 'RW': return { att: 3, def: 1 };
    case 'ST': case 'CF': return { att: 3, def: 0 };
  }
}

export function defaultParticipation(formation: FormationId): Record<string, SlotParticipation> {
  const out: Record<string, SlotParticipation> = {};
  for (const slot of FORMATIONS[formation].slots) {
    out[slot.id] = defaultParticipationForPos(slot.pos);
  }
  return out;
}

const board = (b: Omit<TacticBoard, 'id'> & { id: string }): TacticBoard => ({ ...b });

export const DEFAULT_BOARDS: TacticBoard[] = [
  board({
    id: 'balanced', name: '均衡', buildUpSpeed: 50, buildUpPass: 50, buildUpPos: 'tactical',
    attackPass: 50, crossing: 50, shooting: 50, attackPos: 'tactical',
    pressure: 50, aggression: 50, defGap: 50, backLine: 'free', mentality: 50,
  }),
  board({
    id: 'possession', name: '控球渗透', buildUpSpeed: 35, buildUpPass: 60, buildUpPos: 'tactical',
    attackPass: 80, crossing: 20, shooting: 30, attackPos: 'tactical',
    pressure: 55, aggression: 35, defGap: 35, backLine: 'free', mentality: 58,
  }),
  board({
    id: 'counter', name: '防守反击', buildUpSpeed: 88, buildUpPass: 80, buildUpPos: 'tactical',
    attackPass: 62, crossing: 55, shooting: 55, attackPos: 'tactical',
    pressure: 42, aggression: 45, defGap: 40, backLine: 'free', mentality: 38,
  }),
  board({
    id: 'parkbus', name: '摆大巴', buildUpSpeed: 55, buildUpPass: 70, buildUpPos: 'tactical',
    attackPass: 25, crossing: 50, shooting: 30, attackPos: 'tactical',
    pressure: 20, aggression: 28, defGap: 18, backLine: 'free', mentality: 8,
  }),
  board({
    id: 'allout', name: '全线压上', buildUpSpeed: 70, buildUpPass: 65, buildUpPos: 'tactical',
    attackPass: 75, crossing: 60, shooting: 60, attackPos: 'free',
    pressure: 88, aggression: 68, defGap: 55, backLine: 'free', mentality: 92,
  }),
];

export const DEFAULT_BOARD_IDS = DEFAULT_BOARDS.map(b => b.id);

export function boardById(boards: TacticBoard[], id: string | null | undefined): TacticBoard {
  if (id) {
    const found = boards.find(b => b.id === id);
    if (found) return found;
  }
  return boards.find(b => b.id === 'balanced') ?? boards[0] ?? DEFAULT_BOARDS[0];
}

export function clamp01to100(n: number): number {
  if (!Number.isFinite(n)) return 50;
  return Math.max(0, Math.min(100, Math.round(n)));
}
