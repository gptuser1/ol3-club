import test from 'node:test';
import assert from 'node:assert/strict';
import { CARD_BY_ID, CARDS } from '../../src/game/data';
import {
  DEFAULT_BOARDS, FORMATIONS, FORMATION_IDS, boardById, defaultParticipation, isFormationId,
} from '../../src/game/tactics';
import type { FormationId } from '../../src/game/types';
import {
  analyzeSquad, newGameState, ovrOf, statsOf,
} from '../../src/game/engine';
import { buildNpcTeam, simulateTacticalMatch } from '../../src/game/match';
import type { MatchTeamInput } from '../../src/game/match';

function npc(formation: FormationId, boardId: string, target: number, seed: number, name = '队伍'): MatchTeamInput {
  return buildNpcTeam({
    name, targetOvr: target, formation, boardId, styleLabel: '',
  }, seed);
}

interface Tally {
  wins: number;
  draws: number;
  losses: number;
  gf: number;
  ga: number;
  xgFor: number;
  xgAgainst: number;
  shootouts: number;
  totalGoals: number;
}

function runSeries(home: MatchTeamInput, away: MatchTeamInput, n: number, mode: 'league' | 'cup' = 'league'): Tally {
  const t: Tally = {
    wins: 0, draws: 0, losses: 0, gf: 0, ga: 0, xgFor: 0, xgAgainst: 0, shootouts: 0, totalGoals: 0,
  };
  for (let i = 0; i < n; i++) {
    const r = simulateTacticalMatch(home, away, {
      mode, division: 2, cupRound: mode === 'cup' ? 3 : undefined, seed: 9000 + i * 7919,
    });
    if (r.outcome === 'win') t.wins += 1;
    else if (r.outcome === 'draw') t.draws += 1;
    else t.losses += 1;
    t.gf += r.homeGoals;
    t.ga += r.awayGoals;
    t.xgFor += r.stats.home.xG;
    t.xgAgainst += r.stats.away.xG;
    t.totalGoals += r.homeGoals + r.awayGoals;
    if (r.shootout) t.shootouts += 1;
  }
  return t;
}

test('阵型库：13 套阵型全部 11 人且槽位完整', () => {
  assert.ok(FORMATION_IDS.length >= 13);
  for (const id of FORMATION_IDS) {
    const f = FORMATIONS[id];
    assert.equal(f.slots.length, 11, `${id} 应有 11 个位置`);
    const ids = new Set(f.slots.map(s => s.id));
    assert.equal(ids.size, 11, `${id} 槽位 id 不能重复`);
    assert.equal(f.slots.filter(s => s.pos === 'GK').length, 1, `${id} 必须有一名门将`);
    const part = defaultParticipation(id);
    assert.equal(Object.keys(part).length, 11);
    assert.ok(isFormationId(id));
    for (const s of f.slots) {
      assert.ok(s.x >= 0 && s.x <= 100 && s.y >= 0 && s.y <= 100);
    }
  }
  for (const id of ['6121', '325', '235', '415', '4114', '424', '41212'] as FormationId[]) {
    assert.ok(FORMATIONS[id], `缺少阵型 ${id}`);
  }
  const parkBus = boardById(DEFAULT_BOARDS, 'parkbus');
  assert.ok(parkBus.mentality <= 15);
});

test('卡池：身高与隐藏特性数据完整（真实 FO3 卡池）', () => {
  assert.ok(CARDS.length >= 800, `卡池应有充足真实卡，实际 ${CARDS.length}`);
  for (const c of CARDS) {
    // 真实卡身高下限含 163（因西内），上限含 205 以上；0/越界视为抓取数据异常
    assert.ok(c.height >= 150 && c.height <= 215, `${c.id} 身高异常 ${c.height}`);
    assert.ok(Array.isArray(c.traits) && c.traits.length >= 0);
    assert.ok(c.club.length >= 0);
  }
  // 真实 FO3 卡：16EC C 罗 / 诺伊尔、16EC 梅西 应存在
  assert.ok(CARD_BY_ID.has('35020801'), '16EC C 罗缺失');
  assert.ok(CARD_BY_ID.has('35167495'), '16EC 诺伊尔缺失');
  assert.ok(CARD_BY_ID.has('35158023'), '16EC 梅西缺失');
  assert.ok(!CARD_BY_ID.has('klose10w'), '虚构卡不应存在');
});

test('初始存档：2017 巴萨首发 11 人完整、巴萨队套组合激活', () => {
  const state = newGameState('测试俱乐部');
  assert.equal(state.ep, 150000);
  assert.equal(state.formation, '433');
  const uids = Object.values(state.squad).filter((v): v is string => typeof v === 'string');
  assert.equal(uids.length, 11);
  assert.equal(new Set(uids).size, 11);
  const analysis = analyzeSquad(state);
  assert.equal(analysis.filled, 11);
  assert.ok(analysis.teamOvr >= 74, `初始总评 ${analysis.teamOvr}`);
  assert.equal(analysis.comboBonus, 1, '2017 巴萨队套组合应激活');
  const first = state.cards[0];
  assert.ok(ovrOf(first) === CARD_BY_ID.get(first.defId)!.ovr);
  assert.equal(Object.keys(statsOf(first)).length, 6);
});

