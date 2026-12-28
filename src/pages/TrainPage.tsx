import { useMemo, useState } from 'react';
import { api, fmtEp } from '../api';
import type { StateResponse } from '../api';
import { PlayerTile } from '../components/PlayerTile';
import {
  MAX_LEVEL, defOf, expNeeded, ovrOf, renewCost, statsOf,
} from '../game/engine';
import { TRAITS } from '../game/traits';
import type { StatKey } from '../game/types';
import { STAT_KEYS, STAT_LABELS } from '../game/types';

interface Props {
  data: StateResponse;
  refresh: () => Promise<void>;
  notify: (msg: string, kind?: 'ok' | 'err') => void;
}

export function TrainPage({ data, refresh, notify }: Props) {
  const { state } = data;
  const cards = useMemo(
    () => [...state.cards].sort((a, b) => ovrOf(b) - ovrOf(a)),
    [state.cards],
  );
  const [selectedUid, setSelectedUid] = useState<string | null>(cards[0]?.uid ?? null);
  const [busy, setBusy] = useState(false);

  const selected = cards.find(c => c.uid === selectedUid) ?? null;
  const def = selected ? defOf(selected) : null;
  const starterUids = useMemo(
    () => new Set(Object.values(state.squad).filter((v): v is string => typeof v === 'string')),
    [state.squad],
  );

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    setBusy(true);
    try {
      await fn();
      notify(okMsg, 'ok');
      await refresh();
    } catch (e) {
      notify(e instanceof Error ? e.message : '操作失败', 'err');
    } finally {
      setBusy(false);
    }
  };

  const addGrowth = (stat: StatKey) => {
    if (!selected) return;
    void run(() => api.post('/api/growth', { uid: selected.uid, stat }), `${STAT_LABELS[stat]} +1`);
  };

  const renew = () => {
    if (!selected || !def) return;
    const cost = renewCost(selected);
    if (!window.confirm(`花费 ${fmtEp(cost)} EP 与 ${def.name} 续约至 40 场？`)) return;
    void run(() => api.post('/api/contract/renew', { uid: selected.uid }), `${def.name} 已续约至 40 场`);
  };

  const totalGrowthPts = state.cards.reduce((s, c) => s + c.growthPts, 0);
  const lowContract = state.cards.filter(c => c.contract <= 5 && starterUids.has(c.uid));

  return (
    <div className="page train-page">
      <div className="row space-between">
        <div>
          <h2>球员养成</h2>
          <p className="muted">比赛给首发球员加经验升级，每升 1 级全属性 +1 并获得 1 点成长点；合同随首发比赛消耗，体力随比赛下降，需要轮换或续约。</p>
        </div>
        <div className="ep-big">EP <b>{fmtEp(state.ep)}</b></div>
      </div>

      {lowContract.length > 0 && (
        <div className="warn-box">
          合同告急：{lowContract.map(c => `${defOf(c).name}(${c.contract})`).join('、')}
        </div>
      )}

      <div className="two-col">
        <section className="panel">
          <div className="panel-head">
            <h2>选择球员</h2>
            <span className="muted small">可用成长点：{totalGrowthPts}</span>
          </div>
          <div className="tile-grid">
            {cards.map(card => (
              <PlayerTile
                key={card.uid}
                def={defOf(card)}
                enh={card.enh}
                level={card.level}
                totalOvr={ovrOf(card)}
                contract={card.contract}
                stamina={card.stamina}
                injury={card.injury}
                selected={card.uid === selectedUid}
                onClick={() => setSelectedUid(card.uid)}
                corner={card.growthPts > 0 ? <span className="badge hot">成长点 {card.growthPts}</span> : starterUids.has(card.uid) ? <span className="badge ok">首发</span> : null}
                compact
              />
            ))}
          </div>
        </section>

        <section className="panel">
          {selected && def ? (
            <>
              <div className="panel-head"><h2>{def.name} · 养成详情</h2></div>
              <div className="detail-top">
                <PlayerTile def={def} enh={selected.enh} level={selected.level} totalOvr={ovrOf(selected)} contract={selected.contract} stamina={selected.stamina} injury={selected.injury} />
                <div className="detail-info">
                  <div>等级：<b>{selected.level}</b> / {MAX_LEVEL}（全属性 +{selected.level - 1 + selected.enh}）</div>
                  <div className="exp-bar">
                    <div className="exp-fill" style={{ width: `${selected.level >= MAX_LEVEL ? 100 : Math.min(100, (selected.exp / expNeeded(selected.level)) * 100)}%` }} />
                  </div>
                  <div className="muted small">
                    {selected.level >= MAX_LEVEL ? '已满级' : `经验 ${selected.exp} / ${expNeeded(selected.level)}`} · 成长点 <b>{selected.growthPts}</b>
                  </div>
                  <div>合同：<b>{selected.contract}</b> / 40 场 · 体力：<b>{selected.stamina}</b> / 100{selected.injury > 0 ? ` · 伤停 ${selected.injury} 场` : ''}</div>
                  <div className="traits-line">
                    {def.traits.length ? def.traits.map(t => (
                      <span className="trait-tag" key={t} title={TRAITS[t].desc}>{TRAITS[t].name}</span>
                    )) : <span className="muted small">无隐藏特性</span>}
                  </div>
                  <div className="row gap">
                    <button
                      type="button"
                      className="btn primary"
                      disabled={busy || selected.contract >= 40 || state.ep < renewCost(selected)}
                      onClick={renew}
                    >
                      续约至 40 场（{fmtEp(renewCost(selected))} EP）
                    </button>
                  </div>
                </div>
              </div>

              <h3>属性与成长点</h3>
              <div className="growth-grid">
                {STAT_KEYS.map(stat => (
                  <div className="growth-cell" key={stat}>
                    <div className="growth-head">
                      <span>{STAT_LABELS[stat]}</span>
                      <b>{statsOf(selected)[stat]}</b>
                    </div>
                    <div className="muted tiny">成长 +{selected.growth[stat] ?? 0}/15</div>
                    <button
                      type="button"
                      className="btn small"
                      disabled={busy || selected.growthPts <= 0 || (selected.growth[stat] ?? 0) >= 15}
                      onClick={() => addGrowth(stat)}
                    >
                      +1
                    </button>
                  </div>
                ))}
              </div>
              <p className="muted small">成长点来自升级（每级 1 点），只能加点不能洗点，请谨慎分配。</p>
            </>
          ) : (
            <div className="empty">请选择一张球员卡</div>
          )}
        </section>
      </div>
      {busy && <div className="busy-line">处理中…</div>}
    </div>
  );
}
