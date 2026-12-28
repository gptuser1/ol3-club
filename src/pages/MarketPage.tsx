import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, fmtEp } from '../api';
import type { ListingDto, MarketResponse, StateResponse } from '../api';
import { PlayerTile } from '../components/PlayerTile';
import { POSITIONS, SEASONS } from '../game/data';
import { defOf, marketValue, ovrOf, sellValue } from '../game/engine';

interface Props {
  data: StateResponse;
  refresh: () => Promise<void>;
  notify: (msg: string, kind?: 'ok' | 'err') => void;
}

type Tab = 'market' | 'sell' | 'mine';

export function MarketPage({ data, refresh, notify }: Props) {
  const { state } = data;
  const [tab, setTab] = useState<Tab>('market');
  const [items, setItems] = useState<ListingDto[]>([]);
  const [total, setTotal] = useState(0);
  const [activeCount, setActiveCount] = useState(0);
  const [aiClubs, setAiClubs] = useState(0);
  const [mine, setMine] = useState<ListingDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [season, setSeason] = useState('');
  const [pos, setPos] = useState('');
  const [sort, setSort] = useState('newest');
  const [maxPrice, setMaxPrice] = useState('');
  const [minOvr, setMinOvr] = useState('');
  const [q, setQ] = useState('');
  const [bargainOnly, setBargainOnly] = useState(false);
  const [priceDraft, setPriceDraft] = useState<Record<string, string>>({});

  const loadMarket = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (season) params.set('season', season);
      if (pos) params.set('pos', pos);
      if (sort) params.set('sort', sort);
      if (maxPrice) params.set('maxPrice', maxPrice);
      if (minOvr) params.set('minOvr', minOvr);
      if (q.trim()) params.set('q', q.trim());
      if (bargainOnly) params.set('bargain', '1');
      params.set('limit', '120');
      const res = await api.get<MarketResponse>(`/api/market?${params.toString()}`);
      setItems(res.items);
      setTotal(res.total);
      setActiveCount(res.activeCount);
      setAiClubs(res.aiClubs);
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载市场失败', 'err');
    } finally {
      setLoading(false);
    }
  }, [season, pos, sort, maxPrice, minOvr, q, bargainOnly, notify]);

  const loadMine = useCallback(async () => {
    try {
      const res = await api.get<{ items: ListingDto[] }>('/api/market/mine');
      setMine(res.items);
    } catch (e) {
      notify(e instanceof Error ? e.message : '加载我的挂牌失败', 'err');
    }
  }, [notify]);

  useEffect(() => {
    if (tab === 'market') void loadMarket();
    if (tab === 'mine') void loadMine();
  }, [tab, loadMarket, loadMine, state.ep, state.cards.length]);

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    setBusy(true);
    try {
      await fn();
      notify(okMsg, 'ok');
      await refresh();
      if (tab === 'mine') await loadMine();
      else await loadMarket();
    } catch (e) {
      notify(e instanceof Error ? e.message : '操作失败', 'err');
    } finally {
      setBusy(false);
    }
  };

  const sellCards = useMemo(
    () => [...state.cards].sort((a, b) => ovrOf(b) - ovrOf(a)),
    [state.cards],
  );

  const priceFor = (uid: string, fallback: number): string => priceDraft[uid] ?? String(fallback);

  const doList = (uid: string, fallback: number) => {
    const price = Number(priceFor(uid, fallback));
    if (!Number.isFinite(price) || price <= 0) {
      notify('请输入有效价格', 'err');
      return;
    }
    void run(() => api.post('/api/market/list', { uid, price }), `已挂牌，价格 ${fmtEp(price)} EP`);
  };

  const doQuickSell = (uid: string, name: string, price: number) => {
    if (!window.confirm(`确认以 ${fmtEp(price)} EP 快速出售 ${name}？`)) return;
    void run(() => api.post('/api/market/quick-sell', { uid }), `已出售 ${name}，获得 ${fmtEp(price)} EP`);
  };

  return (
    <div className="page market-page">
      <div className="tabs">
        <button type="button" className={`tab ${tab === 'market' ? 'active' : ''}`} onClick={() => setTab('market')}>转会市场</button>
        <button type="button" className={`tab ${tab === 'sell' ? 'active' : ''}`} onClick={() => setTab('sell')}>出售球员</button>
        <button type="button" className={`tab ${tab === 'mine' ? 'active' : ''}`} onClick={() => setTab('mine')}>我的挂牌（{mine.length}）</button>
        <span className="tabs-spacer" />
        <span className="muted small">我的 EP：<b className="ep">{fmtEp(state.ep)}</b></span>
      </div>

      {tab === 'market' && (
        <>
          <section className="panel filter-bar">
            <select className="select" value={season} onChange={e => setSeason(e.target.value)}>
              <option value="">全部赛季</option>
              {Object.entries(SEASONS).map(([k, v]) => <option key={k} value={k}>{v.label} · {v.full}</option>)}
            </select>
            <select className="select" value={pos} onChange={e => setPos(e.target.value)}>
              <option value="">全部位置</option>
              {POSITIONS.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
            <select className="select" value={sort} onChange={e => setSort(e.target.value)}>
              <option value="newest">最新上架</option>
              <option value="value">性价比优先</option>
              <option value="price_asc">价格从低到高</option>
              <option value="price_desc">价格从高到低</option>
              <option value="ovr_desc">总评从高到低</option>
            </select>
            <input className="input" type="number" placeholder="最高价" value={maxPrice} onChange={e => setMaxPrice(e.target.value)} />
            <input className="input" type="number" placeholder="最低总评" value={minOvr} onChange={e => setMinOvr(e.target.value)} />
            <input className="input" placeholder="搜索球员/俱乐部/国家" value={q} onChange={e => setQ(e.target.value)} />
            <label className="check-label">
              <input type="checkbox" checked={bargainOnly} onChange={e => setBargainOnly(e.target.checked)} /> 只看捡漏
            </label>
            <button type="button" className="btn" disabled={loading} onClick={() => void loadMarket()}>刷新</button>
          </section>
          <p className="muted small">
            共 {total} 条在售（市场活跃 {activeCount} 条），<b className="bold-ai">AI 经理/做市商 {aiClubs} 家在线交易</b>。
            现价随真实成交浮动（买入抬价、卖出压价，单日 ±20% 封顶，隔日向基准价回归）；系统市场自动补货，买入不另收手续费，俱乐部间交易卖方承担 10%。
          </p>
          {loading ? <div className="loading">加载中…</div> : (
            <div className="tile-grid">
              {items.map(l => {
                const own = l.sellerClubId === data.club.id;
                const afford = state.ep >= l.price;
                return (
                  <div className="market-item" key={l.id}>
                    <PlayerTile
                      def={l.def ?? { name: l.defId, season: '06W', pos: '?', ovr: 0, club: '', nation: '', traits: [] }}
                      enh={l.enh}
                      level={l.card?.level ?? 1}
                      totalOvr={l.totalOvr}
                      contract={l.card?.contract}
                      stamina={l.card?.stamina}
                      injury={l.card?.injury ?? 0}
                      corner={l.bargain ? <span className="badge hot">捡漏</span> : l.source === 'club' ? <span className="badge">玩家</span> : null}
                    />
                    <div className="price-row">
                      <div>
                        <b className="price">{fmtEp(l.price)}</b>
                        <span className="muted small">
                          {' '}现价 <span className={`trend ${l.trend}`}>{l.trend === 'up' ? '▲' : l.trend === 'down' ? '▼' : '–'} {fmtEp(l.currentPrice)}</span>
                          {' '}· 基准 {fmtEp(l.marketValue)}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn primary small"
                        disabled={busy || own || !afford}
                        title={own ? '这是你自己挂牌的球员' : !afford ? 'EP 不足' : ''}
                        onClick={() => {
                          if (!window.confirm(`确认花费 ${fmtEp(l.price)} EP 购买 ${l.def?.name}？`)) return;
                          void run(() => api.post('/api/market/buy', { listingId: l.id }), `已购入 ${l.def?.name}`);
                        }}
                      >
                        {own ? '自己的' : afford ? '购买' : 'EP不足'}
                      </button>
                    </div>
                    <div className="muted tiny">卖家：{l.sellerName ?? '系统市场'}</div>
                  </div>
                );
              })}
              {items.length === 0 && <div className="empty">没有符合条件的球员</div>}
            </div>
          )}
        </>
      )}

      {tab === 'sell' && (
        <>
          <p className="muted small">
            挂牌后球员卡进入托管，成交后扣除 10% 手续费到账；挂牌价需在现价的 50%–250% 之间（现价随市场成交浮动，可在市场页看涨跌）。快速出售按基准价 82% 立即成交（会压低该卡现价）。首发中的球员会被自动移出首发。
          </p>
          <div className="tile-grid">
            {sellCards.map(card => {
              const def = defOf(card);
              const mv = marketValue(def, card.enh);
              const qs = sellValue(card);
              const inSquad = Object.values(state.squad).includes(card.uid);
              return (
                <div className="market-item" key={card.uid}>
                  <PlayerTile
                    def={def}
                    enh={card.enh}
                    level={card.level}
                    totalOvr={ovrOf(card)}
                    contract={card.contract}
                    stamina={card.stamina}
                    injury={card.injury}
                    corner={inSquad ? <span className="badge ok">首发</span> : null}
                  />
                  <div className="sell-controls">
                    <label className="small">
                      挂牌价（基准 {fmtEp(mv)}，需在现价 50%–250%）
                      <input
                        className="input"
                        type="number"
                        value={priceFor(card.uid, mv)}
                        onChange={e => setPriceDraft(prev => ({ ...prev, [card.uid]: e.target.value }))}
                      />
                    </label>
                    <div className="row gap">
                      <button type="button" className="btn primary small" disabled={busy} onClick={() => doList(card.uid, mv)}>
                        挂牌出售
                      </button>
                      <button type="button" className="btn small" disabled={busy} onClick={() => doQuickSell(card.uid, def.name, qs)}>
                        快速卖 {fmtEp(qs)}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {tab === 'mine' && (
        <>
          {mine.length === 0 ? <div className="empty">目前没有在售挂牌</div> : (
            <div className="tile-grid">
              {mine.map(l => (
                <div className="market-item" key={l.id}>
                  <PlayerTile
                    def={l.def ?? { name: l.defId, season: '06W', pos: '?', ovr: 0, club: '', nation: '', traits: [] }}
                    enh={l.enh}
                    level={l.card?.level ?? 1}
                    totalOvr={l.totalOvr}
                    corner={l.bargain ? <span className="badge hot">捡漏</span> : null}
                  />
                  <div className="price-row">
                    <b className="price">{fmtEp(l.price)}</b>
                    <button
                      type="button"
                      className="btn small danger-outline"
                      disabled={busy}
                      onClick={() => void run(() => api.post('/api/market/cancel', { listingId: l.id }), '已下架，球员卡退回俱乐部')}
                    >
                      下架
                    </button>
                  </div>
                  <div className="muted tiny">上架时间：{new Date(l.createdAt).toLocaleString('zh-CN')}</div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {busy && <div className="busy-line">处理中…</div>}
    </div>
  );
}
