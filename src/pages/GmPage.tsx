import { useEffect, useMemo, useState } from 'react';
import { api, fmtEp } from '../api';
import type { StateResponse } from '../api';
import { CARDS } from '../game/data';
import { defOf, marketValue, ovrOf } from '../game/engine';
import type { CardDef, Season } from '../game/types';

interface Props {
  data: StateResponse;
  refresh: () => Promise<void>;
  notify: (msg: string, kind?: 'ok' | 'err') => void;
}

const SEASONS: (Season | '')[] = [
  '', '2017', '16EC', '10U', '08E', '06U', '06W', 'EL', 'WL', 'KL02', 'CN02',
];

export function GmPage({ data, refresh, notify }: Props) {
  const { state } = data;
  const [busy, setBusy] = useState(false);

  // EP
  const [epDelta, setEpDelta] = useState('100000');
  const [epSet, setEpSet] = useState('9999999');

  // 发卡
  const [cardQuery, setCardQuery] = useState('');
  const [cardSeason, setCardSeason] = useState<Season | ''>('');
  const [selectedDefId, setSelectedDefId] = useState<string | null>(null);
  const [grantEnh, setGrantEnh] = useState(0);
  const [grantLevel, setGrantLevel] = useState(1);
  const [grantCount, setGrantCount] = useState(1);

  // 改卡
  const [ownQuery, setOwnQuery] = useState('');
  const [selectedUid, setSelectedUid] = useState<string | null>(null);

  // 赛季
  const [division, setDivision] = useState(state.season.division);
  const [points, setPoints] = useState(state.season.points);

  // 市场
  const [mult, setMult] = useState('1');

  useEffect(() => {
    setDivision(state.season.division);
    setPoints(state.season.points);
  }, [state.season.division, state.season.points]);

  useEffect(() => {
    if (selectedUid && !state.cards.some(c => c.uid === selectedUid)) {
      setSelectedUid(null);
    }
  }, [state.cards, selectedUid]);

  const run = async (fn: () => Promise<unknown>, okMsg?: string) => {
    setBusy(true);
    try {
      await fn();
      if (okMsg) notify(okMsg, 'ok');
      await refresh();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'GM 操作失败', 'err');
    } finally {
      setBusy(false);
    }
  };

  const selectedDef: CardDef | null = useMemo(
    () => (selectedDefId ? CARDS.find(c => c.id === selectedDefId) ?? null : null),
    [selectedDefId],
  );

  const cardResults = useMemo(() => {
    const q = cardQuery.trim().toLowerCase();
    const out: CardDef[] = [];
    for (const def of CARDS) {
      if (cardSeason && def.season !== cardSeason) continue;
      if (q && !(
        def.name.toLowerCase().includes(q)
        || def.club.toLowerCase().includes(q)
        || def.nation.toLowerCase().includes(q)
      )) continue;
      out.push(def);
    }
    out.sort((a, b) => b.ovr - a.ovr || a.name.localeCompare(b.name, 'zh'));
    return out.slice(0, 40);
  }, [cardQuery, cardSeason]);

  const ownCards = useMemo(() => {
    const q = ownQuery.trim().toLowerCase();
    return state.cards
      .map(card => ({ card, def: defOf(card) }))
      .filter(({ def }) => !q || (
        def.name.toLowerCase().includes(q)
        || def.season.toLowerCase().includes(q)
        || def.club.toLowerCase().includes(q)
      ))
      .sort((a, b) => ovrOf(b.card) - ovrOf(a.card) || b.card.enh - a.card.enh);
  }, [state.cards, ownQuery]);

  const selectedOwn = selectedUid
    ? ownCards.find(x => x.card.uid === selectedUid) ?? null
    : null;

  const doGrantEpDelta = (delta: number) => {
    void run(() => api.post('/api/gm/ep', { delta }), `EP ${delta >= 0 ? '+' : ''}${fmtEp(delta)}`);
  };

  const doSetEp = () => {
    const n = Number(epSet);
    if (!Number.isFinite(n)) { notify('请输入数字', 'err'); return; }
    void run(() => api.post('/api/gm/ep', { set: n }), `EP 已设为 ${fmtEp(n)}`);
  };

  const doGrantCard = () => {
    if (!selectedDef) { notify('请先在左侧搜索并选择一张卡', 'err'); return; }
    void run(() => api.post('/api/gm/cards', {
      defId: selectedDef.id,
      enh: grantEnh,
      level: grantLevel,
      count: grantCount,
    }), `已发放 ${grantCount} 张 ${selectedDef.name} (+${grantEnh})`);
  };

  const patchOwn = (patch: Record<string, number>, okMsg: string) => {
    if (!selectedOwn) return;
    void run(() => api.post('/api/gm/cards/update', {
      uid: selectedOwn.card.uid,
      ...patch,
    }), okMsg);
  };

  const deleteOwn = () => {
    if (!selectedOwn) return;
    if (!window.confirm(`确认删除 ${selectedOwn.def.name}？删除后无法恢复，也不会返还 EP。`)) return;
    void run(() => api.post('/api/gm/cards/delete', { uid: selectedOwn.card.uid }), '已删除该卡');
  };

  const maxAll = () => {
    if (!window.confirm('确认把俱乐部全部球员卡设为：+10 满强化、10 级、合同 40、成长点 99、满体力、无伤病？')) return;
    void run(() => api.post('/api/gm/cards/max-all', {}), '全部球员卡已拉满');
  };

  const saveSeason = () => {
    void run(() => api.post('/api/gm/season', {
      division,
      points,
    }), `已设为 ${data.meta.divisions.find(d => d.id === division)?.name ?? division} · ${points} 分`);
  };

  const setMarketMult = (value: number, label: string) => {
    if (!Number.isFinite(value)) { notify('请输入数字', 'err'); return; }
    void run(() => api.post('/api/gm/market/mult', { mult: value }), label);
  };

  return (
    <div className="page gm-page">
      <section className="panel">
        <div className="panel-head">
          <h2>GM 控制台</h2>
          <span className="muted small">仅 admin scope 可用 · 所有操作记录审计日志 · 请勿把 admin Token 交给不可信的 AI</span>
        </div>
        <div className="overview-grid">
          <div className="stat-box"><span>当前 EP</span><b>{fmtEp(state.ep)}</b></div>
          <div className="stat-box"><span>球员卡</span><b>{state.cards.length}</b></div>
          <div className="stat-box"><span>联赛级别</span><b>{data.meta.division.name}</b></div>
          <div className="stat-box"><span>联赛积分</span><b>{state.season.points}</b></div>
        </div>
        <div className="row gap" style={{ marginTop: 12 }}>
          <input
            className="input"
            style={{ width: 140 }}
            value={epDelta}
            onChange={e => setEpDelta(e.target.value)}
            placeholder="增减 EP"
            inputMode="numeric"
          />
          <button type="button" className="btn small" disabled={busy} onClick={() => doGrantEpDelta(Number(epDelta) || 0)}>
            {Number(epDelta) >= 0 ? '+' : ''}{fmtEp(Number(epDelta) || 0)}
          </button>
          <button type="button" className="btn small" disabled={busy} onClick={() => doGrantEpDelta(10000)}>+1 万</button>
          <button type="button" className="btn small primary" disabled={busy} onClick={() => doGrantEpDelta(100000)}>+10 万</button>
          <button type="button" className="btn small" disabled={busy} onClick={() => doGrantEpDelta(1000000)}>+100 万</button>
          <button type="button" className="btn small" disabled={busy} onClick={() => doGrantEpDelta(10000000)}>+1000 万</button>
          <span className="muted">|</span>
          <input
            className="input"
            style={{ width: 150 }}
            value={epSet}
            onChange={e => setEpSet(e.target.value)}
            placeholder="直接设为 EP"
            inputMode="numeric"
          />
          <button type="button" className="btn small" disabled={busy} onClick={doSetEp}>设为该值</button>
          <button type="button" className="btn small danger-outline" disabled={busy} onClick={() => doGrantEpDelta(-state.ep)}>清零</button>
        </div>
      </section>

      <div className="two-col">
        <section className="panel">
          <div className="panel-head">
            <h2>GM 发卡</h2>
            <span className="muted small">全卡池 {CARDS.length} 张，可搜索名字 / 俱乐部 / 国家</span>
          </div>
          <div className="row gap">
            <input
              className="input"
              style={{ flex: 1, minWidth: 160 }}
              placeholder="搜索球员，如：梅西 / 巴萨 / 巴西"
              value={cardQuery}
              onChange={e => setCardQuery(e.target.value)}
            />
            <select
              className="select"
              value={cardSeason}
              onChange={e => setCardSeason(e.target.value as Season | '')}
            >
              {SEASONS.map(s => <option key={s || 'all'} value={s}>{s || '全部赛季'}</option>)}
            </select>
          </div>
          <div className="gm-scroll" style={{ marginTop: 10 }}>
            <table className="table">
              <thead>
                <tr><th>球员</th><th>赛季</th><th>位置</th><th>OVR</th><th>俱乐部</th></tr>
              </thead>
              <tbody>
                {cardResults.map(def => (
                  <tr
                    key={def.id}
                    className={selectedDefId === def.id ? 'self-row' : ''}
                    style={{ cursor: 'pointer' }}
                    onClick={() => setSelectedDefId(def.id)}
                  >
                    <td>{def.name}</td>
                    <td>{def.season}</td>
                    <td>{def.pos}</td>
                    <td><b>{def.ovr}</b></td>
                    <td className="muted small">{def.club}</td>
                  </tr>
                ))}
                {cardResults.length === 0 && (
                  <tr><td colSpan={5} className="empty small">没有匹配的卡</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {selectedDef && (
            <div className="gm-selected">
              <div className="row space-between">
                <div>
                  <b>{selectedDef.name}</b>
                  <span className="muted small"> {selectedDef.season} · {selectedDef.pos} · OVR {selectedDef.ovr} · {selectedDef.club}</span>
                  <div className="muted tiny">0 强化基准身价 {fmtEp(marketValue(selectedDef, 0))} EP</div>
                </div>
                <span className="badge ok">已选中</span>
              </div>
              <div className="row gap" style={{ marginTop: 8 }}>
                <label className="muted small">强化
                  <select className="select" value={grantEnh} onChange={e => setGrantEnh(Number(e.target.value))}>
                    {Array.from({ length: 11 }, (_, i) => <option key={i} value={i}>+{i}</option>)}
                  </select>
                </label>
                <label className="muted small">等级
                  <select className="select" value={grantLevel} onChange={e => setGrantLevel(Number(e.target.value))}>
                    {Array.from({ length: 10 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1} 级</option>)}
                  </select>
                </label>
                <label className="muted small">数量
                  <input
                    className="input"
                    style={{ width: 70 }}
                    type="number"
                    min={1}
                    max={50}
                    value={grantCount}
                    onChange={e => setGrantCount(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
                  />
                </label>
                <button type="button" className="btn primary" disabled={busy} onClick={doGrantCard}>
                  发送到我的俱乐部
                </button>
              </div>
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>我的球员卡</h2>
            <span className="muted small">点一行选中后修改 · 共 {state.cards.length} 张</span>
          </div>
          <div className="row gap">
            <input
              className="input"
              style={{ flex: 1, minWidth: 160 }}
              placeholder="搜索我的卡（名字 / 赛季 / 俱乐部）"
              value={ownQuery}
              onChange={e => setOwnQuery(e.target.value)}
            />
            <button type="button" className="btn small danger-outline" disabled={busy} onClick={maxAll}>
              全队拉满
            </button>
          </div>
          <div className="gm-scroll" style={{ marginTop: 10 }}>
            <table className="table">
              <thead>
                <tr><th>球员</th><th>赛季</th><th>总评</th><th>强化</th><th>等级</th><th>合同</th></tr>
              </thead>
              <tbody>
                {ownCards.slice(0, 150).map(({ card, def }) => (
                  <tr
                    key={card.uid}
                    className={selectedUid === card.uid ? 'self-row' : ''}
                    style={{ cursor: 'pointer' }}
                    onClick={() => setSelectedUid(card.uid)}
                  >
                    <td>{def.name}</td>
                    <td>{def.season}</td>
                    <td><b>{ovrOf(card)}</b></td>
                    <td>+{card.enh}</td>
                    <td>{card.level}</td>
                    <td>{card.contract}</td>
                  </tr>
                ))}
                {ownCards.length === 0 && (
                  <tr><td colSpan={6} className="empty small">没有匹配的卡</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {selectedOwn ? (
            <div className="gm-selected">
              <div className="row space-between">
                <div>
                  <b>{selectedOwn.def.name}</b>
                  <span className="muted small"> {selectedOwn.def.season} · 总评 {ovrOf(selectedOwn.card)} · 强化 +{selectedOwn.card.enh} · {selectedOwn.card.level} 级 · 合同 {selectedOwn.card.contract}</span>
                </div>
                <span className="badge ok">已选中</span>
              </div>
              <div className="row gap" style={{ marginTop: 8 }}>
                <button type="button" className="btn small" disabled={busy} onClick={() => patchOwn({ enh: 10 }, '已设 +10 强化')}>满强化 +10</button>
                <button type="button" className="btn small" disabled={busy} onClick={() => patchOwn({ level: 10, exp: 0 }, '已设 10 级')}>满级 10</button>
                <button type="button" className="btn small" disabled={busy} onClick={() => patchOwn({ contract: 40 }, '合同已续满 40 场')}>满合同 40</button>
                <button type="button" className="btn small" disabled={busy} onClick={() => patchOwn({ growthPts: 99 }, '成长点已设 99')}>成长点 99</button>
                <button type="button" className="btn small" disabled={busy} onClick={() => patchOwn({ stamina: 100, injury: 0 }, '已治愈/回满体力')}>治愈 + 满体力</button>
                <button type="button" className="btn small danger-outline" disabled={busy} onClick={deleteOwn}>删除卡</button>
              </div>
            </div>
          ) : (
            <div className="muted small" style={{ marginTop: 8 }}>在上表点选一张卡后可执行：满强化 / 满级 / 满合同 / 成长点 / 治愈 / 删除。</div>
          )}
        </section>
      </div>

      <div className="two-col">
        <section className="panel">
          <div className="panel-head">
            <h2>赛季进度</h2>
            <span className="muted small">直接改联赛级别与积分</span>
          </div>
          <div className="form-stack">
            <div className="row gap">
              <label className="muted small">联赛级别
                <select className="select" value={division} onChange={e => setDivision(Number(e.target.value))}>
                  {data.meta.divisions.map(d => (
                    <option key={d.id} value={d.id}>{d.id}. {d.name}（目标 {d.target} 分）</option>
                  ))}
                </select>
              </label>
              <label className="muted small">积分
                <input
                  className="input"
                  style={{ width: 80 }}
                  type="number"
                  min={0}
                  max={999}
                  value={points}
                  onChange={e => setPoints(Math.max(0, Math.min(999, Number(e.target.value) || 0)))}
                />
              </label>
              <button type="button" className="btn primary" disabled={busy} onClick={saveSeason}>保存赛季设置</button>
            </div>
            <div className="muted small">
              当前杯赛：{state.season.cupActive ? data.meta.cupRoundName : '未参赛'} · 杯赛冠军 {state.season.cupsWon} 次 · 本季 {state.season.wins}胜 {state.season.draws}平 {state.season.losses}负
            </div>
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>市场操控</h2>
            <span className="muted small">改全市场现价系数 mult（0.5 - 2.5，1.0 为基准价），同时清当日涨跌</span>
          </div>
          <div className="row gap">
            <input
              className="input"
              style={{ width: 110 }}
              type="number"
              step={0.1}
              min={0.5}
              max={2.5}
              value={mult}
              onChange={e => setMult(e.target.value)}
            />
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => setMarketMult(Number(mult), `全市场 mult 已设为 ${Number(mult)}`)}
            >
              全部设为该系数
            </button>
            <button type="button" className="btn small" disabled={busy} onClick={() => setMarketMult(1, '全市场价格已重置为基准价 ×1.0')}>重置 ×1.0</button>
            <button type="button" className="btn small" disabled={busy} onClick={() => setMarketMult(1.5, '全市场通胀 ×1.5')}>通胀 ×1.5</button>
            <button type="button" className="btn small" disabled={busy} onClick={() => setMarketMult(0.7, '全市场暴跌 ×0.7')}>暴跌 ×0.7</button>
          </div>
          <p className="muted small" style={{ marginTop: 8 }}>
            市场现价 = 基准身价 × mult；实时成交、AI 做市商与每场赛后的回归 tick 会继续改变 mult。适用于整蛊或测试市场机制。
          </p>
        </section>
      </div>

      {busy && <div className="busy-line">GM 操作中…</div>}
    </div>
  );
}
