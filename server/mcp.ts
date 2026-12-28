import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ENHANCE_RATES, PACKS, defOf, expNeeded, ovrOf } from '../src/game/engine';
import { FORMATIONS, fitPenalty } from '../src/game/tactics';
import type { AppDb } from './db';
import { AppError } from './errors';
import { resolveActor, type Actor } from './auth';
import type { Scope } from './scopes';
import { getState, type StateResponse } from './services/club';
import {
  buyListing, cancelListing, listCard, listMarket, quickSell,
} from './services/market';
import { openPack, enhanceCard, allocateGrowth, renewContract, hireStaff, fireStaff } from './services/economy';
import {
  gmDeleteCard, gmGrantCard, gmGrantEp, gmMaxAllCards, gmSetMarketMult, gmSetSeason,
  gmUpdateCard,
} from './services/gm';
import { updateLineup, setTactics } from './services/lineup';
import { playMatch, getLastMatch, getMatch } from './services/match';

function text(data: unknown) {
  return {
    content: [{
      type: 'text' as const,
      text: typeof data === 'string' ? data : JSON.stringify(data, null, 2),
    }],
  };
}

function summarizeState(res: StateResponse) {
  const state = res.state;
  const byUid = new Map(state.cards.map(c => [c.uid, c]));
  const slots = FORMATIONS[state.formation].slots;
  return {
    club: res.club,
    ep: state.ep,
    formation: state.formation,
    formationName: FORMATIONS[state.formation].name,
    season: state.season,
    division: res.meta.division.name,
    promotionTarget: res.meta.division.target,
    cupRound: res.meta.cupRoundName,
    career: state.career,
    staff: state.staff,
    tactics: state.tactics,
    boards: state.boards.map(b => ({
      id: b.id, name: b.name, mentality: b.mentality, pressure: b.pressure,
      aggression: b.aggression, defGap: b.defGap, crossing: b.crossing,
      attackPass: b.attackPass, buildUpSpeed: b.buildUpSpeed, backLine: b.backLine,
    })),
    squad: slots.map(slot => {
      const uid = state.squad[slot.id];
      const card = uid ? byUid.get(uid) : undefined;
      const def = card ? defOf(card) : null;
      return {
        slot: slot.id,
        slotPos: slot.pos,
        uid: uid ?? null,
        name: def?.name ?? null,
        ovr: card ? ovrOf(card) : null,
        penalty: card && def ? fitPenalty(def.pos, slot.pos, def.alt) : null,
        participation: state.tactics.participation[slot.id] ?? null,
      };
    }),
    cards: state.cards.map(c => {
      const def = defOf(c);
      return {
        uid: c.uid, defId: c.defId, name: def.name, pos: def.pos, season: def.season,
        baseOvr: def.ovr, ovr: ovrOf(c), level: c.level, exp: c.exp,
        expNeeded: expNeeded(c.level), enh: c.enh, contract: c.contract,
        stamina: c.stamina, injury: c.injury, growthPts: c.growthPts,
        growth: c.growth, traits: def.traits, height: def.height,
      };
    }),
    analysis: {
      filled: res.analysis.filled,
      teamOvr: res.analysis.teamOvr,
      attack: res.analysis.attack,
      midfield: res.analysis.midfield,
      defense: res.analysis.defense,
      chemistry: res.analysis.chemistry,
      clubBonus: res.analysis.clubBonus,
      nationBonus: res.analysis.nationBonus,
      comboBonus: res.analysis.comboBonus,
      combos: res.analysis.combos.map(c => ({ id: c.id, name: c.name, bonus: c.bonus })),
      staffBonus: res.analysis.staffBonus,
      warnings: res.analysis.warnings,
    },
    achievements: state.achievements,
    packs: res.meta.packs,
    divisions: res.meta.divisions,
    enhanceRates: ENHANCE_RATES,
    tips: [
      '经理人模式：战术板/阵型/参与度/隐藏特性比单纯堆 OVR 更重要',
      '摆大巴思路：mentality 调低(0-15)、用 6121 或 4231，防守参与度拉满，搭配 longshot/setpiece 球员偷袭',
      '可用 set_tactics 设置领先/落后时自动切换的战术板',
      '市场买入前先 list_market 比价，挂牌卖出收 10% 手续费',
      '市场价格随成交实时浮动：买的人多现价涨、卖的人多现价跌（单日 ±20% 封顶，隔日向基准价回归）；AI 做市商和 AI 经理也在交易，低买高卖能赚差价',
    ],
  };
}

