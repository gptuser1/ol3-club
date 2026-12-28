import type { Pos, TraitId } from './types';

export interface TraitMeta {
  name: string;
  desc: string;
}

export const TRAITS: Record<TraitId, TraitMeta> = {
  finishing: { name: '精准射门', desc: '禁区内机会的射门转化率提升' },
  offside: { name: '反越位', desc: '跑位机敏，反击与直塞创造的机会更多' },
  header: { name: '强力头球', desc: '争顶与头球攻门能力提升' },
  setpiece: { name: '定位球制造者', desc: '更容易制造前场任意球与定位球机会' },
  box: { name: '禁区之王', desc: '门前抢点与补射转化率提升' },
  outside: { name: '外脚背射门', desc: '小角度与远射的射门质量提升' },
  flair: { name: '天赋', desc: '持球突破创造机会的能力提升' },
  dribble: { name: '高速带球', desc: '反击推进速度提升' },
  longshot: { name: '远射', desc: '远射机会与质量提升' },
  leader: { name: '领导力', desc: '稳定防线组织，降低失球风险' },
  playmaker: { name: '进攻组织者', desc: '提升全队控球与机会创造' },
  tackler: { name: '抢断高手', desc: '抢断积极，但犯规与送点风险明显上升' },
  penalty_save: { name: '善扑点球', desc: '点球大战扑救率提升（门将）' },
  penalty_master: { name: '点球大师', desc: '点球大战命中率提升' },
};

export const ALL_TRAIT_IDS = Object.keys(TRAITS) as TraitId[];

export function stableHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

const HEIGHT_BASE: Record<Pos, number> = {
  GK: 189, CB: 185, LB: 176, RB: 176,
  CDM: 180, CM: 177, CAM: 176, LM: 175, RM: 175,
  LW: 174, RW: 174, ST: 182, CF: 181,
};

const HEIGHT_OVERRIDE: Record<string, number> = {
  messi10u: 170, messi16ec: 170,
  ronaldo16ec: 187, bale16ec: 185, benzema16ec: 185,
  ibra06u: 195, ibra16ec: 195,
  neuer16ec: 193,
  buffon06w: 192, buffon08e: 192, buffonleg: 192,
  klose10u: 184, klose06w: 184,
  cannavaro06w: 175, cannavaroleg: 175,
  puyol10u: 178, puyol08e: 178,
  muller10u: 186,
  zidane06w: 185, zidaneleg: 185,
  vieira06w: 192, vieira06u: 192, vieiraleg: 192,
  kante16ec: 168,
  pirlo06w: 177, pirlo08e: 177,
  iniesta10u: 171, iniesta08e: 171, iniesta16ec: 171,
  xavi10u: 170, xavi08e: 170,
  rooney06w: 180, rooney06u: 180,
  ronaldinho06w: 182, ronaldinho06u: 182,
  ronaldo06w: 183, ronaldo06u: 183,
  henry06w: 188, henry06u: 188, henryleg: 188,
  totti06w: 180, tottileg: 180,
  maldinileg: 186, nestaleg: 187,
  vanistelrooy08e: 188,
  toni08e: 193,
  lewandowski16ec: 185,
  suarez16ec: 182, suarez10u: 182,
  neymar16ec: 175,
  degea16ec: 192, casillas10u: 185, casillas08e: 185, cech06w: 196,
  pique10u: 194, ramos10u: 184, ramos08e: 184,
  boateng16ec: 192, hummels16ec: 191,
  modric16ec: 172, kroos16ec: 183,
  aguero10u: 173, villa10u: 175, villa08e: 175, torres08e: 186,
  schweini10u: 183, schweini08e: 183,
  robben10u: 180, robben08e: 180,
  sneijder10u: 170, sneijder08e: 170,
  vanpersie10u: 186, forlan10u: 180,
  etoo06u: 180, adriano06u: 189, sheva06u: 183, shevaleg: 183,
  nedved06u: 177, nedvedleg: 177,
  thuram06u: 185, cambiasso06u: 178,
  riquelme06u: 182,
  gerrard06w: 185, gerrard06u: 185, lampard06w: 184, lampard06u: 184,
  beckham06w: 183, beckham06u: 183, beckhamleg: 183,
  zanetti06u: 178, figoleg: 180, costaleg: 180,
  keaneleg: 178, cantonaleg: 188, giggsleg: 179, scholesleg: 170, owenleg: 173,
  sunji02: 183, fanzhiyi02: 183, litie02: 183, liwei02: 183,
  shaojiayi02: 186, yangchen02: 185, mamingyu02: 178, qihong02: 176,
  yugenwei02: 178, jiangjin02: 190, zhaojunzhe02: 179,
  xuyunlong02: 182, sunxiang02: 178, duwei02: 185,
};

