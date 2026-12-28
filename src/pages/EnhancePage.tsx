import { useMemo, useState } from 'react';
import { api, fmtEp, fmtPct } from '../api';
import type { EnhanceResponse, StateResponse } from '../api';
import { PlayerTile } from '../components/PlayerTile';
import {
  ENHANCE_RATES, MAX_ENH, defOf, enhanceChance, enhanceCost, marketValue, ovrOf, statsOf,
} from '../game/engine';
import { STAT_KEYS, STAT_LABELS } from '../game/types';

interface Props {
  data: StateResponse;
  refresh: () => Promise<void>;
  notify: (msg: string, kind?: 'ok' | 'err') => void;
}

export function EnhancePage({ data, refresh, notify }: Props) {
  const { state } = data;
  const cards = useMemo(() => [...state.cards].sort((a, b) => ovrOf(b) - ovrOf(a)), [state.cards]);
  const [selectedUid, setSelectedUid] = useState<string | null>(cards[0]?.uid ?? null);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<EnhanceResponse | null>(null);

  const selected = cards.find(c => c.uid === selectedUid) ?? null;
  const def = selected ? defOf(selected) : null;
  const cost = selected ? enhanceCost(selected) : 0;
  const chance = selected ? enhanceChance(selected.enh) : 0;
  const mv = selected && def ? marketValue(def, selected.enh) : 0;

  const enhance = async () => {
    if (!selected || !def) return;
    if (!window.confirm(`花费 ${fmtEp(cost)} EP 强化 ${def.name}？成功率 ${fmtPct(chance)}，失败可能掉 1 级。`)) return;
    setBusy(true);
    try {
      const res = await api.post<EnhanceResponse>('/api/enhance', { uid: selected.uid });
      setLast(res);
      notify(res.text, res.ok ? 'ok' : 'err');
      for (const a of res.achievements) notify(`达成成就「${a.name}」，奖励 +${fmtEp(a.reward)} EP`, 'ok');
      await refresh();
    } catch (e) {
      notify(e instanceof Error ? e.message : '强化失败', 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page enhance-page">
      <div className="row space-between">
        <div>
          <h2>球员强化</h2>
          <p className="muted">消耗 EP 强化球员卡（+1 ~ +{MAX_ENH}），成功率逐级下降；失败 60% 掉 1 级、40% 保持不变。</p>
        </div>
        <div className="ep-big">EP <b>{fmtEp(state.ep)}</b></div>
      </div>

      <div className="two-col">
        <section className="panel">
          <div className="panel-head"><h2>选择要强化的球员</h2></div>
          <div className="tile-grid">
            {cards.map(card => (
              <PlayerTile
                key={card.uid}
                def={defOf(card)}
                enh={card.enh}
                level={card.level}
                totalOvr={ovrOf(card)}
                selected={card.uid === selectedUid}
                onClick={() => { setSelectedUid(card.uid); setLast(null); }}
                compact
              />
            ))}
          </div>
        </section>

        <section className="panel">
          {selected && def ? (
            <>
              <div className="panel-head"><h2>强化详情</h2></div>
              <div className="enhance-hero">
                <PlayerTile def={def} enh={selected.enh} level={selected.level} totalOvr={ovrOf(selected)} />
                <div className="enhance-info">
                  <div className="enhance-line">当前强化：<b>+{selected.enh}</b> → 成功后 <b>+{Math.min(MAX_ENH, selected.enh + 1)}</b></div>
                  <div className="enhance-line">成功率：<b>{selected.enh >= MAX_ENH ? '已满级' : fmtPct(chance)}</b></div>
                  <div className="enhance-line">费用：<b>{fmtEp(cost)} EP</b></div>
                  <div className="enhance-line">当前参考价：<b>{fmtEp(mv)} EP</b></div>
                  <button
                    type="button"
                    className="btn primary"
                    disabled={busy || selected.enh >= MAX_ENH || state.ep < cost}
                    onClick={() => void enhance()}
                  >
                    {selected.enh >= MAX_ENH ? '已强化到上限' : state.ep < cost ? 'EP 不足' : '强化'}
                  </button>
                </div>
              </div>
              {last && (
                <div className={last.ok ? 'result-box ok' : 'result-box bad'}>
                  {last.text}（成功 +{last.after - last.before}，花费 {fmtEp(last.cost)} EP）
                </div>
              )}
              <h3>强化后属性</h3>
              <div className="stat-table">
                {STAT_KEYS.map(k => (
                  <div className="stat-cell" key={k}>
                    <span>{STAT_LABELS[k]}</span>
                    <b>{statsOf({ ...selected, enh: Math.min(MAX_ENH, selected.enh + 1) })[k]}</b>
                    <em>当前 {statsOf(selected)[k]}</em>
                  </div>
                ))}
              </div>
              <h3>各等级成功率</h3>
              <div className="rates-row">
                {ENHANCE_RATES.map((r, i) => (
                  <div key={i} className={`rate-cell ${i === selected.enh ? 'active' : ''}`}>
                    <span>+{i}→+{i + 1}</span>
                    <b>{Math.round(r * 100)}%</b>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="empty">请选择一张球员卡</div>
          )}
        </section>
      </div>

      <section className="panel">
        <div className="panel-head"><h2>强化记录</h2></div>
        {state.enhanceLog.length === 0 ? <div className="empty">还没有强化记录</div> : (
          <div className="history-list">
            {state.enhanceLog.map(item => (
              <div className="history-row" key={item.id}>
                <span className={item.ok ? 'ok-text' : 'bad-text'}>{item.ok ? '成功' : '失败'}</span>
                <span>{item.text}</span>
                <span className="muted small">{item.at ? new Date(item.at).toLocaleString('zh-CN') : ''}</span>
              </div>
            ))}
          </div>
        )}
      </section>
      {busy && <div className="busy-line">强化中…</div>}
    </div>
  );
}
