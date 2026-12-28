import type { CardDef, Pos, Season, TraitId } from './types';
import { FO3_CARDS, type Fo3RawCard } from './fo3cards';
import { heightFor, traitsFor } from './traits';

export const SEASONS: Record<Season, { label: string; full: string; color: string }> = {
  '10U': { label: '10U', full: '2010 欧冠', color: '#3B6FE0' },
  '06W': { label: '06W', full: '2006 世界杯', color: '#C9A227' },
  '08E': { label: '08E', full: '2008 欧洲杯', color: '#1F8A70' },
  '06U': { label: '06U', full: '2006 欧冠', color: '#8E5BD0' },
  '16EC': { label: '16EC', full: '2016 欧洲杯', color: '#E4572E' },
  '2017': { label: '17', full: '2017 赛季', color: '#5B7C99' },
  CN02: { label: '02中传', full: '2002 中国传奇', color: '#C0392B' },
  KL02: { label: '02韩传', full: '2002 韩国传奇', color: '#1E6FB8' },
  EL: { label: '欧传', full: '欧洲传奇', color: '#B08D57' },
  WL: { label: '世传', full: '世界传奇', color: '#2E8B57' },
  VS: { label: 'VS', full: 'VS 赛季', color: '#7A5CC0' },
};

export const POSITIONS: Pos[] = ['GK', 'CB', 'LB', 'RB', 'CDM', 'CM', 'CAM', 'LM', 'RM', 'LW', 'RW', 'ST', 'CF'];

type Row = [id: string, name: string, season: Season, pos: Pos, ovr: number, club: string, nation: string, alt?: string];

// 虚构卡仅保留 02 国足（FO3DB 无中国赛季，作为情怀卡池补充），其余已由 FO3DB 真实卡池替代
const ROWS: Row[] = [
  ['fanzhiyi02', '范志毅', 'CN02', 'CB', 82, '上海申花', '中国'],
  ['sunji02', '孙继海', 'CN02', 'RB', 81, '曼城', '中国', 'RM'],
  ['litie02', '李铁', 'CN02', 'CDM', 80, '埃弗顿', '中国'],
  ['liwei02', '李玮锋', 'CN02', 'CB', 80, '深圳健力宝', '中国'],
  ['shaojiayi02', '邵佳一', 'CN02', 'CAM', 79, '慕尼黑1860', '中国'],
  ['yangchen02', '杨晨', 'CN02', 'ST', 79, '法兰克福', '中国'],
  ['mamingyu02', '马明宇', 'CN02', 'CM', 78, '四川全兴', '中国'],
  ['qihong02', '祁宏', 'CN02', 'CAM', 79, '上海申花', '中国'],
  ['yugenwei02', '于根伟', 'CN02', 'ST', 78, '天津泰达', '中国'],
  ['jiangjin02', '江津', 'CN02', 'GK', 78, '上海申花', '中国'],
  ['zhaojunzhe02', '肇俊哲', 'CN02', 'CM', 77, '辽宁队', '中国'],
  ['xuyunlong02', '徐云龙', 'CN02', 'RB', 77, '北京国安', '中国', 'CB'],
  ['sunxiang02', '孙祥', 'CN02', 'LB', 77, '上海申花', '中国'],
  ['duwei02', '杜威', 'CN02', 'CB', 77, '上海申花', '中国'],
];

/** 仅保留 02 国足作为初始队（FO3DB 无中国赛季），其余虚构卡全部废弃，由真实卡池替代 */
const CN02_ROWS: Row[] = ROWS.filter(r => r[2] === 'CN02');

function fromFo3(raw: Fo3RawCard): CardDef {
  return {
    id: raw.fo3Id,
    name: raw.name,
    season: raw.season as Season,
    pos: raw.pos as Pos,
    ovr: raw.ovr,
    club: raw.club,
    nation: raw.nation,
    alt: raw.alt as Pos[],
    height: raw.height,
    traits: raw.traits ? (raw.traits as TraitId[]) : traitsFor(raw.fo3Id, raw.pos as Pos, raw.ovr, raw.height),
    stats: raw.stats,
  };
}

