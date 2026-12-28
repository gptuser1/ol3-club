import { useCallback, useEffect, useRef, useState } from 'react';
import {
  api, fmtEp, loadBootstrap,
} from './api';
import type { BootstrapInfo, StateResponse } from './api';
import { ClubPage } from './pages/ClubPage';
import { EnhancePage } from './pages/EnhancePage';
import { GmPage } from './pages/GmPage';
import { MarketPage } from './pages/MarketPage';
import { MatchPage } from './pages/MatchPage';
import { ScoutPage } from './pages/ScoutPage';
import { SquadPage } from './pages/SquadPage';
import { TrainPage } from './pages/TrainPage';

type PageId = 'club' | 'squad' | 'market' | 'scout' | 'enhance' | 'train' | 'match' | 'gm';

const NAV: { id: PageId; label: string; hint: string }[] = [
  { id: 'club', label: '俱乐部', hint: '总览 · 职员 · 成就 · AI 接入' },
  { id: 'squad', label: '阵容战术', hint: '首发 · 阵型 · 战术板 · 参与度' },
  { id: 'market', label: '转会市场', hint: '买卖 · 挂牌 · 捡漏' },
  { id: 'scout', label: '球探', hint: '开球探卡包' },
  { id: 'enhance', label: '强化', hint: '球员 +1 ~ +10' },
  { id: 'train', label: '养成', hint: '等级 · 成长点 · 合同' },
  { id: 'match', label: '比赛', hint: '经理人联赛 · 杯赛 · 战报' },
  { id: 'gm', label: 'GM', hint: '管理员 · 刷钱 · 发卡 · 改卡 · 市场' },
];

interface Toast {
  id: number;
  text: string;
  kind: 'ok' | 'err';
}

export default function App() {
  const [page, setPage] = useState<PageId>('club');
  const [boot, setBoot] = useState<BootstrapInfo | null>(null);
  const [data, setData] = useState<StateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastSeq = useRef(0);

  const notify = useCallback((text: string, kind: 'ok' | 'err' = 'ok') => {
    const id = ++toastSeq.current;
    setToasts(prev => [...prev.slice(-3), { id, text, kind }]);
    window.setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 4500);
  }, []);

  const refresh = useCallback(async () => {
    const res = await api.get<StateResponse>('/api/state');
    setData(res);
  }, []);

  const init = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const info = await loadBootstrap();
      setBoot(info);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : '初始化失败，请确认后端服务已启动');
    } finally {
      setLoading(false);
    }
  }, [refresh]);

  useEffect(() => {
    void init();
  }, [init]);

  if (loading) {
    return (
      <div className="boot-screen">
        <div className="boot-logo">OL3 CLUB</div>
        <p>正在载入俱乐部存档…</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="boot-screen">
        <div className="boot-logo">OL3 CLUB</div>
        <div className="error-box">{error ?? '无法加载状态'}</div>
        <button type="button" className="btn primary" onClick={() => void init()}>重试</button>
        <p className="muted small">开发模式请先运行 <code>npm run dev:server</code>（端口 8787），再运行 <code>npm run dev</code>（端口 5173）。</p>
      </div>
    );
  }

  const { state, meta } = data;
  const pageMeta = NAV.find(n => n.id === page)!;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">OL3</span>
          <div>
            <div className="brand-name">OL3 CLUB</div>
            <div className="brand-sub">经理人经营模拟器</div>
          </div>
        </div>
        <nav className="nav">
          {NAV.map(n => (
            <button
              key={n.id}
              type="button"
              className={`nav-btn ${page === n.id ? 'active' : ''}`}
              title={n.hint}
              onClick={() => setPage(n.id)}
            >
              <span>{n.label}</span>
              <em>{n.hint.split(' · ')[0]}</em>
            </button>
          ))}
        </nav>
        <div className="top-stats">
          <div className="stat-chip">
            <span>{data.club.name}</span>
            <b>{meta.division.name}</b>
          </div>
          <div className="stat-chip ep-chip">
            <span>EP</span>
            <b>{fmtEp(state.ep)}</b>
          </div>
          <div className="stat-chip">
            <span>总评</span>
            <b>{data.analysis.teamOvr}</b>
          </div>
        </div>
      </header>

      <div className="page-title">
        <h1>{pageMeta.label}</h1>
        <span className="muted">{pageMeta.hint}</span>
      </div>

      <main className="content">
        {page === 'club' && <ClubPage data={data} refresh={refresh} notify={notify} bootstrap={boot} />}
        {page === 'squad' && <SquadPage data={data} refresh={refresh} notify={notify} />}
        {page === 'market' && <MarketPage data={data} refresh={refresh} notify={notify} />}
        {page === 'scout' && <ScoutPage data={data} refresh={refresh} notify={notify} />}
        {page === 'enhance' && <EnhancePage data={data} refresh={refresh} notify={notify} />}
        {page === 'train' && <TrainPage data={data} refresh={refresh} notify={notify} />}
        {page === 'match' && <MatchPage data={data} refresh={refresh} notify={notify} />}
        {page === 'gm' && <GmPage data={data} refresh={refresh} notify={notify} />}
      </main>

      <footer className="footer">
        OL3 CLUB · 服务端权威结算 · REST + MCP 双入口 · 数据存于 Postgres / PGlite
      </footer>

      <div className="toasts">
        {toasts.map(t => (
          <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>
        ))}
      </div>
    </div>
  );
}