export function heightFor(id: string, pos: Pos): number {
  const fixed = HEIGHT_OVERRIDE[id];
  if (fixed) return fixed;
  const h = stableHash(id);
  const jitter = ((h >> 5) % 7) - 3;
  return HEIGHT_BASE[pos] + jitter;
}

const TRAIT_OVERRIDES: Record<string, TraitId[]> = {
  ronaldo16ec: ['finishing', 'flair', 'dribble', 'header', 'outside'],
  messi16ec: ['finishing', 'playmaker', 'dribble', 'flair', 'outside'],
  messi10u: ['finishing', 'playmaker', 'dribble', 'flair'],
  bale16ec: ['dribble', 'outside', 'header', 'longshot'],
  benzema16ec: ['finishing', 'box', 'outside'],
  neuer16ec: ['penalty_save', 'leader'],
  buffon06w: ['penalty_save', 'leader'],
  buffon08e: ['penalty_save', 'leader'],
  buffonleg: ['penalty_save', 'leader'],
  ibra06u: ['header', 'flair', 'box'],
  ibra16ec: ['header', 'flair', 'box'],
  muller10u: ['finishing', 'outside', 'offside', 'box'],
  muller16ec: ['finishing', 'outside', 'offside', 'box'],
  klose10u: ['header', 'box'],
  klose06w: ['header', 'box'],
  lewandowski16ec: ['finishing', 'header', 'box'],
  suarez16ec: ['finishing', 'box', 'offside'],
  suarez10u: ['finishing', 'box'],
  neymar16ec: ['dribble', 'flair', 'finishing'],
  zidane06w: ['playmaker', 'flair', 'setpiece'],
  zidaneleg: ['playmaker', 'flair', 'setpiece'],
  ronaldinho06w: ['playmaker', 'flair', 'dribble', 'outside'],
  ronaldinho06u: ['playmaker', 'flair', 'dribble', 'outside'],
  xavi10u: ['playmaker', 'setpiece'],
  xavi08e: ['playmaker'],
  iniesta10u: ['playmaker', 'flair'],
  iniesta08e: ['playmaker', 'flair'],
  iniesta16ec: ['playmaker', 'flair'],
  pirlo06w: ['playmaker', 'longshot', 'setpiece'],
  pirlo08e: ['playmaker', 'longshot', 'setpiece'],
  schweini10u: ['playmaker', 'longshot'],
  schweini08e: ['playmaker'],
  modric16ec: ['playmaker', 'longshot'],
  kroos16ec: ['playmaker', 'longshot', 'setpiece'],
  ozil10u: ['playmaker', 'flair'],
  ozil16ec: ['playmaker', 'flair'],
  sneijder10u: ['playmaker', 'longshot', 'setpiece'],
  sneijder08e: ['playmaker', 'longshot'],
  kaka06w: ['playmaker', 'flair', 'finishing'],
  kaka06u: ['playmaker', 'flair', 'finishing'],
  totti06w: ['playmaker', 'setpiece', 'finishing'],
  tottileg: ['playmaker', 'setpiece', 'finishing'],
  gerrard06w: ['playmaker', 'longshot'],
  gerrard06u: ['playmaker', 'longshot'],
  lampard06w: ['longshot', 'box'],
  lampard06u: ['longshot', 'box'],
  beckham06w: ['setpiece', 'playmaker'],
  beckham06u: ['setpiece', 'playmaker'],
  beckhamleg: ['setpiece', 'playmaker'],
  figoleg: ['dribble', 'playmaker', 'finishing'],
  giggsleg: ['dribble', 'playmaker'],
  nedved06u: ['longshot', 'playmaker'],
  nedvedleg: ['longshot', 'playmaker'],
  robben10u: ['dribble', 'outside', 'finishing'],
  robben08e: ['dribble', 'outside', 'finishing'],
  henry06w: ['finishing', 'dribble', 'offside'],
  henry06u: ['finishing', 'dribble', 'offside'],
  henryleg: ['finishing', 'dribble', 'offside'],
  ronaldo06w: ['finishing', 'box', 'offside'],
  ronaldo06u: ['finishing', 'box', 'offside'],
  sheva06u: ['finishing', 'box', 'header'],
  shevaleg: ['finishing', 'box', 'header'],
  etoo06u: ['finishing', 'offside', 'dribble'],
  adriano06u: ['longshot', 'header', 'box'],
  vanpersie10u: ['finishing', 'outside', 'box'],
  villa10u: ['finishing', 'offside', 'box'],
  villa08e: ['finishing', 'offside', 'box'],
  torres08e: ['finishing', 'offside'],
  aguero10u: ['finishing', 'dribble', 'offside'],
  forlan10u: ['longshot', 'finishing'],
  rooney06w: ['finishing', 'longshot', 'leader'],
  rooney06u: ['finishing', 'longshot'],
  cantonaleg: ['finishing', 'flair', 'box'],
  owenleg: ['finishing', 'offside'],
  vanistelrooy08e: ['finishing', 'box', 'header'],
  toni08e: ['header', 'box'],
  puyol10u: ['leader', 'header'],
  puyol08e: ['leader', 'header'],
  ramos10u: ['leader', 'header'],
  ramos08e: ['leader', 'header', 'tackler'],
  pique10u: ['leader', 'header', 'playmaker'],
  cannavaro06w: ['leader', 'offside'],
  cannavaroleg: ['leader', 'offside'],
  maldinileg: ['leader', 'header'],
  nestaleg: ['leader'],
  thuram06u: ['leader'],
  boateng16ec: ['leader', 'header'],
  hummels16ec: ['leader', 'playmaker', 'header'],
  vieira06w: ['leader', 'tackler'],
  vieira06u: ['leader', 'tackler'],
  vieiraleg: ['leader', 'tackler'],
  keaneleg: ['leader', 'tackler'],
  kante16ec: ['tackler', 'playmaker'],
  cambiasso06u: ['tackler', 'leader'],
  zanetti06u: ['leader', 'tackler'],
  lahm06w: ['leader', 'playmaker'],
  lahm08e: ['leader', 'playmaker'],
  cech06w: ['penalty_save'],
  casillas10u: ['penalty_save', 'leader'],
  casillas08e: ['penalty_save', 'leader'],
  degea16ec: ['penalty_save'],
  jiangjin02: ['penalty_save'],
  fanzhiyi02: ['leader', 'header'],
  sunji02: ['dribble', 'leader'],
  litie02: ['tackler', 'leader'],
  liwei02: ['leader', 'header'],
  shaojiayi02: ['setpiece', 'playmaker'],
  yangchen02: ['finishing', 'offside'],
  mamingyu02: ['playmaker'],
  qihong02: ['playmaker', 'box'],
  yugenwei02: ['finishing', 'flair'],
  zhaojunzhe02: ['tackler'],
  xuyunlong02: ['leader', 'tackler'],
  duwei02: ['header'],
};