test('比赛模拟：同种子结果完全可复现', () => {
  const home = npc('433', 'balanced', 80, 101, '主队');
  const away = npc('442', 'balanced', 80, 202, '客队');
  const a = simulateTacticalMatch(home, away, { mode: 'league', division: 2, seed: 123456 });
  const b = simulateTacticalMatch(home, away, { mode: 'league', division: 2, seed: 123456 });
  // createdAt 是实时时间戳（跨毫秒即不同），不影响确定性；比对时剔除
  const norm = (r: ReturnType<typeof simulateTacticalMatch>) => ({ ...r, createdAt: '' });
  assert.deepEqual(norm(a), norm(b));
  const c = simulateTacticalMatch(home, away, { mode: 'league', division: 2, seed: 123457 });
  assert.notEqual(`${a.homeGoals}-${a.awayGoals}-${a.events.length}`, `${c.homeGoals}-${c.awayGoals}-${c.events.length}`);
});

test('经理人战术：6121 摆大巴显著降低双方进球与失球', () => {
  const N = 220;
  const opp = npc('433', 'balanced', 80, 202, '均衡 433');
  const normal = runSeries(npc('442', 'balanced', 80, 101, '均衡 442'), opp, N);
  const bus = runSeries(npc('6121', 'parkbus', 80, 101, '摆大巴 6121'), opp, N);
  const normalGa = normal.ga / N;
  const busGa = bus.ga / N;
  const normalGoals = normal.totalGoals / N;
  const busGoals = bus.totalGoals / N;
  assert.ok(busGa < normalGa * 0.85, `大巴失球 ${busGa.toFixed(2)} 应明显低于均衡 ${normalGa.toFixed(2)}`);
  assert.ok(busGoals < normalGoals * 0.8, `大巴比赛总进球 ${busGoals.toFixed(2)} 应明显低于均衡 ${normalGoals.toFixed(2)}`);
  assert.ok(bus.gf / N < normal.gf / N, '摆大巴自身进攻应弱于均衡');
  assert.ok(bus.draws / N > 0.25, '摆大巴平局率应偏高');
});

test('经理人战术：全线压上提高进攻 xG 也提高被射 xG', () => {
  const N = 400;
  const baseHome = npc('442', 'balanced', 80, 101, '主队');
  const alloutHome = npc('442', 'allout', 80, 101, '主队');
  const away = npc('442', 'balanced', 80, 202, '客队');
  const base = runSeries(baseHome, away, N);
  const allout = runSeries(alloutHome, away, N);
  const dxgFor = (allout.xgFor - base.xgFor) / N;
  const dxgAgainst = (allout.xgAgainst - base.xgAgainst) / N;
  assert.ok(dxgFor > 0.12, `全线压上进攻 xG 增量过小: ${dxgFor.toFixed(2)}`);
  assert.ok(dxgAgainst > 0.06, `全线压上被射 xG 增量过小: ${dxgAgainst.toFixed(2)}`);
});

test('经理人战术：五前锋 325 压上压制均衡 433（低概率下不劣）', () => {
  const N = 320;
  const r = runSeries(npc('325', 'allout', 80, 101, '325'), npc('433', 'balanced', 80, 202, '433'), N);
  assert.ok(r.wins > r.losses, `325 胜 ${r.wins} 应多于负 ${r.losses}`);
  assert.ok(r.xgFor > r.xgAgainst * 1.02, '325 平均 xG 应高于对手');
});

test('强度与状态：高 OVR 队伍明显占优但并非必胜', () => {
  const N = 220;
  const strongHome = runSeries(npc('442', 'balanced', 88, 101, '强队'), npc('442', 'balanced', 78, 202, '弱队'), N);
  assert.ok(strongHome.wins / N > 0.55, `强队胜率 ${(strongHome.wins / N).toFixed(2)} 过低`);
  assert.ok(strongHome.losses / N > 0.03, '弱队不应完全无法取胜');
  const weakHome = runSeries(npc('442', 'balanced', 78, 101, '弱队'), npc('442', 'balanced', 88, 202, '强队'), N);
  assert.ok(weakHome.wins / N >= 0.03, '弱队主场也应有爆冷机会');
  assert.ok(weakHome.losses / N > 0.55, '弱队打强队应大概率落败');
});

test('杯赛：必须分出胜负，平局进入点球大战', () => {
  const home = npc('433', 'balanced', 80, 101);
  const away = npc('433', 'balanced', 80, 202);
  const t = runSeries(home, away, 120, 'cup');
  assert.equal(t.draws, 0);
  assert.ok(t.shootouts > 10, `应有相当数量点球大战，实际 ${t.shootouts}`);
  let sawShootout = false;
  for (let i = 0; i < 120; i++) {
    const r = simulateTacticalMatch(home, away, { mode: 'cup', division: 2, cupRound: 3, seed: 9000 + i * 7919 });
    assert.notEqual(r.outcome, 'draw');
    if (r.shootout) {
      sawShootout = true;
      assert.equal(r.homeGoals, r.awayGoals);
      assert.ok(r.shootout.home !== r.shootout.away);
    }
  }
  assert.ok(sawShootout);
});
