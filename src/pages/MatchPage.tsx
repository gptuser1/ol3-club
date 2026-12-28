import { useCallback, useEffect, useState } from 'react';
import { api, fmtEp } from '../api';
import type {
  MatchReportResponse, MatchSummary, PlayMatchOutput, StateResponse,
} from '../api';
import { boardById } from '../game/tactics';
import type { MatchEvent, MatchResult, TeamMatchStats } from '../game/types';

interface Props {
  data: StateResponse;
  refresh: () => Promise<void>;
  notify: (msg: string, kind?: 'ok' | 'err') => void;
}

function StatRow({ label, home, away, format }: { label: string; home: number; away: number; format?: (n: number) => string }) {
  const total = Math.max(1, home + away);
  const hp = Math.round((home / total) * 100);
  const f = format ?? ((n: number) => String(n));
  return (
    <div className="stat-row">
      <b className="stat-home">{f(home)}</b>
      <div className="stat-center">
        <span>{label}</span>
        <div className="stat-bar">
          <div className="stat-bar-home" style={{ width: `${hp}%` }} />
          <div className="stat-bar-away" style={{ width: `${100 - hp}%` }} />
        </div>
      </div>
      <b className="stat-away">{f(away)}</b>
    </div>
  );
}

function EventIcon({ type }: { type: MatchEvent['type'] }) {
  const map: Record<string, string> = {
    goal: '球', yellow: '黄', red: '红', injury: '伤', info: '讯', save: '扑', miss: '偏', foul: '哨',
  };
  return <span className={`event-icon ev-${type}`}>{map[type] ?? '·'}</span>;
}