export function buildMcpServer(db: AppDb, actor: Actor): McpServer {
  const server = new McpServer(
    { name: 'ol3-club', version: '1.0.0' },
    {
      instructions: 'OL3 Club 足球经理经营模拟器。你作为经理/助教，可通过工具读取俱乐部状态、调整阵容与战术、参与市场、开包强化、安排比赛。所有结算由服务端完成，结果不可伪造。',
    },
  );

  const run = async (scope: Scope, fn: () => Promise<unknown>) => {
    if (!actor.scopes.includes(scope)) {
      return {
        isError: true,
        content: [{ type: 'text' as const, text: `权限不足：需要 ${scope} 权限，当前 token scopes 为 ${actor.scopes.join(', ')}` }],
      };
    }
    try {
      return text(await fn());
    } catch (err) {
      if (err instanceof AppError) {
        return {
          isError: true,
          content: [{ type: 'text' as const, text: `[${err.code}] ${err.message}` }],
        };
      }
      console.error('[mcp] tool error', err);
      return {
        isError: true,
        content: [{ type: 'text' as const, text: '服务端内部错误' }],
      };
    }
  };

  server.registerTool('get_state', {
    title: '获取俱乐部状态',
    description: '读取本俱乐部 EP、阵容、球员卡、战术板、参与度、赛季进度、成就等完整状态。',
    inputSchema: z.object({}),
  }, async () => run('read', async () => summarizeState(await getState(db, actor))));

  server.registerTool('list_market', {
    title: '查看转会市场',
    description: '查询在售球员卡，可按赛季/位置/最高价/最低总评/名字筛选并排序。sort: newest | price_asc | price_desc | ovr_desc | value(性价比)。每条返回现价 currentPrice、相对基准价系数 mult（0.5-2.5）与今日走势 trend(up/down/flat)。市场价格随真实成交实时浮动：买入抬价、卖出压价，AI 做市商与 AI 经理会持续买卖。',
    inputSchema: z.object({
      season: z.enum(['10U', '06W', '08E', '06U', '16EC', 'EULEG', 'CN02']).optional(),
      pos: z.enum(['GK', 'CB', 'LB', 'RB', 'CDM', 'CM', 'CAM', 'LM', 'RM', 'LW', 'RW', 'ST', 'CF']).optional(),
      maxPrice: z.number().positive().optional(),
      minOvr: z.number().optional(),
      source: z.enum(['system', 'club']).optional(),
      bargainOnly: z.boolean().optional(),
      q: z.string().optional(),
      sort: z.enum(['newest', 'price_asc', 'price_desc', 'ovr_desc', 'value']).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    }),
  }, async (args) => run('read', async () => listMarket(db, args)));

  server.registerTool('buy_listing', {
    title: '购买挂牌球员',
    description: '按挂牌 ID 购买球员卡，扣除 EP，卡片进入俱乐部，原卖家获得扣除 10% 手续费后的 EP。',
    inputSchema: z.object({ listingId: z.string() }),
  }, async (args) => run('trade', async () => buyListing(db, actor, args)));

  server.registerTool('list_card', {
    title: '挂牌出售球员卡',
    description: '把自己的一张球员卡挂牌到市场。价格需在参考价的 50%–250% 之间；如果卡在首发中会自动移出首发。成交后收 10% 手续费。',
    inputSchema: z.object({ uid: z.string(), price: z.number().positive() }),
  }, async (args) => run('trade', async () => listCard(db, actor, args)));

  server.registerTool('cancel_listing', {
    title: '下架挂牌',
    description: '取消自己的一条在售挂牌，球员卡退回俱乐部。',
    inputSchema: z.object({ listingId: z.string() }),
  }, async (args) => run('trade', async () => cancelListing(db, actor, args)));

  server.registerTool('quick_sell', {
    title: '快速出售给系统',
    description: '把一张球员卡以基准价 82% 的价格直接卖给系统市场，立即到账。会加大该卡供给、让现价小幅下跌（适合出货止盈）。',
    inputSchema: z.object({ uid: z.string() }),
  }, async (args) => run('trade', async () => quickSell(db, actor, args)));

  server.registerTool('open_pack', {
    title: '开球探卡包',
    description: `购买并打开球探卡包，获得新球员卡。可出的包：${PACKS.map(p => `${p.id}(${p.price}EP ${p.season ?? '全池'} ${p.min}-${p.max}OVR ${p.count}张${p.epBonus ? `附${p.epBonus}EP` : ''})`).join(' / ')}。开出的卡按市场身价触发闪卡特效：身价≥30000EP 紫光 / ≥10000EP 金光 / ≥2500EP 绿光。`,
    inputSchema: z.object({ packId: z.enum(PACKS.map(p => p.id) as [string, ...string[]]) }),
  }, async (args) => run('trade', async () => openPack(db, actor, args)));

  server.registerTool('enhance_card', {
    title: '强化球员卡',
    description: '消耗 EP 强化一张卡（+1 到 +10）。成功率随强化等级下降；失败 60% 掉 1 级、40% 保持。',
    inputSchema: z.object({ uid: z.string() }),
  }, async (args) => run('trade', async () => enhanceCard(db, actor, args)));

  server.registerTool('set_lineup', {
    title: '调整阵型与首发',
    description: '切换阵型（如 433/442/4231/6121/325/4114 等）或指定首发。squad 为 { 槽位ID: 球员卡uid|null }，只传需要改的槽位即可；autoFill=true 自动选最优 11 人。',
    inputSchema: z.object({
      formation: z.string().optional(),
      autoFill: z.boolean().optional(),
      squad: z.record(z.string(), z.string().nullable()).optional(),
    }),
  }, async (args) => run('play', async () => updateLineup(db, actor, args)));

  server.registerTool('set_tactics', {
    title: '设置战术板与参与度',
    description: '选择当前战术板、领先/落后时自动切换的战术板，以及各位置的攻防参与度(0-3)。战术板 id 可用 balanced / possession / counter / parkbus / allout 或自定义 boardId。',
    inputSchema: z.object({
      boardId: z.string().optional(),
      leadingBoardId: z.string().nullable().optional(),
      trailingBoardId: z.string().nullable().optional(),
      participation: z.record(z.string(), z.object({ att: z.number(), def: z.number() })).optional(),
    }),
  }, async (args) => run('play', async () => setTactics(db, actor, args)));

  server.registerTool('allocate_growth', {
    title: '分配成长点',
    description: '给球员卡的六项属性之一加 1 点（速度/射门/传球/盘带/防守/身体），消耗 1 成长点。',
    inputSchema: z.object({
      uid: z.string(),
      stat: z.enum(['pace', 'shoot', 'pass', 'dribble', 'defend', 'physical']),
    }),
  }, async (args) => run('play', async () => allocateGrowth(db, actor, args)));

  server.registerTool('renew_contract', {
    title: '续约球员',
    description: '支付 EP 把球员合同补满到 40 场。',
    inputSchema: z.object({ uid: z.string() }),
  }, async (args) => run('play', async () => renewContract(db, actor, args)));

  server.registerTool('hire_staff', {
    title: '雇佣职员',
    description: '雇佣进攻教练(att)/防守教练(def)/医疗教练(med)，星级 1-5。进攻/防守教练按星级/2 提供加成（上限 3 点），医疗教练降低受伤概率并加速体力恢复。',
    inputSchema: z.object({
      role: z.enum(['att', 'def', 'med']),
      stars: z.number().int().min(1).max(5),
    }),
  }, async (args) => run('play', async () => hireStaff(db, actor, args)));

  server.registerTool('fire_staff', {
    title: '解雇职员',
    description: '解雇一名俱乐部职员。',
    inputSchema: z.object({ staffId: z.string() }),
  }, async (args) => run('play', async () => fireStaff(db, actor, args)));

  server.registerTool('play_match', {
    title: '开始经理人比赛',
    description: '以当前首发、阵型和战术板进行一场经理人模式比赛（mode: league 联赛 / cup 杯赛）。使用经理人战术模型：阵型站位、战术板 11 项参数、参与度、隐藏特性、状态箭头、体力、身高、定位球、点球大战全部参与结算。可传 boardId 临时换战术板。',
    inputSchema: z.object({
      mode: z.enum(['league', 'cup']),
      boardId: z.string().optional(),
    }),
  }, async (args) => run('play', async () => playMatch(db, actor, args)));

  server.registerTool('get_report', {
    title: '查看比赛战报',
    description: '读取最近一场比赛（或指定 matchId）的详细战报：比分、事件时间线、xG、射门、控球、球员评分、伤病等。',
    inputSchema: z.object({ matchId: z.string().optional() }),
  }, async (args) => run('read', async () => {
    if (args.matchId) return getMatch(db, actor, args.matchId);
    const last = await getLastMatch(db, actor);
    return last ?? { message: '还没有比赛记录' };
  }));

  // ---------- GM 工具（需要 admin scope） ----------
  const gmCardPatch = {
    enh: z.number().optional(),
    level: z.number().optional(),
    exp: z.number().optional(),
    contract: z.number().optional(),
    growthPts: z.number().optional(),
    stamina: z.number().optional(),
    injury: z.number().optional(),
  };

  server.registerTool('gm_grant_ep', {
    title: 'GM：修改 EP',
    description: '管理员作弊工具：增加/减少 EP（delta）或直接设为某个值（set），下限 0。需要 admin scope。',
    inputSchema: z.object({
      delta: z.number().optional(),
      set: z.number().optional(),
    }),
  }, async (args) => run('admin', async () => gmGrantEp(db, actor, args)));

  server.registerTool('gm_grant_card', {
    title: 'GM：发球员卡',
    description: '管理员作弊工具：直接往自己俱乐部发指定 defId 的球员卡，可指定强化（0-10）、等级（1-10）、数量（1-50）。需要 admin scope。',
    inputSchema: z.object({
      defId: z.string(),
      count: z.number().int().min(1).max(50).optional(),
      ...gmCardPatch,
    }),
  }, async (args) => run('admin', async () => gmGrantCard(db, actor, args)));

  server.registerTool('gm_update_card', {
    title: 'GM：改自己的一张卡',
    description: '管理员作弊工具：修改自己某张卡的强化/等级/经验/合同/成长点/体力/伤病。需要 admin scope。',
    inputSchema: z.object({
      uid: z.string(),
      ...gmCardPatch,
    }),
  }, async (args) => run('admin', async () => gmUpdateCard(db, actor, args)));

  server.registerTool('gm_delete_card', {
    title: 'GM：删除自己的一张卡',
    description: '管理员作弊工具：删除自己俱乐部里指定 uid 的球员卡（同时清掉首发引用）。需要 admin scope。',
    inputSchema: z.object({ uid: z.string() }),
  }, async (args) => run('admin', async () => gmDeleteCard(db, actor, args)));

  server.registerTool('gm_max_all_cards', {
    title: 'GM：全部卡拉满',
    description: '管理员作弊工具：把当前俱乐部所有卡设为满强化 +10、满级 10、合同 40、成长点 99、体力 100、无伤病。需要 admin scope。',
    inputSchema: z.object({ ...gmCardPatch }),
  }, async (args) => run('admin', async () => gmMaxAllCards(db, actor, args)));

  server.registerTool('gm_set_season', {
    title: 'GM：修改联赛/杯赛进度',
    description: '管理员作弊工具：修改联赛级别(1-5)、积分、杯赛轮次(0-3)、杯赛冠军数等。需要 admin scope。',
    inputSchema: z.object({
      division: z.number().int().min(1).max(5).optional(),
      points: z.number().min(0).max(999).optional(),
      wins: z.number().min(0).optional(),
      draws: z.number().min(0).optional(),
      losses: z.number().min(0).optional(),
      cupsWon: z.number().min(0).optional(),
      cupRound: z.number().int().min(0).max(3).optional(),
      cupActive: z.boolean().optional(),
    }),
  }, async (args) => run('admin', async () => gmSetSeason(db, actor, args)));

  server.registerTool('gm_set_market_mult', {
    title: 'GM：操控市场价',
    description: '管理员作弊工具：强设某张卡（defId）或全部卡的现价系数 mult（最终钳在 0.5-2.5），并清除当日涨跌。省略 defId 即全市场一起改。需要 admin scope。',
    inputSchema: z.object({
      defId: z.string().optional(),
      mult: z.number(),
    }),
  }, async (args) => run('admin', async () => gmSetMarketMult(db, actor, args)));

  return server;
}

