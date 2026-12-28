import { ACHIEVEMENTS } from '../../src/game/data';
import { defOf } from '../../src/game/engine';
import { FORMATIONS } from '../../src/game/tactics';
import type { GameState } from '../../src/game/types';
import { audit, recordTxn, type Queryable } from './common';

export interface UnlockedAchievement {
  id: string;
  name: string;
  desc: string;
  reward: number;
}

export function evaluateAchievements(state: GameState): UnlockedAchievement[] {
  const maxEnh = state.cards.reduce((m, c) => Math.max(m, c.enh), 0);
  const byUid = new Map(state.cards.map(c => [c.uid, c]));
  const clubCounts = new Map<string, number>();
  for (const slot of FORMATIONS[state.formation].slots) {
    const uid = state.squad[slot.id];
    const card = uid ? byUid.get(uid) : undefined;
    if (!card) continue;
    const def = defOf(card);
    clubCounts.set(def.club, (clubCounts.get(def.club) ?? 0) + 1);
  }
  const maxSameClub = Math.max(0, ...clubCounts.values());

  const metrics: Record<string, number> = {
    first_win: state.career.wins,
    wins_10: state.career.wins,
    enh_5: maxEnh,
    enh_8: maxEnh,
    packs_10: state.packsOpened,
    set_11: maxSameClub,
    division_2: state.season.division,
  };

  const unlocked: UnlockedAchievement[] = [];
  for (const def of ACHIEVEMENTS) {
    if (state.achievements[def.id] !== undefined) continue;
    const metric = metrics[def.id] ?? 0;
    if (metric >= def.target) {
      state.achievements[def.id] = metric;
      state.ep += def.reward;
      state.career.earned += def.reward;
      unlocked.push({ id: def.id, name: def.name, desc: def.desc, reward: def.reward });
    }
  }
  return unlocked;
}

export async function applyAchievements(
  tx: Queryable,
  clubId: string,
  state: GameState,
  agentId: string | null,
): Promise<UnlockedAchievement[]> {
  const unlocked = evaluateAchievements(state);
  for (const u of unlocked) {
    await recordTxn(tx, clubId, 'achievement', u.reward, state.ep, {
      achievementId: u.id,
      name: u.name,
    });
    await audit(tx, clubId, agentId, 'achievement.unlock', { id: u.id, reward: u.reward });
  }
  return unlocked;
}
