import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import type { StateResponse } from '../api';
import { PlayerTile } from '../components/PlayerTile';
import { CARD_BY_ID, SEASONS } from '../game/data';
import { cardEffOvr, defOf, ovrOf } from '../game/engine';
import {
  DEFAULT_BOARD_IDS, FORMATIONS, FORMATION_IDS, boardById,
} from '../game/tactics';
import type {
  SlotParticipation, TacticBoard,
} from '../game/types';

interface Props {
  data: StateResponse;
  refresh: () => Promise<void>;
  notify: (msg: string, kind?: 'ok' | 'err') => void;
}

function Slider({
  label, hint, value, onChange, left, right,
}: {
  label: string;
  hint?: string;
  value: number;
  onChange: (v: number) => void;
  left: string;
  right: string;
}) {
  return (
    <label className="slider-row" title={hint}>
      <div className="slider-head">
        <span>{label}</span>
        <b>{value}</b>
      </div>
      <input
        type="range"
        min={0}
        max={100}
        value={value}
        onChange={e => onChange(Number(e.target.value))}
      />
      <div className="slider-hint"><span>{left}</span><span>{right}</span></div>
    </label>
  );
}

function Seg({
  label, value, options, onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  return (
    <div className="seg-row">
      <span className="seg-label">{label}</span>
      <div className="seg-group">
        {options.map(o => (
          <button
            key={o.value}
            type="button"
            className={`seg-btn ${value === o.value ? 'active' : ''}`}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function SquadPage({ data, refresh, notify }: Props) {
  const { state, analysis } = data;
  const formation = state.formation;
  const slots = FORMATIONS[formation].slots;
  const byUid = useMemo(() => new Map(state.cards.map(c => [c.uid, c])), [state.cards]);
  const activeBoard = boardById(state.boards, state.tactics.boardId);
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [draftBoard, setDraftBoard] = useState<TacticBoard>({ ...activeBoard });
  const [saveName, setSaveName] = useState(`${activeBoard.name} 改`);
  const [draftPart, setDraftPart] = useState<Record<string, SlotParticipation>>({ ...state.tactics.participation });
  const [showFormations, setShowFormations] = useState(false);

  useEffect(() => {
    setDraftBoard({ ...activeBoard });
    setSaveName(`${activeBoard.name} 改`);
  }, [activeBoard.id, state.boards]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setDraftPart({ ...state.tactics.participation });
  }, [state.formation, state.tactics]);

  const run = async (fn: () => Promise<unknown>, okMsg?: string) => {
    setBusy(true);
    try {
      await fn();
      if (okMsg) notify(okMsg, 'ok');
      await refresh();
      return true;
    } catch (e) {
      notify(e instanceof Error ? e.message : '操作失败', 'err');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const assign = async (slotId: string, uid: string | null) => {
    const ok = await run(() => api.post('/api/lineup', { squad: { [slotId]: uid } }), uid ? '已调整首发' : '已清空位置');
    if (ok) setSelectedSlot(null);
  };

  const selectedSlotDef = selectedSlot ? slots.find(s => s.id === selectedSlot) ?? null : null;
  const pickerCards = useMemo(() => {
    if (!selectedSlotDef) return [];
    return [...state.cards]
      .map(card => {
        const def = defOf(card);
        const { eff, penalty } = cardEffOvr(card, selectedSlotDef.pos);
        return { card, def, eff, penalty };
      })
      .sort((a, b) => b.eff - a.eff);
  }, [selectedSlotDef, state.cards]);

  const currentBoardIsDefault = DEFAULT_BOARD_IDS.includes(activeBoard.id);
  const usedByReaction = state.tactics.leadingBoardId === activeBoard.id || state.tactics.trailingBoardId === activeBoard.id;
  const setDraftField = <K extends keyof TacticBoard>(key: K, value: TacticBoard[K]) => {
    setDraftBoard(prev => ({ ...prev, [key]: value }));
  };

  return (
    <div className="page squad-page">
      <div className="squad-grid">
        <section className="panel pitch-section">
          <div className="panel-head">
            <h2>首发阵容 · {FORMATIONS[formation].name}</h2>
            <div className="row gap">
              <button type="button" className="btn" disabled={busy} onClick={() => setShowFormations(v => !v)}>
                {showFormations ? '收起阵型' : '切换阵型'}
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={busy}
                onClick={() => void run(() => api.post('/api/lineup', { autoFill: true }), '已自动选拔最优首发')}
              >
                自动补位
              </button>
            </div>
          </div>
          {showFormations && (
            <div className="formation-grid">
              {FORMATION_IDS.map(id => {
                const f = FORMATIONS[id];
                return (
                  <button
                    type="button"
                    key={id}
                    className={`formation-card ${id === formation ? 'active' : ''} style-${f.style}`}
                    disabled={busy}
                    onClick={() => {
                      if (id === formation) return;
                      void run(() => api.post('/api/lineup', { formation: id }), `已切换为 ${f.name}`).then(() => setShowFormations(false));
                    }}
                  >
                    <b>{f.name}</b>
                    <span>{f.desc}</span>
                  </button>
                );
              })}
            </div>
          )}
          <div className="pitch">
            {slots.map(slot => {
              const uid = state.squad[slot.id];
              const card = uid ? byUid.get(uid) : undefined;
              const def = card ? defOf(card) : null;
              const penalty = card && def ? cardEffOvr(card, slot.pos).penalty : 0;
              const eff = card ? cardEffOvr(card, slot.pos).eff : 0;
              return (
                <button
                  type="button"
                  key={slot.id}
                  className={`pitch-slot ${selectedSlot === slot.id ? 'active' : ''} ${card ? 'filled' : 'empty'} ${def ? '' : 'missing'} ${penalty >= 6 ? 'penalized' : ''}`}
                  style={{ left: `${slot.x}%`, top: `${slot.y}%` }}
                  onClick={() => setSelectedSlot(slot.id)}
                >
                  <span className="slot-pos">{slot.pos}</span>
                  {card && def ? (
                    <>
                      <span className="slot-name" style={{ borderColor: SEASONS[def.season].color }}>{def.name}</span>
                      <span className="slot-sub">{eff}{penalty > 0 ? ` (-${penalty})` : ''}{card.enh > 0 ? ` +${card.enh}` : ''}</span>
                    </>
                  ) : (
                    <span className="slot-name empty">点击选人</span>
                  )}
                </button>
              );
            })}
          </div>
          <p className="muted small">点击场上任意位置调整球员；位置不匹配会按 0/3/6/9/14/20 扣减能力值。</p>
        </section>

        <section className="panel picker-section">
          {selectedSlotDef ? (
            <>
              <div className="panel-head">
                <h2>选择球员 · {selectedSlotDef.pos}（{selectedSlotDef.id}）</h2>
                <button type="button" className="btn" onClick={() => setSelectedSlot(null)}>关闭</button>
              </div>
              <button
                type="button"
                className="btn danger-outline full"
                disabled={busy}
                onClick={() => void assign(selectedSlotDef.id, null)}
              >
                清空该位置
              </button>
              <div className="picker-list">
                {pickerCards.map(({ card, def, eff, penalty }) => (
                  <div key={card.uid} className={`picker-row ${state.squad[selectedSlotDef.id] === card.uid ? 'current' : ''}`}>
                    <div className="picker-info">
                      <b>{def.name}</b>
                      <span className="muted small">{def.season} · {def.pos} · {def.club} · {def.nation}</span>
                      <span className="small">
                        有效 {eff}{penalty > 0 ? `（位置罚 -${penalty}）` : ''}
                        {card.enh > 0 ? ` · +${card.enh}` : ''}
                        {card.injury > 0 ? ` · 伤停${card.injury}` : ''}
                        {card.contract <= 0 ? ' · 合同到期' : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn small primary"
                      disabled={busy}
                      onClick={() => void assign(selectedSlotDef.id, card.uid)}
                    >
                      选用
                    </button>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <>
              <div className="panel-head"><h2>阵容分析</h2></div>
              <div className="analysis-grid">
                <div className="stat-box"><span>球队总评</span><b>{analysis.teamOvr}</b></div>
                <div className="stat-box"><span>进攻</span><b>{analysis.attack}</b></div>
                <div className="stat-box"><span>中场</span><b>{analysis.midfield}</b></div>
                <div className="stat-box"><span>防守</span><b>{analysis.defense}</b></div>
              </div>
              <ul className="bonus-list">
                <li>队套加成 <b>+{analysis.chemistry}</b>（同俱乐部 {analysis.clubBonus} / 同国家 {analysis.nationBonus}）</li>
                <li>特性组合 <b>+{analysis.comboBonus}</b>{analysis.combos.length ? `：${analysis.combos.map(c => c.name).join('、')}` : '（未激活）'}</li>
                <li>职员加成 <b>+{analysis.staffBonus}</b>（攻 {analysis.staff.att} / 防 {analysis.staff.def} / 医 {analysis.staff.med}）</li>
              </ul>
              {analysis.warnings.length > 0 && (
                <div className="warn-box">
                  {analysis.warnings.map((w, i) => <div key={i}>{w}</div>)}
                </div>
              )}
              {analysis.combos.length > 0 && (
                <div className="combo-box">
                  {analysis.combos.map(c => (
                    <div key={c.id}><b>{c.name}</b>：{c.desc}（{c.bonus}）</div>
                  ))}
                </div>
              )}
              <p className="muted small">
                点击场上位置更换球员。阵型越贴合球员位置、队套与隐藏特性越完整，经理人模式的胜率越高。
              </p>
            </>
          )}
        </section>
      </div>

      <div className="squad-lower">
        <section className="panel">
          <div className="panel-head">
            <h2>战术板</h2>
            <div className="row gap">
              <select
                className="select"
                value={activeBoard.id}
                disabled={busy}
                onChange={e => void run(() => api.post('/api/tactics', { boardId: e.target.value }), '已切换战术板')}
              >
                {state.boards.map(b => (
                  <option key={b.id} value={b.id}>{b.name}{DEFAULT_BOARD_IDS.includes(b.id) ? '' : '（自定义）'}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="board-editor">
            <div className="board-group">
              <h3>展开</h3>
              <Slider label="速度" value={draftBoard.buildUpSpeed} onChange={v => setDraftField('buildUpSpeed', v)} left="慢" right="快（反击）" />
              <Slider label="传球" value={draftBoard.buildUpPass} onChange={v => setDraftField('buildUpPass', v)} left="短距离接应" right="远端跑位" />
              <Seg
                label="站位"
                value={draftBoard.buildUpPos}
                options={[{ value: 'tactical', label: '战术站位' }, { value: 'free', label: '自由跑位' }]}
                onChange={v => setDraftField('buildUpPos', v as TacticBoard['buildUpPos'])}
              />
            </div>
            <div className="board-group">
              <h3>进攻</h3>
              <Slider label="传球" value={draftBoard.attackPass} onChange={v => setDraftField('attackPass', v)} left="站桩等球" right="积极传切" />
              <Slider label="传中" value={draftBoard.crossing} onChange={v => setDraftField('crossing', v)} left="低平球" right="高球后点" />
              <Slider label="射门" value={draftBoard.shooting} onChange={v => setDraftField('shooting', v)} left="配合补射" right="直接射门" />
              <Seg
                label="站位"
                value={draftBoard.attackPos}
                options={[{ value: 'tactical', label: '战术站位' }, { value: 'free', label: '自由跑位' }]}
                onChange={v => setDraftField('attackPos', v as TacticBoard['attackPos'])}
              />
            </div>
            <div className="board-group">
              <h3>防守</h3>
              <Slider label="压迫" value={draftBoard.pressure} onChange={v => setDraftField('pressure', v)} left="回收" right="高位逼抢" />
              <Slider label="侵略性" value={draftBoard.aggression} onChange={v => setDraftField('aggression', v)} left="稳健" right="凶狠（易吃牌）" />
              <Slider label="间隔" value={draftBoard.defGap} onChange={v => setDraftField('defGap', v)} left="紧凑（防中路）" right="拉开（防边路）" />
              <Seg
                label="后防线"
                value={draftBoard.backLine}
                options={[{ value: 'free', label: '自由补防' }, { value: 'offside', label: '造越位' }]}
                onChange={v => setDraftField('backLine', v as TacticBoard['backLine'])}
              />
            </div>
            <div className="board-group">
              <h3>球队倾向</h3>
              <Slider label="倾向" value={draftBoard.mentality} onChange={v => setDraftField('mentality', v)} left="摆大巴" right="全线压上" />
              <div className="board-actions">
                {!currentBoardIsDefault && (
                  <button
                    type="button"
                    className="btn primary"
                    disabled={busy}
                    onClick={() => void run(() => api.post('/api/boards', draftBoard), '已保存战术板修改')}
                  >
                    保存修改
                  </button>
                )}
                {!currentBoardIsDefault && !usedByReaction && (
                  <button
                    type="button"
                    className="btn danger-outline"
                    disabled={busy}
                    onClick={() => void run(() => api.del(`/api/boards/${activeBoard.id}`), '已删除战术板')}
                  >
                    删除
                  </button>
                )}
              </div>
              <div className="save-as">
                <input
                  className="input"
                  value={saveName}
                  maxLength={16}
                  onChange={e => setSaveName(e.target.value)}
                  placeholder="新战术板名称"
                />
                <button
                  type="button"
                  className="btn"
                  disabled={busy || saveName.trim().length === 0}
                  onClick={() => void run(async () => {
                    const created = await api.post<{ board: TacticBoard }>('/api/boards', {
                      ...draftBoard, id: undefined, name: saveName.trim(),
                    });
                    await api.post('/api/tactics', { boardId: created.board.id });
                  }, '已另存为新战术板并设为当前')}
                >
                  另存为
                </button>
              </div>
              <div className="reaction-row">
                <label>
                  <span>领先时切换</span>
                  <select
                    className="select"
                    value={state.tactics.leadingBoardId ?? ''}
                    disabled={busy}
                    onChange={e => void run(() => api.post('/api/tactics', { leadingBoardId: e.target.value || null }), '已设置领先策略')}
                  >
                    <option value="">不切换</option>
                    {state.boards.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </label>
                <label>
                  <span>落后时切换</span>
                  <select
                    className="select"
                    value={state.tactics.trailingBoardId ?? ''}
                    disabled={busy}
                    onChange={e => void run(() => api.post('/api/tactics', { trailingBoardId: e.target.value || null }), '已设置落后策略')}
                  >
                    <option value="">不切换</option>
                    {state.boards.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </label>
              </div>
              <p className="muted small">半场及 60、75 分钟会根据比分自动切换到对应战术板。</p>
            </div>
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>攻防参与度</h2>
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => void run(() => api.post('/api/tactics', { participation: draftPart }), '已保存参与度')}
            >
              保存参与度
            </button>
          </div>
          <p className="muted small">进攻参与度越高越常前插，防守参与度越高越常回防，同时影响体力消耗。</p>
          <div className="part-list">
            {slots.map(slot => {
              const uid = state.squad[slot.id];
              const card = uid ? byUid.get(uid) : undefined;
              const def = card ? defOf(card) : null;
              const part = draftPart[slot.id] ?? { att: 2, def: 2 };
              const change = (key: 'att' | 'def', delta: number) => {
                const next = Math.max(0, Math.min(3, part[key] + delta));
                setDraftPart(prev => ({ ...prev, [slot.id]: { ...part, [key]: next } }));
              };
              return (
                <div className="part-row" key={slot.id}>
                  <span className="part-pos">{slot.pos}</span>
                  <span className="part-name">{def ? def.name : <i className="muted">空缺</i>}</span>
                  <div className="stepper">
                    <span>攻</span>
                    <button type="button" onClick={() => change('att', -1)}>−</button>
                    <b>{part.att}</b>
                    <button type="button" onClick={() => change('att', 1)}>+</button>
                  </div>
                  <div className="stepper">
                    <span>防</span>
                    <button type="button" onClick={() => change('def', -1)}>−</button>
                    <b>{part.def}</b>
                    <button type="button" onClick={() => change('def', 1)}>+</button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      <section className="panel">
        <div className="panel-head">
          <h2>俱乐部球员卡（{state.cards.length}）</h2>
          <span className="muted small">按总评排序，点击「首发阵容」里的位置可换人</span>
        </div>
        <div className="tile-grid">
          {[...state.cards]
            .sort((a, b) => ovrOf(b) - ovrOf(a))
            .map(card => {
              const def = CARD_BY_ID.get(card.defId);
              if (!def) return null;
              const inSquad = Object.values(state.squad).includes(card.uid);
              return (
                <PlayerTile
                  key={card.uid}
                  def={def}
                  enh={card.enh}
                  level={card.level}
                  contract={card.contract}
                  stamina={card.stamina}
                  injury={card.injury}
                  corner={inSquad ? <span className="badge ok">首发</span> : null}
                />
              );
            })}
        </div>
      </section>
      {busy && <div className="busy-line">处理中…</div>}
    </div>
  );
}
