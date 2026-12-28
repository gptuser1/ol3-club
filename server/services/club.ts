import { randomUUID } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import {
  CUP_ROUND_NAMES, DIVISIONS, PACKS, analyzeSquad, cupRoundName, divisionDef, newGameState,
} from '../../src/game/engine';
import type { GameState } from '../../src/game/types';
import { generateToken, type Actor } from '../auth';
import type { AppDb } from '../db';
import { agents, clubs, kvStore, transactions } from '../db/schema';
import { AppError, assert } from '../errors';
import { ALL_SCOPES, isScope, type Scope } from '../scopes';
import { audit, getClub, withTx, type Queryable } from './common';
import { ensureMarket } from './market';
import { seedMarketPrices } from './marketState';

export interface PublicClubSummary {
  id: string;
  name: string;
  kind: string;
  division: number;
  divisionName: string;
  ep: number;
  matches: number;
  wins: number;
  cupsWon: number;
}

export async function ensureSeed(db: AppDb): Promise<void> {
  const existing = await db.select().from(kvStore).where(eq(kvStore.key, 'owner_token')).limit(1);
  if (existing.length) return;

  const clubId = randomUUID();
  const state = newGameState('我的俱乐部');
  state.season.division = 1;
  const { token, hash, hint } = generateToken();
  const agentId = randomUUID();

  await withTx(db, async (tx) => {
    // 再检查一次，避免并发首次启动重复创建
    const again = await tx.select().from(kvStore).where(eq(kvStore.key, 'owner_token')).limit(1);
    if (again.length) return;
    await tx.insert(clubs).values({
      id: clubId,
      name: state.name,
      kind: 'human',
      data: state,
    });
    await tx.insert(agents).values({
      id: agentId,
      clubId,
      name: '俱乐部主人',
      scopes: [...ALL_SCOPES],
      tokenHash: hash,
      tokenHint: hint,
    });
    await tx.insert(kvStore).values({
      key: 'owner_token',
      value: { token, clubId, agentId },
    });
    await audit(tx, clubId, null, 'club.bootstrap', { name: state.name });
  });
  await seedMarketPrices(db);
  await ensureMarket(db);
}

export async function getBootstrap(db: AppDb): Promise<{
  token: string;
  clubId: string;
  mcpPath: string;
  wsPath: string;
}> {
  await ensureSeed(db);
  const rows = await db.select().from(kvStore).where(eq(kvStore.key, 'owner_token')).limit(1);
  const value = rows[0]?.value as { token: string; clubId: string } | undefined;
  assert(value?.token, '初始化存档失败', 500, 'bootstrap_failed');
  return {
    token: value.token,
    clubId: value.clubId,
    mcpPath: '/mcp',
    wsPath: '/ws',
  };
}

export interface StateResponse {
  club: { id: string; name: string; kind: string };
  state: GameState;
  analysis: ReturnType<typeof analyzeSquad>;
  meta: {
    divisions: typeof DIVISIONS;
    packs: typeof PACKS;
    cupRoundNames: string[];
    cupRoundName: string;
    division: ReturnType<typeof divisionDef>;
  };
}

export async function getState(db: AppDb, actor: Actor): Promise<StateResponse> {
  const club = await getClub(db, actor.clubId);
  const state = club.data;
  const meta = {
    divisions: DIVISIONS,
    packs: PACKS,
    cupRoundNames: CUP_ROUND_NAMES,
    cupRoundName: cupRoundName(state.season.cupRound),
    division: divisionDef(state.season.division),
  };
  return {
    club: { id: club.id, name: club.name, kind: club.kind },
    state,
    analysis: analyzeSquad(state),
    meta,
  };
}

export async function listClubs(db: AppDb): Promise<PublicClubSummary[]> {
  const rows = await db.select().from(clubs).orderBy(desc(clubs.updatedAt)).limit(50);
  return rows.map(row => {
    const state = row.data;
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      division: state.season.division,
      divisionName: divisionDef(state.season.division).name,
      ep: state.ep,
      matches: state.career.matches,
      wins: state.career.wins,
      cupsWon: state.career.cupsWon,
    };
  });
}

export interface AgentDto {
  id: string;
  clubId: string;
  name: string;
  scopes: Scope[];
  tokenHint: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  isSelf: boolean;
}

function toAgentDto(row: typeof agents.$inferSelect, selfId: string): AgentDto {
  return {
    id: row.id,
    clubId: row.clubId,
    name: row.name,
    scopes: row.scopes as Scope[],
    tokenHint: row.tokenHint,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    isSelf: row.id === selfId,
  };
}

