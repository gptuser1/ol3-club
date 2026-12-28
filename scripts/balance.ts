import { buildNpcTeam, simulateTacticalMatch } from '../src/game/match';
import type { MatchTeamInput } from '../src/game/match';
import type { FormationId } from '../src/game/types';

function npc(name: string, formation: FormationId, boardId: string, target: number, seed: number): MatchTeamInput {
  return buildNpcTeam({ name, targetOvr: target, formation, boardId, styleLabel: '' }, seed);
}

interface Scenario {
  label: string;
  home: () => MatchTeamInput;
  away: () => MatchTeamInput;
}

const scenarios: Scenario[] = [
  {
    label: '均衡 433 vs 均衡 442（同强度 80）',
    home: () => npc('主队', '433', 'balanced', 80, 101),
    away: () => npc('客队', '442', 'balanced', 80, 202),
  },
  {
    label: '摆大巴 6121 vs 均衡 433（同强度 80）',
    home: () => npc('大巴', '6121', 'parkbus', 80, 101),
    away: () => npc('均衡', '433', 'balanced', 80, 202),
  },
  {
    label: '均衡 433 vs 摆大巴 6121（同强度 80）',
    home: () => npc('均衡', '433', 'balanced', 80, 101),
    away: () => npc('大巴', '6121', 'parkbus', 80, 202),
  },
  {
    label: '5前锋 325 全攻 vs 均衡 433（同强度 80）',
    home: () => npc('325', '325', 'allout', 80, 101),
    away: () => npc('433', '433', 'balanced', 80, 202),
  },
  {
    label: '5前锋 325 全攻 vs 摆大巴 6121（同强度 80）',
    home: () => npc('325', '325', 'allout', 80, 101),
    away: () => npc('大巴', '6121', 'parkbus', 80, 202),
  },
  {
    label: '防反 424 vs 全线压上 4114（同强度 80）',
    home: () => npc('防反', '424', 'counter', 80, 101),
    away: () => npc('压上', '4114', 'allout', 80, 202),
  },
  {
    label: '强队 88 vs 弱队 78（同 442 均衡）',
    home: () => npc('强队', '442', 'balanced', 88, 101),
    away: () => npc('弱队', '442', 'balanced', 78, 202),
  },
  {
    label: '弱队 78 vs 强队 88（同 442 均衡）',
    home: () => npc('弱队', '442', 'balanced', 78, 101),
    away: () => npc('强队', '442', 'balanced', 88, 202),
  },
];

const N = 400;
for (const sc of scenarios) {
  const home = sc.home();
  const away = sc.away();
  let w = 0, d = 0, l = 0;
  let gf = 0, ga = 0, xgH = 0, xgA = 0, shots = 0, corners = 0, fouls = 0, yellow = 0, red = 0, injuries = 0;
  let shootouts = 0;
  for (let i = 0; i < N; i++) {
    const r = simulateTacticalMatch(home, away, { mode: 'league', division: 2, seed: 1000 + i * 7919 });
    if (r.outcome === 'win') w++; else if (r.outcome === 'draw') d++; else l++;
    gf += r.homeGoals; ga += r.awayGoals;
    xgH += r.stats.home.xG; xgA += r.stats.away.xG;
    shots += r.stats.home.shots; corners += r.stats.home.corners;
    fouls += r.stats.home.fouls; yellow += r.stats.home.yellow; red += r.stats.home.red;
    injuries += r.injuries.length;
    if (r.shootout) shootouts++;
  }
  const f = (n: number) => (n / N).toFixed(2);
  console.log(`\n${sc.label}`);
  console.log(`  OVR ${home.analysis.teamOvr} vs ${away.analysis.teamOvr} | W/D/L ${(w / N * 100).toFixed(0)}/${(d / N * 100).toFixed(0)}/${(l / N * 100).toFixed(0)}`);
  console.log(`  进球 ${f(gf)}-${f(ga)} | xG ${f(xgH)}-${f(xgA)} | 射门 ${f(shots)} | 角球 ${f(corners)}`);
  console.log(`  犯规 ${f(fouls)} 黄 ${f(yellow)} 红 ${f(red)} 伤 ${f(injuries)} 点球战 ${shootouts}`);
}

// 杯赛点球战测试
let sw = 0, sl = 0, sdraw = 0;
const cupHome = scenarios[2].home();
const cupAway = scenarios[2].away();
for (let i = 0; i < N; i++) {
  const r = simulateTacticalMatch(cupHome, cupAway, { mode: 'cup', division: 2, cupRound: 3, seed: 5000 + i * 104729 });
  if (!r.shootout) sdraw++;
  else if (r.outcome === 'win') sw++; else sl++;
  if (r.cupWon) sl += 0;
}
console.log(`\n杯赛决赛（均衡 vs 大巴）：点球战 ${sw + sl} 场，其中点球赢 ${sw} 输 ${sl}，90分钟分出胜负 ${sdraw}`);
