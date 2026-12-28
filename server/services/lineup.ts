import { randomUUID } from 'node:crypto';
import { analyzeSquad, bestSquadFor } from '../../src/game/engine';
import {
  DEFAULT_BOARD_IDS, FORMATIONS, boardById, clamp01to100, defaultParticipation, isFormationId,
} from '../../src/game/tactics';
import type {
  FormationId, SlotParticipation, TacticBoard, TacticSetup,
} from '../../src/game/types';
import type { Actor } from '../auth';
import type { AppDb } from '../db';
import { assert } from '../errors';
import { audit, lockClub, saveClub, withTx } from './common';

export interface UpdateLineupInput {
  formation?: string;
  autoFill?: boolean;
  squad?: Record<string, string | null>;
}

export interface LineupResult {
  formation: FormationId;
  squad: Record<string, string | null>;
  analysis: ReturnType<typeof analyzeSquad>;
}

export async function updateLineup(
  db: AppDb, actor: Actor, input: UpdateLineupInput,
): Promise<LineupResult> {
  return withTx(db, async (tx) => {
    const club = await lockClub(tx, actor.clubId);
    const state = club.data;

    if (input.formation !== undefined) {
      assert(isFormationId(input.formation), `无效阵型：${input.formation}`, 400, 'invalid_formation');
      const newFormation = input.formation;
      if (newFormation !== state.formation) {
        const validUids = new Set(state.cards.map(c => c.uid));
        const currentStarters = new Set(
          Object.values(state.squad).filter((v): v is string => typeof v === 'string' && validUids.has(v)),
        );
        const { squad } = bestSquadFor(state.cards, newFormation, currentStarters);
        state.formation = newFormation;
        state.squad = squad;
        const defaults = defaultParticipation(newFormation);
        const nextPart: Record<string, SlotParticipation> = {};
        for (const slot of FORMATIONS[newFormation].slots) {
          nextPart[slot.id] = state.tactics.participation[slot.id] ?? defaults[slot.id];
        }
        state.tactics.participation = nextPart;
      }
    }

    const slotList = FORMATIONS[state.formation].slots;
    const validUids = new Set(state.cards.map(c => c.uid));

    if (input.squad) {
      const slotIds = new Set(slotList.map(s => s.id));
      const assigned = new Set<string>();
      for (const [slotId, uid] of Object.entries(input.squad)) {
        assert(slotIds.has(slotId), `当前阵型没有位置 ${slotId}`, 400, 'invalid_slot');
        if (uid !== null) {
          assert(typeof uid === 'string' && validUids.has(uid), '球员卡不在本俱乐部', 400, 'card_not_found');
          assert(!assigned.has(uid), '同一名球员不能占据多个位置', 400, 'duplicate_card');
          assigned.add(uid);
        }
      }
      const next: Record<string, string | null> = {};
      const taken = new Set<string>();
      for (const slot of slotList) {
        if (Object.prototype.hasOwnProperty.call(input.squad, slot.id)) {
          const uid = input.squad[slot.id];
          next[slot.id] = uid ?? null;
          if (uid) taken.add(uid);
        }
      }
      for (const slot of slotList) {
        if (Object.prototype.hasOwnProperty.call(next, slot.id)) continue;
        const uid = state.squad[slot.id];
        if (uid && validUids.has(uid) && !taken.has(uid)) {
          next[slot.id] = uid;
          taken.add(uid);
        } else {
          next[slot.id] = null;
        }
      }
      state.squad = next;
    }

    if (input.autoFill) {
      const valid = new Set(state.cards.map(c => c.uid));
      const keep = new Set(
        Object.values(state.squad).filter((v): v is string => typeof v === 'string' && valid.has(v)),
      );
      const { squad } = bestSquadFor(state.cards, state.formation, keep);
      state.squad = squad;
    }

    await saveClub(tx, club.id, state);
    await audit(tx, club.id, actor.agentId, 'lineup.update', {
      formation: state.formation,
      filled: Object.values(state.squad).filter(Boolean).length,
      autoFill: Boolean(input.autoFill),
    });
    return {
      formation: state.formation,
      squad: state.squad,
      analysis: analyzeSquad(state),
    };
  });
}

export interface SetTacticsInput {
  boardId?: string;
  leadingBoardId?: string | null;
  trailingBoardId?: string | null;
  participation?: Record<string, { att: number; def: number }>;
}

export interface TacticsResult {
  tactics: TacticSetup;
  activeBoard: TacticBoard;
  analysis: ReturnType<typeof analyzeSquad>;
}

function cleanParticipation(p: { att: number; def: number }): SlotParticipation {
  const att = Math.round(p.att);
  const def = Math.round(p.def);
  assert(Number.isFinite(att) && att >= 0 && att <= 3, '进攻参与度必须是 0-3 的整数');
  assert(Number.isFinite(def) && def >= 0 && def <= 3, '防守参与度必须是 0-3 的整数');
  return { att, def };
}

