export interface Migration {
  version: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    version: '0001_init',
    sql: `
CREATE TABLE IF NOT EXISTS clubs (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'human',
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS agents (
  id UUID PRIMARY KEY,
  club_id UUID NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  scopes TEXT[] NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_hint TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_agents_club ON agents(club_id);

CREATE TABLE IF NOT EXISTS listings (
  id UUID PRIMARY KEY,
  def_id TEXT NOT NULL,
  enh INTEGER NOT NULL DEFAULT 0,
  price BIGINT NOT NULL,
  bargain BOOLEAN NOT NULL DEFAULT FALSE,
  source TEXT NOT NULL DEFAULT 'system',
  seller_club_id UUID REFERENCES clubs(id) ON DELETE SET NULL,
  seller_name TEXT,
  card JSONB,
  status TEXT NOT NULL DEFAULT 'active',
  buyer_club_id UUID REFERENCES clubs(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sold_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_listings_status_source ON listings(status, source);
CREATE INDEX IF NOT EXISTS idx_listings_seller ON listings(seller_club_id);

CREATE TABLE IF NOT EXISTS matches (
  id UUID PRIMARY KEY,
  club_id UUID NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  mode TEXT NOT NULL,
  opponent TEXT NOT NULL,
  opponent_ovr INTEGER NOT NULL,
  home_goals INTEGER NOT NULL,
  away_goals INTEGER NOT NULL,
  outcome TEXT NOT NULL,
  reward BIGINT NOT NULL,
  seed BIGINT NOT NULL,
  detail JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_matches_club_created ON matches(club_id, created_at);

CREATE TABLE IF NOT EXISTS transactions (
  id UUID PRIMARY KEY,
  club_id UUID NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  amount BIGINT NOT NULL,
  balance_after BIGINT NOT NULL,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_transactions_club_created ON transactions(club_id, created_at);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  club_id UUID,
  agent_id UUID,
  action TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS kv_store (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`,
  },
  {
    version: '0002_market_state',
    sql: `
CREATE TABLE IF NOT EXISTS market_state (
  card_id TEXT PRIMARY KEY,
  mult REAL NOT NULL DEFAULT 1,
  demand INTEGER NOT NULL DEFAULT 50,
  trades_24h INTEGER NOT NULL DEFAULT 0,
  daily_delta REAL NOT NULL DEFAULT 0,
  last_tick TIMESTAMPTZ NOT NULL DEFAULT now()
);
`,
  },
];
