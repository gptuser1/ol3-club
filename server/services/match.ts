import { randomInt, randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { MAX_LEVEL, analyzeSquad, divisionDef, expNeeded } from '../../src/game/engine';
import {
  buildNpcTeam, buildUserTeam, makeOpponentSpec, simulateTacticalMatch,
} from '../../src/game/match';
import type { MatchResult } from '../../src/game/types';
import type { Actor } from '../auth';
import type { AppDb } from '../db';
import { matches } from '../db/schema';
import { assert } from '../errors';
import { applyAchievements, type UnlockedAchievement } from './achievements';
import { tickMarket } from './aiMarket';
import { audit, lockClub, recordTxn, saveClub, withTx } from './common';

export interface PlayMatchOutput {
  matchId: string;
  result: MatchResult;
  promoted: boolean;
  promotionReward: number;
  division: number;
  cupActive: boolean;
  cupRound: number;
  rewards: UnlockedAchievement[];
  ep: number;
}

export async function playMatch(
  db: AppDb,
  actor: Actor,
  input: { mode: 'league' | 'cup'; boardId?: string },
): Promise<PlayMatchOutput> {
  assert(input.mode === 'league' || input.mode === 'cup', 'mode 只能是 league 或 cup', 400, 'invalid_mode');
  const output = await withTx(db, async (tx) => {
    const club = await lockClub(tx, actor.clubId);
    const state = club.data;
    const analysis = analyzeSquad(state);
    assert(
      analysis.filled >= 11,
      `首发不足 11 人（当前 ${analysis.filled} 人），请先调整阵容`,
      400,
      'lineup_incomplete',
    );

    const division = state.season.division;
    const season = state.season;
    let cupRound = 0;
    if (input.mode === 'cup') {
      if (season.cupActive) {
        cupRound = season.cupRound;
      } else {
        season.cupActive = true;
        season.cupRound = 0;
        cupRound = 0;
      }
    }

    const seed = randomInt(1, 2 ** 31 - 1);
    const spec = makeOpponentSpec(division, seed, input.mode, cupRound);
    const away = buildNpcTeam(spec, seed);
    const home = buildUserTeam(state);
    if (input.boardId) {
      const board = state.boards.find(b => b.id === input.boardId);
      assert(board, '战术板不存在', 404, 'board_not_found');
      home.board = board;
    }
    const result = simulateTacticalMatch(home, away, {
      mode: input.mode,
      division,
      cupRound: input.mode === 'cup' ? cupRound : undefined,
      seed,
    });
    const matchId = randomUUID();

    // 1. 奖金
    state.ep += result.reward;
    state.career.earned += result.reward;
    await recordTxn(tx, club.id, 'match', result.reward, state.ep, {
      matchId, mode: input.mode, opponent: result.opponent,
      score: `${result.homeGoals}-${result.awayGoals}`, outcome: result.outcome,
    });

    // 2. 赛季/杯赛进度
    season.played += 1;
    state.career.matches += 1;
    if (result.outcome === 'win') {
      season.wins += 1;
      state.career.wins += 1;
    } else if (result.outcome === 'draw') {
      season.draws += 1;
      state.career.draws += 1;
    } else {
      season.losses += 1;
      state.career.losses += 1;
    }

    let promoted = false;
    let promotionReward = 0;
    if (input.mode === 'league') {
      season.points += result.outcome === 'win' ? 3 : result.outcome === 'draw' ? 1 : 0;
      const def = divisionDef(division);
      if (season.points >= def.target) {
        promotionReward = def.rewardPromo;
        if (division < 5) {
          season.division = division + 1;
          state.career.bestDivision = Math.max(state.career.bestDivision, season.division);
          promoted = true;
        }
        season.points = 0;
        state.ep += promotionReward;
        state.career.earned += promotionReward;
        await recordTxn(tx, club.id, 'promotion', promotionReward, state.ep, {
          from: division, to: season.division, titleDefended: division >= 5,
        });
      }
    } else if (result.outcome === 'win') {
      if (cupRound >= 3) {
        season.cupsWon += 1;
        state.career.cupsWon += 1;
        season.cupActive = false;
        season.cupRound = 0;
      } else {
        season.cupRound = cupRound + 1;
      }
    } else {
      season.cupActive = false;
      season.cupRound = 0;
    }

    // 3. 球员合同/体力/伤病/经验
    const staffMed = analysis.staff.med;
    const byUid = new Map(state.cards.map(c => [c.uid, c]));
    const injuryMap = new Map(result.injuries.map(i => [i.uid, i.games]));
    const staminaMap = new Map(result.playerStamina.map(s => [s.uid, s.stamina]));
    const starterUids = new Set(analysis.entries.map(e => e.card.uid));

    for (const entry of analysis.entries) {
      const card = byUid.get(entry.card.uid);
      if (!card) continue;
      card.contract = Math.max(0, card.contract - 1);
      const post = staminaMap.get(card.uid) ?? card.stamina;
      card.stamina = Math.min(100, Math.round(post + 8 + staffMed * 2));
      const injured = injuryMap.get(card.uid);
      if (injured) card.injury = Math.max(card.injury, injured);
      else if (card.injury > 0) card.injury = Math.max(0, card.injury - 1);

      card.exp += result.expGain;
      while (card.level < MAX_LEVEL && card.exp >= expNeeded(card.level)) {
        card.exp -= expNeeded(card.level);
        card.level += 1;
        card.growthPts += 1;
      }
      if (card.level >= MAX_LEVEL) card.exp = 0;
    }
    for (const card of state.cards) {
      if (starterUids.has(card.uid)) continue;
      card.stamina = Math.min(100, card.stamina + 32 + staffMed * 4);
      if (card.injury > 0) card.injury = Math.max(0, card.injury - 1);
    }
    for (const s of state.staff) s.contract = Math.max(0, s.contract - 1);
    state.staff = state.staff.filter(s => s.contract > 0);

    state.lastMatch = result;
    const rewards = await applyAchievements(tx, club.id, state, actor.agentId);
    await saveClub(tx, club.id, state);
    await tx.insert(matches).values({
      id: matchId,
      clubId: club.id,
      mode: result.mode,
      opponent: result.opponent,
      opponentOvr: result.opponentOvr,
      homeGoals: result.homeGoals,
      awayGoals: result.awayGoals,
      outcome: result.outcome,
      reward: result.reward,
      seed: result.seed,
      detail: result,
    });
    await audit(tx, club.id, actor.agentId, 'match.play', {
      matchId, mode: result.mode, opponent: result.opponent,
      score: `${result.homeGoals}-${result.awayGoals}`, outcome: result.outcome, reward: result.reward,
    });

    return {
      matchId,
      result,
      promoted,
      promotionReward,
      division: season.division,
      cupActive: season.cupActive,
      cupRound: season.cupRound,
      rewards,
      ep: state.ep,
    };
  });
  // 每场赛后跑一次市场 tick：价格回归 + AI 经理/做市商行动
  await tickMarket(db);
  return output;
}

export interface MatchSummaryDto {
  id: string;
  mode: string;
  opponent: string;
  opponentOvr: number;
  homeGoals: number;
  awayGoals: number;
  outcome: string;
  reward: number;
  createdAt: string;
}

export async function listMatches(db: AppDb, actor: Actor, limit = 10): Promise<MatchSummaryDto[]> {
  const rows = await db
    .select({
      id: matches.id, mode: matches.mode, opponent: matches.opponent,
      opponentOvr: matches.opponentOvr, homeGoals: matches.homeGoals, awayGoals: matches.awayGoals,
      outcome: matches.outcome, reward: matches.reward, createdAt: matches.createdAt,
    })
    .from(matches)
    .where(eq(matches.clubId, actor.clubId))
    .orderBy(desc(matches.createdAt))
    .limit(Math.min(Math.max(limit, 1), 50));
  return rows.map(r => ({
    id: r.id,
    mode: r.mode,
    opponent: r.opponent,
    opponentOvr: r.opponentOvr,
    homeGoals: r.homeGoals,
    awayGoals: r.awayGoals,
    outcome: r.outcome,
    reward: Number(r.reward),
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function getMatch(
  db: AppDb, actor: Actor, matchId: string,
): Promise<{ id: string; createdAt: string; result: MatchResult }> {
  const rows = await db
    .select()
    .from(matches)
    .where(and(eq(matches.id, matchId), eq(matches.clubId, actor.clubId)))
    .limit(1);
  const row = rows[0];
  assert(row, '比赛记录不存在', 404, 'match_not_found');
  return { id: row.id, createdAt: row.createdAt.toISOString(), result: row.detail };
}

export async function getLastMatch(
  db: AppDb, actor: Actor,
): Promise<{ id: string; createdAt: string; result: MatchResult } | null> {
  const rows = await db
    .select()
    .from(matches)
    .where(eq(matches.clubId, actor.clubId))
    .orderBy(desc(matches.createdAt))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return { id: row.id, createdAt: row.createdAt.toISOString(), result: row.detail };
}
