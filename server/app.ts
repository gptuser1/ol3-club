import { existsSync } from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import { resolveActor, requireScope, type Actor } from './auth';
import type { AppDb } from './db';
import { AppError } from './errors';
import { registerMcpRoutes } from './mcp';
import {
  createAgent, createAiClub, getBootstrap, getState, listAgents, listClubs,
  listTransactions, revokeAgent,
} from './services/club';
import {
  allocateGrowth, enhanceCard, fireStaff, hireStaff, openPack, renewContract,
} from './services/economy';
import {
  gmDeleteCard, gmGrantCard, gmGrantEp, gmMaxAllCards, gmSetMarketMult, gmSetSeason,
  gmUpdateCard,
} from './services/gm';
import {
  deleteBoard, setTactics, updateLineup, upsertBoard,
} from './services/lineup';
import {
  buyListing, cancelListing, listCard, listMarket, listMyListings, quickSell,
} from './services/market';
import { getMatch, listMatches, playMatch } from './services/match';

declare module 'fastify' {
  interface FastifyRequest {
    actor?: Actor;
  }
}

export interface AppDeps {
  db: AppDb;
  dbKind: 'pglite' | 'postgres';
  serveStatic?: boolean;
  staticDir?: string;
}

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const detail = result.error.issues
      .map(i => `${i.path.join('.') || 'body'}: ${i.message}`)
      .join('; ');
    throw new AppError(`参数错误：${detail}`, 400, 'invalid_input');
  }
  return result.data;
}

const scopeEnum = z.enum(['read', 'play', 'trade', 'admin']);

const boardSchema = z.object({
  id: z.string().optional(),
  name: z.string(),
  buildUpSpeed: z.number(),
  buildUpPass: z.number(),
  buildUpPos: z.enum(['tactical', 'free']),
  attackPass: z.number(),
  crossing: z.number(),
  shooting: z.number(),
  attackPos: z.enum(['tactical', 'free']),
  pressure: z.number(),
  aggression: z.number(),
  defGap: z.number(),
  backLine: z.enum(['free', 'offside']),
  mentality: z.number(),
});

const lineupSchema = z.object({
  formation: z.string().optional(),
  autoFill: z.boolean().optional(),
  squad: z.record(z.string(), z.string().nullable()).optional(),
});

const tacticsSchema = z.object({
  boardId: z.string().optional(),
  leadingBoardId: z.string().nullable().optional(),
  trailingBoardId: z.string().nullable().optional(),
  participation: z.record(z.string(), z.object({ att: z.number(), def: z.number() })).optional(),
});

