import { useState } from 'react';
import { api, fmtEp } from '../api';
import type { OpenPackResponse, StateResponse } from '../api';
import { PlayerTile } from '../components/PlayerTile';
import { SEASONS } from '../game/data';
import { CARD_BY_ID } from '../game/data';
import { defOf, ovrOf, packPreview, packShineStats } from '../game/engine';

interface Props {
  data: StateResponse;
  refresh: () => Promise<void>;
  notify: (msg: string, kind?: 'ok' | 'err') => void;
}

export function ScoutPage({ data, refresh, notify }: Props) {
  const { state, meta } = data;
  const [busy, setBusy] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<OpenPackResponse | null>(null);
  const [history, setHistory] = useState<OpenPackResponse[]>([]);

  const openPack = async (packId: string, packName: string, price: number) => {
    if (!window.confirm(`花费 ${fmtEp(price)} EP 开启「${packName}」？`)) return;
    setBusy(packId);
    try {
      const res = await api.post<OpenPackResponse>('/api/packs/open', { packId });
      setLastResult(res);
      setHistory(prev => [res, ...prev].slice(0, 6));
      notify(`开包完成：${res.pulled.map(p => p.name).join('、')}`, 'ok');
      await refresh();
    } catch (e) {
      notify(e instanceof Error ? e.message : '开包失败', 'err');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="page scout-page">
      <div className="row space-between">
        <div>
          <h2>球探中心</h2>
          <p className="muted">用 EP 开启球探卡包获取球员卡。高 OVR 权重更高，但每次开包仍是独立随机。</p>
        </div>
        <div className="ep-big">EP <b>{fmtEp(state.ep)}</b></div>
      </div>

      <div className="pack-grid">
        {meta.packs.map(pack => {
          const afford = state.ep >= pack.price;
          return (
            <div className="panel pack-card" key={pack.id}>
              <div className="pack-head">
                <h3>{pack.name}</h3>
                <span className="pack-band">
                  {pack.season ? `【${SEASONS[pack.season as keyof typeof SEASONS]?.label ?? pack.season}】` : ''}
                  {pack.min}–{pack.max} OVR × {pack.count}
                  {pack.epBonus > 0 ? ` · 附 ${fmtEp(pack.epBonus)} EP` : ''}
                </span>
              </div>
              <p className="muted">{pack.desc}</p>
              {(() => {
                const top = packPreview(pack);
                return top.length > 0 && (
                  <div className="pack-preview">
                    <span className="muted small">可出 top：</span>
                    {top.map((t, i) => (
                      <span className="badge" key={i}>{t.name}({t.ovr})</span>
                    ))}
                  </div>
                );
              })()}
              {(() => {
                const s = packShineStats(pack);
                return (
                  <div className="pack-preview">
                    <span className="muted small">闪卡概率：</span>
                    <span className="badge shine-badge purple">紫 {s.purple}%</span>
                    <span className="badge shine-badge gold">金 {s.gold}%</span>
                    <span className="badge shine-badge green">绿 {s.green}%</span>
                  </div>
                );
              })()}
              <div className="row space-between">
                <b className="price">{fmtEp(pack.price)} EP</b>
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy !== null || !afford}
                  onClick={() => void openPack(pack.id, pack.name, pack.price)}
                >
                  {busy === pack.id ? '开包中…' : afford ? '开启卡包' : 'EP 不足'}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {lastResult?.pulled.some(p => p.shine === 'purple') && <div className="flash-overlay" />}

      {lastResult && (
        <section className="panel">
          <div className="panel-head">
            <h2>最新开包结果 · {lastResult.pack.name}</h2>
            <span className="muted small">已累计开包 {state.packsOpened} 次</span>
          </div>
          {lastResult.achievements.length > 0 && (
            <div className="unlock-box">
              {lastResult.achievements.map(a => (
                <div key={a.id}>达成成就「{a.name}」，奖励 +{fmtEp(a.reward)} EP</div>
              ))}
            </div>
          )}
          <div className="tile-grid">
            {lastResult.pulled.map(p => {
              const def = CARD_BY_ID.get(p.defId);
              if (!def) return null;
              const card = state.cards.find(c => c.uid === p.uid);
              const shineTag =
                p.shine === 'purple' ? '紫光闪现'
                : p.shine === 'gold' ? '金光闪耀'
                : p.shine === 'green' ? '绿光浮现'
                : '新卡';
              return (
                <div key={p.uid} className={`shine-card shine-${p.shine}`}>
                  <PlayerTile
                    def={def}
                    level={card?.level ?? 1}
                    enh={card?.enh ?? 0}
                    totalOvr={card ? ovrOf(card) : p.ovr}
                    corner={<span className={`badge ${p.shine !== 'none' ? 'shine-badge' : 'ok'}`}>{shineTag}</span>}
                  />
                </div>
              );
            })}
          </div>
        </section>
      )}

      {history.length > 1 && (
        <section className="panel">
          <div className="panel-head"><h2>开包记录</h2></div>
          <div className="history-list">
            {history.map((h, idx) => (
              <div className="history-row" key={idx}>
                <b>{h.pack.name}</b>
                <span className="muted">{h.pulled.map(p => `${p.name}(${p.ovr})`).join('、')}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="panel">
        <div className="panel-head"><h2>全部球员卡（{state.cards.length}）</h2></div>
        <div className="tile-grid">
          {[...state.cards]
            .sort((a, b) => ovrOf(b) - ovrOf(a))
            .slice(0, 24)
            .map(card => (
              <PlayerTile
                key={card.uid}
                def={defOf(card)}
                enh={card.enh}
                level={card.level}
                contract={card.contract}
                stamina={card.stamina}
                injury={card.injury}
                compact
              />
            ))}
        </div>
      </section>
    </div>
  );
}
