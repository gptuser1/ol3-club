import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import pg from 'pg';
import * as schema from './schema';
import { MIGRATIONS } from './migrations';

export type AppDb = NodePgDatabase<typeof schema>;

export interface DbHandle {
  kind: 'pglite' | 'postgres';
  db: AppDb;
  query(sql: string): Promise<Record<string, unknown>[]>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

export async function openDb(): Promise<DbHandle> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const pool = new pg.Pool({ connectionString: url, max: 10 });
    const db = drizzlePg(pool, { schema }) as unknown as AppDb;
    return {
      kind: 'postgres',
      db,
      async query(sql: string) {
        const res = await pool.query(sql);
        return res.rows as Record<string, unknown>[];
      },
      async exec(sql: string) {
        await pool.query(sql);
      },
      async close() {
        await pool.end();
      },
    };
  }

  const dir = process.env.PGLITE_DIR ?? 'server/.data/pg';
  let client: PGlite;
  if (dir === 'memory://') {
    client = new PGlite();
  } else {
    const abs = path.resolve(dir);
    mkdirSync(abs, { recursive: true });
    client = new PGlite(abs);
  }
  const db = drizzlePglite(client, { schema }) as unknown as AppDb;
  return {
    kind: 'pglite',
    db,
    async query(sql: string) {
      const res = await client.query<Record<string, unknown>>(sql);
      return res.rows;
    },
    async exec(sql: string) {
      await client.exec(sql);
    },
    async close() {
      await client.close();
    },
  };
}

export async function runMigrations(handle: DbHandle): Promise<void> {
  await handle.exec(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );`,
  );
  const rows = await handle.query('SELECT version FROM schema_migrations');
  const applied = new Set(rows.map(r => String(r.version)));
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    await handle.exec(migration.sql);
    await handle.query(`INSERT INTO schema_migrations(version) VALUES ('${migration.version}')`);
  }
}

export async function openAndMigrate(): Promise<DbHandle> {
  const handle = await openDb();
  await runMigrations(handle);
  return handle;
}