function optionalNumber(value: string | undefined): number | undefined {
  if (value === undefined || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { db } = deps;
  const app = Fastify({
    logger: process.env.NODE_ENV === 'test'
      ? false
      : { level: process.env.LOG_LEVEL ?? 'info' },
    bodyLimit: 2 * 1024 * 1024,
  });

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.status).send({ error: { code: err.code, message: err.message } });
    }
    const maybe = err as { statusCode?: number; message?: string; code?: string };
    if (maybe.statusCode && maybe.statusCode >= 400 && maybe.statusCode < 500) {
      return reply.code(maybe.statusCode).send({
        error: { code: maybe.code ?? 'bad_request', message: maybe.message ?? '请求错误' },
      });
    }
    request.log.error(err);
    return reply.code(500).send({ error: { code: 'internal_error', message: '服务器内部错误' } });
  });

  const auth = async (request: FastifyRequest) => {
    request.actor = await resolveActor(db, request);
  };

  // ---------- 公共接口 ----------
  app.get('/api/health', async () => ({
    ok: true,
    db: deps.dbKind,
    time: new Date().toISOString(),
  }));

  app.get('/api/bootstrap', async () => getBootstrap(db));

  // ---------- 状态 ----------
  app.get('/api/state', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'read');
    return getState(db, request.actor!);
  });

  app.get('/api/clubs', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'read');
    return { clubs: await listClubs(db) };
  });

  app.get('/api/transactions', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'read');
    const q = request.query as { limit?: string };
    return { transactions: await listTransactions(db, request.actor!, optionalNumber(q.limit) ?? 30) };
  });

  // ---------- 阵容与战术 ----------
  app.post('/api/lineup', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'play');
    const body = parse(lineupSchema, request.body);
    return updateLineup(db, request.actor!, body);
  });

  app.post('/api/tactics', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'play');
    const body = parse(tacticsSchema, request.body);
    return setTactics(db, request.actor!, body);
  });

  app.post('/api/boards', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'play');
    const body = parse(boardSchema, request.body);
    return upsertBoard(db, request.actor!, body);
  });

  app.delete('/api/boards/:id', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'play');
    const { id } = request.params as { id: string };
    return deleteBoard(db, request.actor!, id);
  });

  // ---------- 市场 ----------
  app.get('/api/market', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'read');
    const q = request.query as Record<string, string | undefined>;
    const sort = ['newest', 'price_asc', 'price_desc', 'ovr_desc', 'value'].includes(q.sort ?? '')
      ? (q.sort as 'newest' | 'price_asc' | 'price_desc' | 'ovr_desc' | 'value')
      : undefined;
    return listMarket(db, {
      season: q.season || undefined,
      pos: q.pos || undefined,
      maxPrice: optionalNumber(q.maxPrice),
      minOvr: optionalNumber(q.minOvr),
      source: q.source || undefined,
      bargainOnly: q.bargain === '1' || q.bargain === 'true',
      q: q.q || undefined,
      sort,
      limit: optionalNumber(q.limit),
    });
  });

  app.get('/api/market/mine', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'read');
    return { items: await listMyListings(db, request.actor!) };
  });

  app.post('/api/market/buy', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'trade');
    const body = parse(z.object({ listingId: z.string().min(1) }), request.body);
    return buyListing(db, request.actor!, body);
  });

  app.post('/api/market/list', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'trade');
    const body = parse(z.object({ uid: z.string().min(1), price: z.number().positive() }), request.body);
    return listCard(db, request.actor!, body);
  });

  app.post('/api/market/cancel', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'trade');
    const body = parse(z.object({ listingId: z.string().min(1) }), request.body);
    return cancelListing(db, request.actor!, body);
  });

  app.post('/api/market/quick-sell', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'trade');
    const body = parse(z.object({ uid: z.string().min(1) }), request.body);
    return quickSell(db, request.actor!, body);
  });

  // ---------- 球探包 / 强化 ----------
  app.post('/api/packs/open', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'trade');
    const body = parse(z.object({ packId: z.string().min(1) }), request.body);
    return openPack(db, request.actor!, body);
  });

  app.post('/api/enhance', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'trade');
    const body = parse(z.object({ uid: z.string().min(1) }), request.body);
    return enhanceCard(db, request.actor!, body);
  });

  // ---------- 养成 ----------
  app.post('/api/growth', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'play');
    const body = parse(z.object({
      uid: z.string().min(1),
      stat: z.enum(['pace', 'shoot', 'pass', 'dribble', 'defend', 'physical']),
    }), request.body);
    return allocateGrowth(db, request.actor!, body);
  });

  app.post('/api/contract/renew', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'play');
    const body = parse(z.object({ uid: z.string().min(1) }), request.body);
    return renewContract(db, request.actor!, body);
  });

  app.post('/api/staff/hire', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'play');
    const body = parse(z.object({
      role: z.enum(['att', 'def', 'med']),
      stars: z.number().int().min(1).max(5),
    }), request.body);
    return hireStaff(db, request.actor!, body);
  });

  app.post('/api/staff/fire', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'play');
    const body = parse(z.object({ staffId: z.string().min(1) }), request.body);
    return fireStaff(db, request.actor!, body);
  });

  // ---------- 比赛 ----------
  app.post('/api/match/play', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'play');
    const body = parse(z.object({
      mode: z.enum(['league', 'cup']),
      boardId: z.string().optional(),
    }), request.body);
    return playMatch(db, request.actor!, body);
  });

  app.get('/api/matches', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'read');
    const q = request.query as { limit?: string };
    return { items: await listMatches(db, request.actor!, optionalNumber(q.limit) ?? 10) };
  });

  app.get('/api/matches/:id', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'read');
    const { id } = request.params as { id: string };
    return getMatch(db, request.actor!, id);
  });

  // ---------- Agent / AI 俱乐部 ----------
  app.get('/api/agents', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'admin');
    return { agents: await listAgents(db, request.actor!) };
  });

  app.post('/api/agents', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'admin');
    const body = parse(z.object({
      name: z.string().min(1).max(30),
      scopes: z.array(scopeEnum).min(1),
    }), request.body);
    return createAgent(db, request.actor!, body);
  });

  app.post('/api/agents/:id/revoke', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'admin');
    const { id } = request.params as { id: string };
    await revokeAgent(db, request.actor!, id);
    return { ok: true };
  });

  app.post('/api/ai-clubs', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'admin');
    const body = parse(z.object({
      name: z.string().min(1).max(24),
      managerName: z.string().max(30).optional(),
      scopes: z.array(scopeEnum).optional(),
    }), request.body);
    return createAiClub(db, request.actor!, body);
  });

  // ---------- GM（需 admin scope） ----------
  const gmCardPatchSchema = z.object({
    enh: z.number().optional(),
    level: z.number().optional(),
    exp: z.number().optional(),
    contract: z.number().optional(),
    growthPts: z.number().optional(),
    stamina: z.number().optional(),
    injury: z.number().optional(),
  });

  app.post('/api/gm/ep', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'admin');
    const body = parse(z.object({
      delta: z.number().optional(),
      set: z.number().optional(),
    }), request.body);
    return gmGrantEp(db, request.actor!, body);
  });

  app.post('/api/gm/cards', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'admin');
    const body = parse(gmCardPatchSchema.extend({
      defId: z.string().min(1),
      count: z.number().int().min(1).max(50).optional(),
    }), request.body);
    return gmGrantCard(db, request.actor!, body);
  });

  app.post('/api/gm/cards/update', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'admin');
    const body = parse(gmCardPatchSchema.extend({ uid: z.string().min(1) }), request.body);
    return gmUpdateCard(db, request.actor!, body);
  });

  app.post('/api/gm/cards/delete', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'admin');
    const body = parse(z.object({ uid: z.string().min(1) }), request.body);
    return gmDeleteCard(db, request.actor!, body);
  });

  app.post('/api/gm/cards/max-all', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'admin');
    const body = parse(gmCardPatchSchema, request.body ?? {});
    return gmMaxAllCards(db, request.actor!, body);
  });

  app.post('/api/gm/season', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'admin');
    const body = parse(z.object({
      division: z.number().int().min(1).max(5).optional(),
      points: z.number().min(0).max(999).optional(),
      wins: z.number().min(0).optional(),
      draws: z.number().min(0).optional(),
      losses: z.number().min(0).optional(),
      cupsWon: z.number().min(0).optional(),
      cupRound: z.number().int().min(0).max(3).optional(),
      cupActive: z.boolean().optional(),
    }), request.body);
    return gmSetSeason(db, request.actor!, body);
  });

  app.post('/api/gm/market/mult', { preHandler: [auth] }, async (request) => {
    requireScope(request.actor!, 'admin');
    const body = parse(z.object({
      defId: z.string().optional(),
      mult: z.number(),
    }), request.body);
    return gmSetMarketMult(db, request.actor!, body);
  });

  // ---------- MCP ----------
  registerMcpRoutes(app, db);

  // ---------- 静态前端 ----------
  const staticDir = deps.staticDir ?? process.env.STATIC_DIR ?? path.resolve('dist');
  const serveStatic = (deps.serveStatic ?? true) && existsSync(path.join(staticDir, 'index.html'));
  if (serveStatic) {
    await app.register(fastifyStatic, { root: staticDir, prefix: '/' });
  }
  app.setNotFoundHandler((request, reply) => {
    if (
      serveStatic && request.method === 'GET'
      && !request.url.startsWith('/api') && !request.url.startsWith('/mcp')
    ) {
      return reply.type('text/html').sendFile('index.html');
    }
    return reply.code(404).send({ error: { code: 'not_found', message: '接口不存在' } });
  });

  return app;
}