function rpcError(message: string) {
  return { jsonrpc: '2.0', error: { code: -32000, message }, id: null };
}

export function registerMcpRoutes(app: FastifyInstance, db: AppDb): void {
  const postHandler = async (request: FastifyRequest, reply: FastifyReply) => {
    let actor: Actor;
    try {
      actor = await resolveActor(db, request);
    } catch {
      return reply.code(401).send(rpcError('Unauthorized: 请在 Authorization 头提供 Bearer <agent_token>'));
    }
    const server = buildMcpServer(db, actor);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    reply.hijack();
    try {
      await server.connect(transport);
      await transport.handleRequest(request.raw, reply.raw, request.body);
    } catch (err) {
      console.error('[mcp] request failed', err);
      if (!reply.raw.headersSent) {
        reply.raw.writeHead(500, { 'content-type': 'application/json' });
        reply.raw.end(JSON.stringify(rpcError('Internal server error')));
      }
    } finally {
      reply.raw.once('close', () => { void server.close(); });
    }
  };

  app.post('/mcp', postHandler);
  app.get('/mcp', async (_request, reply) =>
    reply.code(405).send(rpcError('Stateless MCP endpoint: use POST with JSON-RPC body')));
  app.delete('/mcp', async (_request, reply) =>
    reply.code(405).send(rpcError('Stateless MCP endpoint: use POST with JSON-RPC body')));
}


