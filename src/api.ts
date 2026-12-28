import type { SquadAnalysis } from './game/engine';
import type { GameState, MatchResult, OwnedCard, Season } from './game/types';

export interface BootstrapInfo {
  token: string;
  clubId: string;
  mcpPath: string;
  wsPath: string;
}

export interface DivisionDef {
  id: number;
  name: string;
  target: number;
  oppBase: number;
  rewardPromo: number;
}

export interface PackDef {
  id: string;
  name: string;
  price: number;
  min: number;
  max: number;
  count: number;
  desc: string;
  season?: Season;
  epBonus: number;
}

export interface StateResponse {
  club: { id: string; name: string; kind: string };
  state: GameState;
  analysis: SquadAnalysis;
  meta: {
    divisions: DivisionDef[];
    packs: PackDef[];
    cupRoundNames: string[];
    cupRoundName: string;
    division: DivisionDef;
  };
}

export interface ListingDefSummary {
  id: string;
  name: string;
  season: string;
  pos: string;
  ovr: number;
  club: string;
  nation: string;
  height: number;
  traits: string[];
}

export interface ListingDto {
  id: string;
  defId: string;
  enh: number;
  price: number;
  bargain: boolean;
  source: string;
  sellerClubId: string | null;
  sellerName: string | null;
  createdAt: string;
  card: OwnedCard | null;
  def: ListingDefSummary | null;
  totalOvr: number;
  marketValue: number;
  /** 现价系数（相对基准身价） */
  mult: number;
  /** 现价 = 基准身价 × mult */
  currentPrice: number;
  /** 今日走势箭头 */
  trend: 'up' | 'down' | 'flat';
}

export interface MarketResponse {
  items: ListingDto[];
  total: number;
  activeCount: number;
  /** 在线的 AI 经理/做市商俱乐部数量 */
  aiClubs: number;
}

export interface UnlockedAchievement {
  id: string;
  name: string;
  desc: string;
  reward: number;
}

export interface OpenPackResponse {
  pack: { id: string; name: string; price: number; epBonus: number };
  pulled: {
    uid: string; defId: string; name: string; season: string; pos: string;
    ovr: number; club: string; nation: string; traits: string[]; shine: string;
  }[];
  ep: number;
  achievements: UnlockedAchievement[];
}

export interface EnhanceResponse {
  ok: boolean;
  before: number;
  after: number;
  chance: number;
  cost: number;
  ep: number;
  text: string;
  achievements: UnlockedAchievement[];
}

export interface PlayMatchOutput {
  matchId: string;
  result: MatchResult;
  promoted: boolean;
  promotionReward: number;
  division: number;
  cupActive: boolean;
  cupRound: number;
  rewards: UnlockedAchievement[];
  ep: number;
}

export interface MatchReportResponse {
  id: string;
  createdAt: string;
  result: MatchResult;
}

export interface MatchSummary {
  id: string;
  mode: string;
  opponent: string;
  opponentOvr: number;
  homeGoals: number;
  awayGoals: number;
  outcome: string;
  reward: number;
  createdAt: string;
}

export interface AgentDto {
  id: string;
  clubId: string;
  name: string;
  scopes: string[];
  tokenHint: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  isSelf: boolean;
}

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

export interface TransactionDto {
  id: string;
  type: string;
  amount: number;
  balanceAfter: number;
  meta: Record<string, unknown>;
  createdAt: string;
}

export class ApiError extends Error {
  code: string;
  status: number;
  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

const TOKEN_KEY = 'ol3club_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function storeToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export async function loadBootstrap(): Promise<BootstrapInfo> {
  const res = await fetch('/api/bootstrap');
  if (!res.ok) throw new ApiError('初始化存档失败', 'bootstrap_failed', res.status);
  const info = (await res.json()) as BootstrapInfo;
  storeToken(info.token);
  return info;
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('无法连接服务端，请确认后端已启动', 'network_error', 0);
  }
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) {
    const err = (data as { error?: { message?: string; code?: string } } | null)?.error;
    throw new ApiError(err?.message ?? `请求失败 (${res.status})`, err?.code ?? 'http_error', res.status);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
};

export function fmtEp(n: number): string {
  return Math.round(n).toLocaleString('zh-CN');
}

export function fmtPct(n: number): string {
  return `${Math.round(n * 100)}%`;
}
