import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { AppDb } from './db';
import { agents } from './db/schema';
import { AppError } from './errors';
import type { Scope } from './scopes';

export interface Actor {
  agentId: string;
  clubId: string;
  name: string;
  scopes: Scope[];
  kind: string;
}

export interface AgentRow {
  id: string;
  clubId: string;
  name: string;
  scopes: Scope[];
  tokenHash: string;
  tokenHint: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function generateToken(): { token: string; hash: string; hint: string } {
  const token = `ol3_${randomBytes(24).toString('base64url')}`;
  return { token, hash: sha256(token), hint: `${token.slice(0, 10)}…${token.slice(-4)}` };
}

export function tokenLookupHash(token: string): string {
  return sha256(token);
}

export function safeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

export async function authenticateToken(db: AppDb, token: string): Promise<Actor | null> {
  if (!token.startsWith('ol3_')) return null;
  const hash = tokenLookupHash(token);
  const rows = await db
    .select({
      id: agents.id,
      clubId: agents.clubId,
      name: agents.name,
      scopes: agents.scopes,
    })
    .from(agents)
    .where(and(eq(agents.tokenHash, hash), isNull(agents.revokedAt)))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    agentId: row.id,
    clubId: row.clubId,
    name: row.name,
    scopes: row.scopes as Scope[],
    kind: 'agent',
  };
}

export function extractBearer(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (match) return match[1].trim();
  return null;
}

export async function resolveActor(db: AppDb, request: FastifyRequest): Promise<Actor> {
  const token = extractBearer(request);
  if (!token) throw new AppError('未提供 Authorization: Bearer <token>', 401, 'unauthorized');
  const actor = await authenticateToken(db, token);
  if (!actor) throw new AppError('Token 无效或已吊销', 401, 'unauthorized');
  return actor;
}

export function requireScope(actor: Actor, scope: Scope): void {
  if (!actor.scopes.includes(scope)) {
    throw new AppError(`缺少 ${scope} 权限（当前 scopes: ${actor.scopes.join(', ')}）`, 403, 'forbidden');
  }
}
