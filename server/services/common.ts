import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { GameState } from '../../src/game/types';
import type { AppDb } from '../db';
import { auditLogs, clubs, transactions } from '../db/schema';
import { assert } from '../errors';

export type Queryable = Pick<AppDb, 'select' | 'insert' | 'update' | 'delete' | 'execute'>;

export async function withTx<T>(db: AppDb, fn: (tx: Queryable) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => fn(tx as unknown as Queryable));
}

export interface ClubRow {
  id: string;
  name: string;
  kind: string;
  data: GameState;
  createdAt: Date;
  updatedAt: Date;
}

export async function getClub(tx: Queryable, clubId: string): Promise<ClubRow> {
  const rows = await tx.select().from(clubs).where(eq(clubs.id, clubId)).limit(1);
  const row = rows[0];
  assert(row, '俱乐部不存在', 404, 'club_not_found');
  return row as ClubRow;
}

export async function lockClub(tx: Queryable, clubId: string): Promise<ClubRow> {
  const rows = await tx.select().from(clubs).where(eq(clubs.id, clubId)).for('update');
  const row = rows[0];
  assert(row, '俱乐部不存在', 404, 'club_not_found');
  return row as ClubRow;
}

export async function saveClub(tx: Queryable, clubId: string, state: GameState): Promise<void> {
  await tx.update(clubs).set({ data: state, updatedAt: new Date() }).where(eq(clubs.id, clubId));
}

export async function recordTxn(
  tx: Queryable,
  clubId: string,
  type: string,
  amount: number,
  balanceAfter: number,
  meta: Record<string, unknown> = {},
): Promise<void> {
  await tx.insert(transactions).values({
    id: randomUUID(),
    clubId,
    type,
    amount: Math.round(amount),
    balanceAfter: Math.round(balanceAfter),
    meta,
  });
}

export async function audit(
  tx: Queryable,
  clubId: string | null,
  agentId: string | null,
  action: string,
  payload: Record<string, unknown> = {},
): Promise<void> {
  await tx.insert(auditLogs).values({
    clubId,
    agentId,
    action,
    payload,
  });
}