export const CARDS: CardDef[] = [
  ...FO3_CARDS.map(fromFo3),
  ...CN02_ROWS.map(([id, name, season, pos, ovr, club, nation, alt]) => {
    const height = heightFor(id, pos);
    return {
      id, name, season, pos, ovr, club, nation,
      alt: alt ? (alt.split(',') as Pos[]) : [],
      height,
      traits: traitsFor(id, pos, ovr, height),
    };
  }),
];

export const CARD_BY_ID = new Map(CARDS.map(c => [c.id, c]));

export { FORMATIONS, fitPenalty } from './tactics';

const STAT_OFFSETS: Record<Pos, [number, number, number, number, number, number]> = {
  // 速度, 射门, 传球, 盘带, 防守, 身体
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

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export function statsFor(card: CardDef): number[] {
  if (card.stats && card.stats.length === 6) return card.stats;
  const base = STAT_OFFSETS[card.pos];
  const h = hash(card.id);
  return base.map((off, i) => {
    const jitter = ((h >> (i * 3)) % 5) - 2;
    return Math.max(40, Math.min(99, card.ovr + off + jitter));
  });
}

export function seasonOf(card: CardDef) {
  return SEASONS[card.season];
}

export interface ComboDef {
  id: string;
  name: string;
  desc: string;
  require: string[];
  bonus: string;
}

export const COMBOS: ComboDef[] = [
  {
    id: 'bbc',
    name: 'BBC',
    desc: '贝尔 + 本泽马 + C 罗（16EC）',
    require: ['35173731', '35165153', '35020801'],
    bonus: '全队 OVR +1',
  },
  {
    id: 'msn',
    name: 'MSN',
    desc: '梅西 + 苏亚雷斯 + 内马尔（16EC）',
    require: ['35158023', '35176580', '35190871'],
    bonus: '全队 OVR +1',
  },
  {
    id: 'barca17',
    name: '2017 巴萨',
    desc: '特尔施特根、皮克、布斯克茨、伊涅斯塔、梅西、苏亚雷斯同场',
    require: ['88192448', '88152729', '88189511', '88000041', '88158023', '88176580'],
    bonus: '全队 OVR +1',
  },
  {
    id: 'milan',
    name: '米兰王朝',
    desc: '马尔蒂尼、内斯塔、卡卡、皮尔洛同场',
    require: ['93001109', '93001088', '63138449', '63007763'],
    bonus: '全队 OVR +1，防守 +2',
  },
];

export const STAFF_ROLES: Record<'att' | 'def' | 'med', string> = {
  att: '进攻教练',
  def: '防守教练',
  med: '医疗教练',
};

export const STAFF_NAMES = [
  '卡洛斯', '马丁', '德尔加多', '罗萨', '贝内特', '克莱门特',
  '若热', '安德森', '莫雷诺', '佩雷斯', '霍夫曼', '卢卡',
];

export interface AchievementDef {
  id: string;
  name: string;
  desc: string;
  target: number;
  reward: number;
}

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'first_win', name: '开门红', desc: '赢下第一场比赛', target: 1, reward: 20000 },
  { id: 'wins_10', name: '十战十胜', desc: '累计赢下 10 场比赛', target: 10, reward: 80000 },
  { id: 'enh_5', name: '上银', desc: '把一张卡强化到 +5', target: 5, reward: 60000 },
  { id: 'enh_8', name: '金光闪闪', desc: '把一张卡强化到 +8', target: 8, reward: 200000 },
  { id: 'packs_10', name: '开包成瘾', desc: '累计开 10 个卡包', target: 10, reward: 50000 },
  { id: 'set_11', name: '一条心', desc: '首发 11 人同属一个俱乐部', target: 11, reward: 150000 },
  { id: 'division_2', name: '职业选手', desc: '升到职业联赛', target: 2, reward: 120000 },
];