export async function listAgents(db: AppDb, actor: Actor): Promise<AgentDto[]> {
  const rows = await db.select().from(agents).where(eq(agents.clubId, actor.clubId)).orderBy(agents.createdAt);
  return rows.map(r => toAgentDto(r, actor.agentId));
}

export async function createAgent(
  db: AppDb,
  actor: Actor,
  input: { name: string; scopes: Scope[] },
): Promise<{ agent: AgentDto; token: string }> {
  const name = input.name.trim();
  assert(name.length >= 1 && name.length <= 30, 'Agent 名称长度需在 1-30 之间');
  const scopes = [...new Set(input.scopes)];
  assert(scopes.length > 0, '至少需要一个 scope');
  assert(scopes.every(isScope), '存在无效 scope');
  const { token, hash, hint } = generateToken();
  const id = randomUUID();
  await withTx(db, async (tx) => {
    const row = {
      id,
      clubId: actor.clubId,
      name,
      scopes,
      tokenHash: hash,
      tokenHint: hint,
      createdAt: new Date(),
      lastUsedAt: null,
      revokedAt: null,
    };
    await tx.insert(agents).values(row);
    await audit(tx, actor.clubId, actor.agentId, 'agent.create', { agentId: id, name, scopes });
    return row;
  });
  return {
    token,
    agent: {
      id,
      clubId: actor.clubId,
      name,
      scopes,
      tokenHint: hint,
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
      revokedAt: null,
      isSelf: false,
    },
  };
}

export async function revokeAgent(db: AppDb, actor: Actor, agentId: string): Promise<void> {
  assert(agentId !== actor.agentId, '不能吊销当前正在使用的 Token', 400, 'cannot_revoke_self');
  await withTx(db, async (tx) => {
    const rows = await tx.select().from(agents).where(eq(agents.id, agentId)).for('update');
    const row = rows[0];
    assert(row && row.clubId === actor.clubId, 'Agent 不存在', 404, 'agent_not_found');
    await tx.update(agents).set({ revokedAt: new Date() }).where(eq(agents.id, agentId));
    await audit(tx, actor.clubId, actor.agentId, 'agent.revoke', { agentId });
  });
}

export async function createAiClub(
  db: AppDb,
  actor: Actor,
  input: { name: string; managerName?: string; scopes?: Scope[] },
): Promise<{ club: { id: string; name: string }; agent: { id: string; name: string; scopes: Scope[] }; token: string }> {
  const name = input.name.trim();
  assert(name.length >= 1 && name.length <= 24, '俱乐部名称长度需在 1-24 之间');
  const wanted = input.scopes && input.scopes.length ? [...new Set(input.scopes)] : (['read', 'play', 'trade'] as Scope[]);
  assert(wanted.every(isScope), '存在无效 scope');
  const clubId = randomUUID();
  const agentId = randomUUID();
  const agentName = (input.managerName ?? `${name}主帅`).trim().slice(0, 30);
  const state = newGameState(name);
  const { token, hash, hint } = generateToken();

  await withTx(db, async (tx) => {
    await tx.insert(clubs).values({ id: clubId, name, kind: 'ai', data: state });
    await tx.insert(agents).values({
      id: agentId,
      clubId,
      name: agentName,
      scopes: wanted,
      tokenHash: hash,
      tokenHint: hint,
    });
    await audit(tx, actor.clubId, actor.agentId, 'ai_club.create', { clubId, name, agentId, scopes: wanted });
  });

  return {
    club: { id: clubId, name },
    agent: { id: agentId, name: agentName, scopes: wanted },
    token,
  };
}

export interface TransactionDto {
  id: string;
  type: string;
  amount: number;
  balanceAfter: number;
  meta: Record<string, unknown>;
  createdAt: string;
}

export async function listTransactions(db: AppDb, actor: Actor, limit = 30): Promise<TransactionDto[]> {
  const rows = await db
    .select()
    .from(transactions)
    .where(eq(transactions.clubId, actor.clubId))
    .orderBy(desc(transactions.createdAt))
    .limit(Math.min(Math.max(limit, 1), 100));
  return rows.map(r => ({
    id: r.id,
    type: r.type,
    amount: Number(r.amount),
    balanceAfter: Number(r.balanceAfter),
    meta: r.meta,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function getOwnerTokenRow(tx: Queryable): Promise<{ token: string; clubId: string } | null> {
  const rows = await tx.select().from(kvStore).where(eq(kvStore.key, 'owner_token')).limit(1);
  const value = rows[0]?.value as { token: string; clubId: string } | undefined;
  if (!value?.token) return null;
  return value;
}

export { AppError };