function ReportView({ report }: { report: MatchReportResponse }) {
  const r: MatchResult = report.result;
  const outcomeText = r.outcome === 'win' ? '胜' : r.outcome === 'draw' ? '平' : '负';
  const home = r.stats.home;
  const away = r.stats.away;
  const s = (key: keyof TeamMatchStats) => ({ home: home[key], away: away[key] });
  return (
    <section className="panel report-panel">
      <div className="report-head">
        <div>
          <div className="muted small">
            {r.mode === 'cup' ? `杯赛 · ${r.cupRound !== undefined ? ['16 强', '8 强', '4 强', '决赛'][r.cupRound] ?? '' : ''}` : `联赛 · 第 ${r.division} 级别`}
            {' · '}{new Date(report.createdAt).toLocaleString('zh-CN')}
          </div>
          <div className="score-line">
            <div className="score-team">
              <b>我的俱乐部</b>
              <span className="muted small">{r.homeFormation} · {r.homeBoard}</span>
            </div>
            <div className="score-box">
              <span className="score-num">{r.homeGoals}</span>
              <span className="score-sep">-</span>
              <span className="score-num">{r.awayGoals}</span>
            </div>
            <div className="score-team right">
              <b>{r.opponent}</b>
              <span className="muted small">{r.opponentFormation} · {r.opponentBoard} · OVR {r.opponentOvr}</span>
            </div>
          </div>
          <div className="report-tags">
            <span className={`badge result-${r.outcome}`}>{outcomeText}</span>
            {r.shootout && <span className="badge">点球 {r.shootout.home}-{r.shootout.away}</span>}
            {r.cupWon && <span className="badge hot">夺冠</span>}
            <span className="badge">奖金 +{fmtEp(r.reward)} EP</span>
            <span className="badge">首发经验 +{r.expGain}</span>
          </div>
        </div>
      </div>

      {r.goals.length > 0 && (
        <div className="goal-strip">
          {r.goals.map((g, i) => (
            <div key={i} className={`goal-chip ${g.side}`}>
              <b>{g.minute}&apos;</b> {g.side === 'home' ? '我' : '对'} · {g.scorer}
              {g.kind !== 'goal' && <em>{kindLabel(g.kind)}</em>}
            </div>
          ))}
        </div>
      )}

      <div className="report-grid">
        <div>
          <h3>数据对比</h3>
          <StatRow label="控球率" {...s('possession')} format={n => `${n}%`} />
          <StatRow label="射门" {...s('shots')} />
          <StatRow label="射正" {...s('onTarget')} />
          <StatRow label="预期进球 xG" {...s('xG')} format={n => n.toFixed(2)} />
          <StatRow label="角球" {...s('corners')} />
          <StatRow label="犯规" {...s('fouls')} />
          <StatRow label="黄牌" {...s('yellow')} />
          <StatRow label="红牌" {...s('red')} />
        </div>
        <div>
          <h3>比赛事件</h3>
          <div className="event-list">
            {r.events.map((e, i) => (
              <div className={`event-row ${e.type} side-${e.side}`} key={i}>
                <span className="event-min">{e.minute}&apos;</span>
                <EventIcon type={e.type} />
                <span className="event-text">{e.text}</span>
                <span className="event-side">{e.side === 'home' ? '我' : '对'}</span>
              </div>
            ))}
          </div>
        </div>
        <div>
          <h3>球员评分</h3>
          <div className="rating-list">
            {r.playerRatings.map(p => (
              <div className="rating-row" key={p.uid}>
                <span>{p.name}</span>
                <span className="muted small">{p.goals > 0 ? `进球 ${p.goals}` : ''}</span>
                <b className={p.rating >= 7.5 ? 'ok-text' : p.rating < 6 ? 'bad-text' : ''}>{p.rating.toFixed(1)}</b>
              </div>
            ))}
          </div>
          {r.injuries.length > 0 && (
            <div className="warn-box" style={{ marginTop: 12 }}>
              伤情：{r.injuries.map(i => `${i.name} 缺阵 ${i.games} 场`).join('、')}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function kindLabel(kind: string): string {
  switch (kind) {
    case 'header': return '头球';
    case 'penalty': return '点球';
    case 'longshot': return '远射';
    case 'freekick': return '定位球';
    case 'counter': return '反击';
    default: return '';
  }
}

export function MatchPage({ data, refresh, notify }: Props) {
  const { state, meta } = data;
  const [report, setReport] = useState<MatchReportResponse | null>(null);
  const [recent, setRecent] = useState<MatchSummary[]>([]);
  const [busy, setBusy] = useState<'league' | 'cup' | null>(null);
  const [lastOutput, setLastOutput] = useState<PlayMatchOutput | null>(null);

  const loadRecent = useCallback(async () => {
    try {
      const res = await api.get<{ items: MatchSummary[] }>('/api/matches?limit=8');
      setRecent(res.items);
    } catch {
      // 忽略历史加载失败
    }
  }, []);

  useEffect(() => {
    void loadRecent();
  }, [loadRecent]);

  // 初次进入时展示最近一场战报
  const [initialized, setInitialized] = useState(false);
  useEffect(() => {
    if (initialized) return;
    if (state.lastMatch && recent.length > 0) {
      const latest = recent[0];
      setReport({ id: latest.id, createdAt: latest.createdAt, result: state.lastMatch });
    }
    if (recent.length >= 0) setInitialized(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recent, state.lastMatch]);

  const play = async (mode: 'league' | 'cup') => {
    setBusy(mode);
    try {
      const res = await api.post<PlayMatchOutput>('/api/match/play', { mode });
      const r = res.result;
      setReport({ id: res.matchId, createdAt: r.createdAt, result: r });
      setLastOutput(res);
      const score = `${r.homeGoals}-${r.awayGoals}`;
      notify(
        `${mode === 'league' ? '联赛' : '杯赛'} ${score} ${r.outcome === 'win' ? '胜利' : r.outcome === 'draw' ? '战平' : '失利'}，奖金 +${fmtEp(r.reward)} EP`,
        r.outcome === 'loss' ? 'err' : 'ok',
      );
      for (const a of res.rewards) notify(`达成成就「${a.name}」，奖励 +${fmtEp(a.reward)} EP`, 'ok');
      if (res.promoted) notify(`晋级下一级别联赛！奖励 +${fmtEp(res.promotionReward)} EP`, 'ok');
      if (r.cupWon) notify('杯赛夺冠！', 'ok');
      await refresh();
      await loadRecent();
    } catch (e) {
      notify(e instanceof Error ? e.message : '比赛失败', 'err');
    } finally {
      setBusy(null);
    }
  };

  const openHistory = async (id: string) => {
    try {
      const res = await api.get<MatchReportResponse>(`/api/matches/${id}`);
      setReport(res);
      setLastOutput(null);
    } catch (e) {
      notify(e instanceof Error ? e.message : '战报加载失败', 'err');
    }
  };

  const activeBoard = boardById(state.boards, state.tactics.boardId);
  const leadingBoard = state.tactics.leadingBoardId
    ? state.boards.find(b => b.id === state.tactics.leadingBoardId) : null;
  const trailingBoard = state.tactics.trailingBoardId
    ? state.boards.find(b => b.id === state.tactics.trailingBoardId) : null;
  const div = meta.division;
  const cupRoundLabel = meta.cupRoundName;

  return (
    <div className="page match-page">
      <div className="match-top">
        <section className="panel season-panel">
          <div className="panel-head"><h2>{div.name}</h2><span className="muted small">升入下一级需 {div.target} 分</span></div>
          <div className="season-progress">
            <div className="exp-bar big"><div className="exp-fill" style={{ width: `${Math.min(100, (state.season.points / div.target) * 100)}%` }} /></div>
            <b>{state.season.points} / {div.target}</b>
          </div>
          <div className="season-stats">
            <span>已赛 {state.season.played}</span>
            <span>胜 {state.season.wins}</span>
            <span>平 {state.season.draws}</span>
            <span>负 {state.season.losses}</span>
            <span>杯赛冠军 {state.season.cupsWon}</span>
          </div>
          <div className="match-status">
            <span>阵型：<b>{state.formation}</b></span>
            <span>战术板：<b>{activeBoard.name}</b></span>
            <span>领先：<b>{leadingBoard?.name ?? '不切换'}</b></span>
            <span>落后：<b>{trailingBoard?.name ?? '不切换'}</b></span>
          </div>
          <p className="muted small">去「阵容战术」页可以更换阵型、战术板和参与度；经理人模式下战术与选人比总评更关键。</p>
          <div className="row gap match-buttons">
            <button
              type="button"
              className="btn primary big"
              disabled={busy !== null || data.analysis.filled < 11}
              onClick={() => void play('league')}
            >
              {busy === 'league' ? '比赛中…' : '进行联赛比赛'}
            </button>
            <button
              type="button"
              className="btn big"
              disabled={busy !== null || data.analysis.filled < 11}
              onClick={() => void play('cup')}
            >
              {busy === 'cup' ? '比赛中…' : state.season.cupActive ? `继续杯赛（${cupRoundLabel}）` : '报名杯赛（16 强）'}
            </button>
          </div>
          {data.analysis.filled < 11 && (
            <div className="warn-box">首发不足 11 人，请先到「阵容战术」页补全。</div>
          )}
          {lastOutput && (
            <div className="muted small">
              最近结算：EP {fmtEp(lastOutput.ep)} · 联赛积分 {state.season.points} · {state.season.cupActive ? `杯赛 ${cupRoundLabel}` : '杯赛未进行'}
            </div>
          )}
        </section>

        <section className="panel recent-panel">
          <div className="panel-head"><h2>最近比赛</h2></div>
          {recent.length === 0 ? <div className="empty">还没有比赛记录</div> : (
            <div className="recent-list">
              {recent.map(m => (
                <button
                  type="button"
                  key={m.id}
                  className={`recent-row ${report?.id === m.id ? 'active' : ''}`}
                  onClick={() => void openHistory(m.id)}
                >
                  <span className={`badge result-${m.outcome}`}>{m.outcome === 'win' ? '胜' : m.outcome === 'draw' ? '平' : '负'}</span>
                  <span className="recent-score">{m.homeGoals}-{m.awayGoals}</span>
                  <span className="recent-opp">{m.opponent}</span>
                  <span className="muted small">{m.mode === 'cup' ? '杯赛' : '联赛'} · +{fmtEp(m.reward)}</span>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {report ? <ReportView report={report} /> : (
        <div className="panel empty">点击「进行联赛比赛」或「报名杯赛」开始你的经理人生涯</div>
      )}
      {busy && <div className="busy-line">比赛模拟中…</div>}
    </div>
  );
}