export async function setTactics(
  db: AppDb, actor: Actor, input: SetTacticsInput,
): Promise<TacticsResult> {
  return withTx(db, async (tx) => {
    const club = await lockClub(tx, actor.clubId);
    const state = club.data;
    const boardIds = new Set(state.boards.map(b => b.id));

    if (input.boardId !== undefined) {
      assert(boardIds.has(input.boardId), '战术板不存在', 404, 'board_not_found');
      state.tactics.boardId = input.boardId;
    }
    if (input.leadingBoardId !== undefined) {
      assert(
        input.leadingBoardId === null || boardIds.has(input.leadingBoardId),
        '领先战术板不存在', 404, 'board_not_found',
      );
      state.tactics.leadingBoardId = input.leadingBoardId;
    }
    if (input.trailingBoardId !== undefined) {
      assert(
        input.trailingBoardId === null || boardIds.has(input.trailingBoardId),
        '落后战术板不存在', 404, 'board_not_found',
      );
      state.tactics.trailingBoardId = input.trailingBoardId;
    }
    if (input.participation) {
      const slotIds = new Set(FORMATIONS[state.formation].slots.map(s => s.id));
      for (const [slotId, value] of Object.entries(input.participation)) {
        assert(slotIds.has(slotId), `当前阵型没有位置 ${slotId}`, 400, 'invalid_slot');
        state.tactics.participation[slotId] = cleanParticipation(value);
      }
    }
    await saveClub(tx, club.id, state);
    await audit(tx, club.id, actor.agentId, 'tactics.update', {
      boardId: state.tactics.boardId,
      leadingBoardId: state.tactics.leadingBoardId,
      trailingBoardId: state.tactics.trailingBoardId,
    });
    return {
      tactics: state.tactics,
      activeBoard: boardById(state.boards, state.tactics.boardId),
      analysis: analyzeSquad(state),
    };
  });
}

export interface BoardInput {
  id?: string;
  name: string;
  buildUpSpeed: number;
  buildUpPass: number;
  buildUpPos: 'tactical' | 'free';
  attackPass: number;
  crossing: number;
  shooting: number;
  attackPos: 'tactical' | 'free';
  pressure: number;
  aggression: number;
  defGap: number;
  backLine: 'free' | 'offside';
  mentality: number;
}

export async function upsertBoard(
  db: AppDb, actor: Actor, input: BoardInput,
): Promise<{ board: TacticBoard; created: boolean }> {
  const name = input.name.trim().slice(0, 16);
  assert(name.length >= 1, '战术板名称不能为空');
  assert(input.buildUpPos === 'tactical' || input.buildUpPos === 'free', '无效的展开站位');
  assert(input.attackPos === 'tactical' || input.attackPos === 'free', '无效的进攻站位');
  assert(input.backLine === 'free' || input.backLine === 'offside', '无效的后防线设置');
  const board: TacticBoard = {
    id: input.id ?? randomUUID(),
    name,
    buildUpSpeed: clamp01to100(input.buildUpSpeed),
    buildUpPass: clamp01to100(input.buildUpPass),
    buildUpPos: input.buildUpPos,
    attackPass: clamp01to100(input.attackPass),
    crossing: clamp01to100(input.crossing),
    shooting: clamp01to100(input.shooting),
    attackPos: input.attackPos,
    pressure: clamp01to100(input.pressure),
    aggression: clamp01to100(input.aggression),
    defGap: clamp01to100(input.defGap),
    backLine: input.backLine,
    mentality: clamp01to100(input.mentality),
  };
  return withTx(db, async (tx) => {
    const club = await lockClub(tx, actor.clubId);
    const state = club.data;
    const idx = state.boards.findIndex(b => b.id === board.id);
    let created = false;
    if (idx >= 0) {
      assert(!DEFAULT_BOARD_IDS.includes(board.id), '默认战术板不可覆盖，请另存为新战术板', 400, 'default_board');
      state.boards[idx] = board;
    } else {
      assert(state.boards.length < 12, '最多保存 12 套战术板', 400, 'too_many_boards');
      state.boards.push(board);
      created = true;
    }
    await saveClub(tx, club.id, state);
    await audit(tx, club.id, actor.agentId, 'board.upsert', { boardId: board.id, name: board.name, created });
    return { board, created };
  });
}

export async function deleteBoard(db: AppDb, actor: Actor, boardId: string): Promise<{ boardId: string }> {
  assert(!DEFAULT_BOARD_IDS.includes(boardId), '默认战术板不可删除', 400, 'default_board');
  return withTx(db, async (tx) => {
    const club = await lockClub(tx, actor.clubId);
    const state = club.data;
    const idx = state.boards.findIndex(b => b.id === boardId);
    assert(idx >= 0, '战术板不存在', 404, 'board_not_found');
    assert(state.tactics.boardId !== boardId, '当前正在使用该战术板，不能删除', 400, 'board_in_use');
    assert(state.tactics.leadingBoardId !== boardId, '该战术板被设为领先策略，不能删除', 400, 'board_in_use');
    assert(state.tactics.trailingBoardId !== boardId, '该战术板被设为落后策略，不能删除', 400, 'board_in_use');
    state.boards.splice(idx, 1);
    await saveClub(tx, club.id, state);
    await audit(tx, club.id, actor.agentId, 'board.delete', { boardId });
    return { boardId };
  });
}
