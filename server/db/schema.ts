import {
  bigint, bigserial, boolean, index, integer, jsonb, pgTable, real, text, timestamp, uuid,
} from 'drizzle-orm/pg-core';
import type { GameState, MatchResult, OwnedCard } from '../../src/game/types';
import type { Scope } from '../scopes';

export const clubs = pgTable('clubs', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  kind: text('kind').notNull().default('human'),
  data: jsonb('data').$type<GameState>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const agents = pgTable('agents', {
  id: uuid('id').primaryKey(),
  clubId: uuid('club_id').notNull().references(() => clubs.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  scopes: text('scopes').array().$type<Scope[]>().notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  tokenHint: text('token_hint').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
});

export const listings = pgTable('listings', {
  id: uuid('id').primaryKey(),
  defId: text('def_id').notNull(),
  enh: integer('enh').notNull().default(0),
  price: bigint('price', { mode: 'number' }).notNull(),
  bargain: boolean('bargain').notNull().default(false),
  source: text('source').notNull().default('system'),
  sellerClubId: uuid('seller_club_id').references(() => clubs.id, { onDelete: 'set null' }),
  sellerName: text('seller_name'),
  card: jsonb('card').$type<OwnedCard | null>(),
  status: text('status').notNull().default('active'),
  buyerClubId: uuid('buyer_club_id').references(() => clubs.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  soldAt: timestamp('sold_at', { withTimezone: true }),
}, (t) => [
  index('idx_listings_status_source').on(t.status, t.source),
  index('idx_listings_seller').on(t.sellerClubId),
]);

export const matches = pgTable('matches', {
  id: uuid('id').primaryKey(),
  clubId: uuid('club_id').notNull().references(() => clubs.id, { onDelete: 'cascade' }),
  mode: text('mode').notNull(),
  opponent: text('opponent').notNull(),
  opponentOvr: integer('opponent_ovr').notNull(),
  homeGoals: integer('home_goals').notNull(),
  awayGoals: integer('away_goals').notNull(),
  outcome: text('outcome').notNull(),
  reward: bigint('reward', { mode: 'number' }).notNull(),
  seed: bigint('seed', { mode: 'number' }).notNull(),
  detail: jsonb('detail').$type<MatchResult>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('idx_matches_club_created').on(t.clubId, t.createdAt),
]);

export const transactions = pgTable('transactions', {
  id: uuid('id').primaryKey(),
  clubId: uuid('club_id').notNull().references(() => clubs.id, { onDelete: 'cascade' }),
  type: text('type').notNull(),
  amount: bigint('amount', { mode: 'number' }).notNull(),
  balanceAfter: bigint('balance_after', { mode: 'number' }).notNull(),
  meta: jsonb('meta').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('idx_transactions_club_created').on(t.clubId, t.createdAt),
]);

export const auditLogs = pgTable('audit_logs', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  clubId: uuid('club_id'),
  agentId: uuid('agent_id'),
  action: text('action').notNull(),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** 动态市场价格状态：mult=现价/基准身价，demand=AI 兴趣分，dailyDelta=今日累计涨跌 */
export const marketState = pgTable('market_state', {
  cardId: text('card_id').primaryKey(),
  mult: real('mult').notNull().default(1),
  demand: integer('demand').notNull().default(50),
  trades24h: integer('trades_24h').notNull().default(0),
  dailyDelta: real('daily_delta').notNull().default(0),
  lastTick: timestamp('last_tick', { withTimezone: true }).notNull().defaultNow(),
});

export const kvStore = pgTable('kv_store', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<unknown>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
