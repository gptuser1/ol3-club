import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, fmtEp } from '../api';
import type {
  AgentDto, BootstrapInfo, PublicClubSummary, StateResponse, TransactionDto,
} from '../api';
import { ACHIEVEMENTS, STAFF_ROLES } from '../game/data';
import { defOf, staffHireCost } from '../game/engine';
import { FORMATIONS } from '../game/tactics';
import type { StaffMember } from '../game/types';

interface Props {
  data: StateResponse;
  refresh: () => Promise<void>;
  notify: (msg: string, kind?: 'ok' | 'err') => void;
  bootstrap: BootstrapInfo | null;
}

const SCOPE_OPTIONS: { id: string; label: string; desc: string }[] = [
  { id: 'read', label: 'read', desc: '读取状态、市场、战报' },
  { id: 'play', label: 'play', desc: '阵容、战术、训练、合同、职员、比赛' },
  { id: 'trade', label: 'trade', desc: '开包、强化、市场买卖、挂牌' },
  { id: 'admin', label: 'admin', desc: '管理 Agent 与 AI 俱乐部' },
];

const TXN_LABELS: Record<string, string> = {
  buy: '买入球员',
  sell: '卖出球员',
  pack: '开球探包',
  enhance: '球员强化',
  match: '比赛奖金',
  promotion: '晋级奖励',
  contract: '续约',
  staff: '雇佣职员',
  achievement: '成就奖励',
  gm: 'GM 调整',
};

function Stars({ n }: { n: number }) {
  return <span className="stars">{'★'.repeat(n)}{'☆'.repeat(Math.max(0, 5 - n))}</span>;
}

