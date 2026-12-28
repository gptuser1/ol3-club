import { existsSync } from 'node:fs';
import path from 'node:path';
import { openAndMigrate } from './db';
import { buildApp } from './app';
import { ensureSeed } from './services/club';
import { tickMarket } from './services/aiMarket';

const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? '0.0.0.0';

const handle = await openAndMigrate();
await ensureSeed(handle.db);
const staticDir = process.env.STATIC_DIR ?? path.resolve('dist');
const app = await buildApp({
  db: handle.db,
  dbKind: handle.kind,
  staticDir,
  serveStatic: existsSync(path.join(staticDir, 'index.html')),
});

// 定时市场 tick（价格回归 + AI 做市商/AI 经理行动）
const tickMs = Math.max(30_000, Number(process.env.MARKET_TICK_MS ?? 60_000));
const tickTimer = setInterval(() => {
  void tickMarket(handle.db).catch(err => app.log.warn({ err }, 'market tick failed'));
}, tickMs);
tickTimer.unref();

const shutdown = async (signal: string) => {
  app.log.info(`received ${signal}, shutting down`);
  try {
    await app.close();
  } finally {
    await handle.close();
    process.exit(0);
  }
};
process.on('SIGINT', () => { void shutdown('SIGINT'); });
process.on('SIGTERM', () => { void shutdown('SIGTERM'); });

try {
  const address = await app.listen({ port: PORT, host: HOST });
  app.log.info(`OL3 Club server ready at ${address} (db: ${handle.kind}, static: ${existsSync(path.join(staticDir, 'index.html'))})`);
  app.log.info('REST: /api/*  |  MCP: POST /mcp (Authorization: Bearer <token>)');
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
