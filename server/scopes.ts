export const ALL_SCOPES = ['read', 'play', 'trade', 'admin'] as const;

export type Scope = (typeof ALL_SCOPES)[number];

export const SCOPE_LABELS: Record<Scope, string> = {
  read: '读取状态/市场/战报',
  play: '阵容/战术/训练/合同/职员/比赛',
  trade: '开包/强化/市场买卖/挂牌',
  admin: '管理 Agent 与 AI 俱乐部',
};

export function isScope(value: unknown): value is Scope {
  return typeof value === 'string' && (ALL_SCOPES as readonly string[]).includes(value);
}