export function ClubPage({ data, refresh, notify, bootstrap }: Props) {
  const { state, analysis } = data;
  const [agents, setAgents] = useState<AgentDto[]>([]);
  const [clubs, setClubs] = useState<PublicClubSummary[]>([]);
  const [txns, setTxns] = useState<TransactionDto[]>([]);
  const [busy, setBusy] = useState(false);
  const [agentName, setAgentName] = useState('');
  const [agentScopes, setAgentScopes] = useState<string[]>(['read', 'play', 'trade']);
  const [aiName, setAiName] = useState('');
  const [aiManager, setAiManager] = useState('');
  const [aiScopes, setAiScopes] = useState<string[]>(['read', 'play', 'trade']);
  const [staffRole, setStaffRole] = useState<'att' | 'def' | 'med'>('att');
  const [staffStars, setStaffStars] = useState(2);
  const [tokenBox, setTokenBox] = useState<{ title: string; token: string; note: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [a, c, t] = await Promise.all([
        api.get<{ agents: AgentDto[] }>('/api/agents'),
        api.get<{ clubs: PublicClubSummary[] }>('/api/clubs'),
        api.get<{ transactions: TransactionDto[] }>('/api/transactions?limit=20'),
      ]);
      setAgents(a.agents);
      setClubs(c.clubs);
      setTxns(t.transactions);
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载俱乐部数据失败', 'err');
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load, state.ep, state.staff.length, state.season.division]);

  const maxEnh = state.cards.reduce((m, c) => Math.max(m, c.enh), 0);
  const maxSameClub = useMemo(() => {
    const byUid = new Map(state.cards.map(c => [c.uid, c]));
    const counts = new Map<string, number>();
    for (const slot of FORMATIONS[state.formation].slots) {
      const uid = state.squad[slot.id];
      const card = uid ? byUid.get(uid) : undefined;
      if (!card) continue;
      const club = defOf(card).club;
      counts.set(club, (counts.get(club) ?? 0) + 1);
    }
    return Math.max(0, ...counts.values());
  }, [state.cards, state.squad, state.formation]);

  const achievementMetric: Record<string, number> = {
    first_win: state.career.wins,
    wins_10: state.career.wins,
    enh_5: maxEnh,
    enh_8: maxEnh,
    packs_10: state.packsOpened,
    set_11: maxSameClub,
    division_2: state.season.division,
  };

  const toggleScope = (list: string[], id: string, setter: (v: string[]) => void) => {
    setter(list.includes(id) ? list.filter(x => x !== id) : [...list, id]);
  };

  const run = async (fn: () => Promise<unknown>, okMsg?: string) => {
    setBusy(true);
    try {
      await fn();
      if (okMsg) notify(okMsg, 'ok');
      await refresh();
      await load();
    } catch (e) {
      notify(e instanceof Error ? e.message : '操作失败', 'err');
    } finally {
      setBusy(false);
    }
  };

  const createAgent = () => {
    if (!agentName.trim()) { notify('请输入 Agent 名称', 'err'); return; }
    if (agentScopes.length === 0) { notify('至少选择一个 scope', 'err'); return; }
    void run(async () => {
      const res = await api.post<{ agent: AgentDto; token: string }>('/api/agents', {
        name: agentName.trim(), scopes: agentScopes,
      });
      setAgentName('');
      setTokenBox({
        title: `Agent「${res.agent.name}」已创建`,
        token: res.token,
        note: '把这个 Token 交给 AI（配置到 MCP 客户端的 Authorization 头）。它只能按所选 scopes 操作。',
      });
    }, 'Agent 创建成功');
  };

  const createAiClub = () => {
    if (!aiName.trim()) { notify('请输入 AI 俱乐部名称', 'err'); return; }
    if (aiScopes.length === 0) { notify('至少选择一个 scope', 'err'); return; }
    void run(async () => {
      const res = await api.post<{ club: { id: string; name: string }; agent: { id: string; name: string }; token: string }>('/api/ai-clubs', {
        name: aiName.trim(), managerName: aiManager.trim() || undefined, scopes: aiScopes,
      });
      setAiName('');
      setAiManager('');
      setTokenBox({
        title: `AI 俱乐部「${res.club.name}」已创建`,
        token: res.token,
        note: `这是 AI 俱乐部的独立 Token（与你的俱乐部共享同一个市场）。把它交给 AI，让它以「${res.agent.name}」身份通过 MCP 经营自己的俱乐部。`,
      });
    }, 'AI 俱乐部创建成功');
  };

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify('已复制到剪贴板', 'ok');
    } catch {
      notify('复制失败，请手动选择复制', 'err');
    }
  };

  const hire = () => {
    void run(() => api.post('/api/staff/hire', { role: staffRole, stars: staffStars }), `已雇佣${STAFF_ROLES[staffRole]}`);
  };

  const fire = (s: StaffMember) => {
    if (!window.confirm(`确认解雇 ${s.name}（${STAFF_ROLES[s.role]}）？`)) return;
    void run(() => api.post('/api/staff/fire', { staffId: s.id }), `已解雇 ${s.name}`);
  };

  const mcpUrl = `${window.location.origin}${bootstrap?.mcpPath ?? '/mcp'}`;
  const snippet = tokenBox
    ? JSON.stringify({
      mcpServers: {
        'ol3-club': {
          type: 'http',
          url: mcpUrl,
          headers: { Authorization: `Bearer ${tokenBox.token}` },
        },
      },
    }, null, 2)
    : '';

  return (
    <div className="page club-page">
      <div className="club-overview">
        <section className="panel">
          <div className="panel-head">
            <h2>{data.club.name}</h2>
            <span className="muted small">{data.club.kind === 'human' ? '人类玩家俱乐部' : 'AI 俱乐部'}</span>
          </div>
          <div className="overview-grid">
            <div className="stat-box"><span>EP 资金</span><b>{fmtEp(state.ep)}</b></div>
            <div className="stat-box"><span>球队总评</span><b>{analysis.teamOvr}</b></div>
            <div className="stat-box"><span>联赛级别</span><b>{data.meta.division.name}</b></div>
            <div className="stat-box"><span>联赛积分</span><b>{state.season.points} / {data.meta.division.target}</b></div>
            <div className="stat-box"><span>生涯战绩</span><b>{state.career.wins}胜 {state.career.draws}平 {state.career.losses}负</b></div>
            <div className="stat-box"><span>杯赛冠军</span><b>{state.season.cupsWon}</b></div>
            <div className="stat-box"><span>累计开包</span><b>{state.packsOpened}</b></div>
            <div className="stat-box"><span>球员卡数量</span><b>{state.cards.length}</b></div>
          </div>
        </section>

        <section className="panel staff-panel">
          <div className="panel-head">
            <h2>俱乐部职员</h2>
            <span className="muted small">最多 4 人，同职位最多 2 人，每场比赛消耗 1 场合同</span>
          </div>
          {state.staff.length === 0 ? <div className="empty small">尚未雇佣职员</div> : (
            <div className="staff-list">
              {state.staff.map(s => (
                <div className="staff-row" key={s.id}>
                  <div>
                    <b>{s.name}</b>
                    <span className="muted small"> {STAFF_ROLES[s.role]} · <Stars n={s.stars} /> · 剩余 {s.contract} 场</span>
                  </div>
                  <button type="button" className="btn small danger-outline" disabled={busy} onClick={() => fire(s)}>解雇</button>
                </div>
              ))}
            </div>
          )}
          <div className="hire-row">
            <select className="select" value={staffRole} onChange={e => setStaffRole(e.target.value as 'att' | 'def' | 'med')}>
              {(Object.keys(STAFF_ROLES) as ('att' | 'def' | 'med')[]).map(r => (
                <option key={r} value={r}>{STAFF_ROLES[r]}</option>
              ))}
            </select>
            <select className="select" value={staffStars} onChange={e => setStaffStars(Number(e.target.value))}>
              {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n} 星（{fmtEp(staffHireCost(n))} EP）</option>)}
            </select>
            <button type="button" className="btn primary" disabled={busy || state.ep < staffHireCost(staffStars)} onClick={hire}>
              雇佣
            </button>
          </div>
          <p className="muted small">进攻/防守教练每 2 星提供 1 点对应加成（单职最多 3 点，全队最多 4 点）；医疗教练降低受伤概率并加速体力恢复。</p>
        </section>
      </div>

      <section className="panel">
        <div className="panel-head">
          <h2>成就</h2>
          <span className="muted small">已解锁 {Object.keys(state.achievements).length} / {ACHIEVEMENTS.length}</span>
        </div>
        <div className="achievement-grid">
          {ACHIEVEMENTS.map(a => {
            const done = state.achievements[a.id] !== undefined;
            const metric = achievementMetric[a.id] ?? 0;
            const progress = Math.min(100, Math.round((Math.min(metric, a.target) / a.target) * 100));
            return (
              <div className={`achievement ${done ? 'done' : ''}`} key={a.id}>
                <div className="ach-head">
                  <b>{a.name}</b>
                  <span className="muted small">+{fmtEp(a.reward)} EP</span>
                </div>
                <div className="muted small">{a.desc}</div>
                <div className="exp-bar"><div className="exp-fill" style={{ width: `${progress}%` }} /></div>
                <div className="muted tiny">{done ? '已达成' : `进度 ${Math.min(metric, a.target)} / ${a.target}`}</div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>AI 接入（MCP）</h2>
          <span className="muted small">让 AI 当助教，或招募 AI 对手一起玩</span>
        </div>
        <p className="muted small">
          MCP 入口：<code>{mcpUrl}</code>（Streamable HTTP，无状态，POST，请求头带 <code>Authorization: Bearer &lt;token&gt;</code>）。
          下面的 Agent 属于当前俱乐部，可按 scopes 操作你的球队；「AI 俱乐部」是独立的新俱乐部，与你在同一市场交易。
          所有结算在服务端完成，AI 无法伪造结果。
        </p>

        {tokenBox && (
          <div className="token-box">
            <div className="panel-head">
              <h3>{tokenBox.title}</h3>
              <button type="button" className="btn small" onClick={() => setTokenBox(null)}>关闭</button>
            </div>
            <p className="small">{tokenBox.note}（Token 只显示这一次，请保存好）</p>
            <div className="token-line">
              <code>{tokenBox.token}</code>
              <button type="button" className="btn small" onClick={() => void copyText(tokenBox.token)}>复制 Token</button>
              <button type="button" className="btn small" onClick={() => void copyText(snippet)}>复制 MCP 配置</button>
            </div>
            <pre className="token-snippet">{snippet}</pre>
          </div>
        )}

        <div className="mcp-grid">
          <div className="mcp-card">
            <h3>我的 Agent</h3>
            <div className="agent-list">
              {agents.map(a => (
                <div className={`agent-row ${a.revokedAt ? 'revoked' : ''}`} key={a.id}>
                  <div>
                    <b>{a.name}</b> {a.isSelf && <span className="badge ok">当前页面</span>}
                    {a.revokedAt && <span className="badge">已吊销</span>}
                    <div className="scope-chips">
                      {a.scopes.map(s => <span className="scope-chip" key={s}>{s}</span>)}
                    </div>
                    <div className="muted tiny">
                      Token {a.tokenHint} · 创建 {new Date(a.createdAt).toLocaleDateString('zh-CN')}
                      {a.lastUsedAt ? ` · 最近使用 ${new Date(a.lastUsedAt).toLocaleString('zh-CN')}` : ' · 尚未使用'}
                    </div>
                  </div>
                  {!a.isSelf && !a.revokedAt && (
                    <button
                      type="button"
                      className="btn small danger-outline"
                      disabled={busy}
                      onClick={() => void run(() => api.post(`/api/agents/${a.id}/revoke`), `已吊销 ${a.name}`)}
                    >
                      吊销
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div className="form-stack">
              <input className="input" placeholder="Agent 名称，如：AI 助教" maxLength={30} value={agentName} onChange={e => setAgentName(e.target.value)} />
              <div className="scope-picker">
                {SCOPE_OPTIONS.map(s => (
                  <label key={s.id} className="check-label" title={s.desc}>
                    <input type="checkbox" checked={agentScopes.includes(s.id)} onChange={() => toggleScope(agentScopes, s.id, setAgentScopes)} />
                    {s.label}
                  </label>
                ))}
              </div>
              <button type="button" className="btn primary" disabled={busy} onClick={createAgent}>创建 Agent Token</button>
            </div>
          </div>

          <div className="mcp-card">
            <h3>招募 AI 俱乐部（AI 对手 / 市场玩家）</h3>
            <p className="muted small">创建一个独立存档的 AI 俱乐部并发放专属 Token。它拥有自己的球员、EP 和联赛进度，和你共享同一个转会市场。</p>
            <div className="form-stack">
              <input className="input" placeholder="俱乐部名称，如：AI 米兰" maxLength={24} value={aiName} onChange={e => setAiName(e.target.value)} />
              <input className="input" placeholder="AI 经理名称（可选）" maxLength={30} value={aiManager} onChange={e => setAiManager(e.target.value)} />
              <div className="scope-picker">
                {SCOPE_OPTIONS.filter(s => s.id !== 'admin').map(s => (
                  <label key={s.id} className="check-label" title={s.desc}>
                    <input type="checkbox" checked={aiScopes.includes(s.id)} onChange={() => toggleScope(aiScopes, s.id, setAiScopes)} />
                    {s.label}
                  </label>
                ))}
              </div>
              <button type="button" className="btn primary" disabled={busy} onClick={createAiClub}>创建 AI 俱乐部 + Token</button>
            </div>
          </div>
        </div>
      </section>

      <div className="two-col">
        <section className="panel">
          <div className="panel-head"><h2>全部俱乐部</h2></div>
          <table className="table">
            <thead>
              <tr><th>俱乐部</th><th>类型</th><th>联赛</th><th>EP</th><th>战绩</th></tr>
            </thead>
            <tbody>
              {clubs.map(c => (
                <tr key={c.id} className={c.id === data.club.id ? 'self-row' : ''}>
                  <td>{c.name}{c.id === data.club.id ? '（我）' : ''}</td>
                  <td>{c.kind === 'human' ? '玩家' : 'AI'}</td>
                  <td>{c.divisionName}</td>
                  <td>{fmtEp(c.ep)}</td>
                  <td>{c.wins}胜 / {c.matches}场</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="panel">
          <div className="panel-head"><h2>最近资金流水</h2></div>
          {txns.length === 0 ? <div className="empty small">暂无流水</div> : (
            <table className="table">
              <thead>
                <tr><th>时间</th><th>类型</th><th>说明</th><th className="right">金额</th><th className="right">余额</th></tr>
              </thead>
              <tbody>
                {txns.map(t => (
                  <tr key={t.id}>
                    <td className="muted tiny">{new Date(t.createdAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}</td>
                    <td>{TXN_LABELS[t.type] ?? t.type}</td>
                    <td className="muted small">
                      {typeof t.meta.name === 'string' ? t.meta.name : ''}
                      {typeof t.meta.opponent === 'string' ? `${t.meta.opponent} ${typeof t.meta.score === 'string' ? t.meta.score : ''}` : ''}
                      {typeof t.meta.achievementId === 'string' ? t.meta.achievementId : ''}
                    </td>
                    <td className={`right ${t.amount >= 0 ? 'ok-text' : 'bad-text'}`}>{t.amount >= 0 ? '+' : ''}{fmtEp(t.amount)}</td>
                    <td className="right">{fmtEp(t.balanceAfter)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
      {busy && <div className="busy-line">处理中…</div>}
    </div>
  );
}