export function traitsFor(id: string, pos: Pos, ovr: number, height: number): TraitId[] {
  const fixed = TRAIT_OVERRIDES[id];
  if (fixed) return [...fixed];

  const h = stableHash(id);
  const bit = (n: number) => (h >> (n * 3)) % 10;
  const out: TraitId[] = [];
  const add = (t: TraitId) => {
    if (!out.includes(t) && out.length < 3) out.push(t);
  };

  if (pos === 'ST' || pos === 'CF') {
    if (ovr >= 82 || bit(0) < 4) add('finishing');
    if (bit(1) < 4) add('box');
    if (bit(2) < 3) add('offside');
    if (height >= 184 || bit(3) < 3) add('header');
    if (bit(4) < 2) add('outside');
    if (ovr >= 88 && bit(5) < 4) add('flair');
  } else if (pos === 'LW' || pos === 'RW' || pos === 'LM' || pos === 'RM') {
    if (bit(0) < 5) add('dribble');
    if (ovr >= 83 && bit(1) < 4) add('playmaker');
    if (bit(2) < 3) add('flair');
    if (bit(3) < 3) add('outside');
    if (bit(4) < 3) add('finishing');
    if (height >= 184 && bit(5) < 3) add('header');
  } else if (pos === 'CAM') {
    if (ovr >= 80) add('playmaker');
    if (bit(0) < 5) add('flair');
    if (bit(1) < 4) add('longshot');
    if (bit(2) < 3) add('outside');
    if (bit(3) < 3) add('box');
    if (bit(4) < 3) add('setpiece');
  } else if (pos === 'CM' || pos === 'CDM') {
    if (ovr >= 80 && bit(0) < 5) add('playmaker');
    if (bit(1) < 4) add('longshot');
    if (bit(2) < 3 && ovr >= 82) add('leader');
    if (bit(3) < 3) add('setpiece');
    if (pos === 'CDM' && bit(4) < 3) add('tackler');
    if (pos === 'CM' && bit(5) < 2) add('offside');
  } else if (pos === 'LB' || pos === 'RB') {
    if (bit(0) < 4) add('dribble');
    if (bit(1) < 3) add('leader');
    if (bit(2) < 2) add('tackler');
    if (bit(3) < 2) add('header');
  } else if (pos === 'CB') {
    if (ovr >= 84 || bit(0) < 5) add('leader');
    if (height >= 185 || bit(1) < 4) add('header');
    if (bit(2) < 2) add('tackler');
    if (bit(3) < 2) add('setpiece');
  } else if (pos === 'GK') {
    if (bit(0) < 5) add('penalty_save');
    if (bit(1) < 3) add('leader');
  }
  return out;
}
