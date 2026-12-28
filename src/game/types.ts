export type Season =
  | '06U' | '06W' | '08E' | '10U' | '16EC' | '2017'
  | 'CN02' | 'KL02' | 'EL' | 'WL' | 'VS';

export type Pos =
  | 'GK' | 'CB' | 'LB' | 'RB' | 'CDM' | 'CM' | 'CAM'
  | 'LM' | 'RM' | 'LW' | 'RW' | 'ST' | 'CF';

export type FormationId =
  | '433' | '442' | '4231' | '41212' | '4141' | '4114' | '424'
  | '325' | '235' | '415' | '6121' | '352' | '343';

export type StatKey = 'pace' | 'shoot' | 'pass' | 'dribble' | 'defend' | 'physical';

export const STAT_KEYS: StatKey[] = ['pace', 'shoot', 'pass', 'dribble', 'defend', 'physical'];

export const STAT_LABELS: Record<StatKey, string> = {
  pace: '速度',
  shoot: '射门',
  pass: '传球',
  dribble: '盘带',
  defend: '防守',
  physical: '身体',
};

export type TraitId =
  | 'finishing'       // 精准射门
  | 'offside'         // 反越位
  | 'header'          // 强力头球
  | 'setpiece'        // 定位球制造者
  | 'box'             // 禁区之王
  | 'outside'         // 外脚背射门
  | 'flair'           // 天赋
  | 'dribble'         // 高速带球
  | 'longshot'        // 远射
  | 'leader'          // 领导力
  | 'playmaker'       // 进攻组织者
  | 'tackler'         // 抢断高手
  | 'penalty_save'    // 善扑点球
  | 'penalty_master'; // 点球大师

export interface CardDef {
  id: string;
  name: string;
  season: Season;
  pos: Pos;
  ovr: number;
  club: string;
  nation: string;
  alt: Pos[];
  height: number;
  traits: TraitId[];
  /** 真实六维（速度/射门/传球/盘带/防守/身体），缺省时按 OVR + 位置公式生成 */
  stats?: number[];
}

export interface OwnedCard {
  uid: string;
  defId: string;
  level: number;
  exp: number;
  enh: number;
  growth: Record<StatKey, number>;
  growthPts: number;
  contract: number;
  stamina: number;
  injury: number;
}

export interface Listing {
  id: string;
  defId: string;
  enh: number;
  price: number;
  bargain: boolean;
  source: 'system' | 'club';
  sellerClubId: string | null;
  sellerName?: string | null;
  card: OwnedCard | null;
  createdAt?: string;
}

export interface Slot {
  id: string;
  pos: Pos;
  x: number;
  y: number;
}

export interface SlotParticipation {
  /** 进攻参与度 0-3：越高越常前插 */
  att: number;
  /** 防守参与度 0-3：越高越常回防 */
  def: number;
}

export interface TacticBoard {
  id: string;
  name: string;
  /** 展开-速度：反击推进速度 0-100 */
  buildUpSpeed: number;
  /** 展开-传球：近距离接应(低) vs 远端跑位(高) 0-100 */
  buildUpPass: number;
  /** 展开-站位 */
  buildUpPos: 'tactical' | 'free';
  /** 进攻-传球：传切积极性 0-100 */
  attackPass: number;
  /** 进攻-传中：低平球(低) vs 高球后点(高) 0-100 */
  crossing: number;
  /** 进攻-射门：配合补射(低) vs 直接射门(高) 0-100 */
  shooting: number;
  /** 进攻-站位 */
  attackPos: 'tactical' | 'free';
  /** 防守-压迫 0-100 */
  pressure: number;
  /** 防守-侵略性 0-100 */
  aggression: number;
  /** 防守-间隔：紧凑(低) vs 拉开(高) 0-100 */
  defGap: number;
  /** 后防线 */
  backLine: 'free' | 'offside';
  /** 球队倾向：摆大巴(低) vs 全线压上(高) 0-100 */
  mentality: number;
}

export interface TacticSetup {
  boardId: string;
  participation: Record<string, SlotParticipation>;
  /** 领先时切换到的战术板（null 表示不切换） */
  leadingBoardId: string | null;
  /** 落后时切换到的战术板（null 表示不切换） */
  trailingBoardId: string | null;
}

export interface SeasonState {
  division: number;
  points: number;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  cupRound: number;
  cupActive: boolean;
  cupsWon: number;
}

export interface StaffMember {
  id: string;
  name: string;
  role: 'att' | 'def' | 'med';
  stars: number;
  contract: number;
  cost: number;
}

export interface MatchGoal {
  minute: number;
  side: 'home' | 'away';
  scorer: string;
  assist?: string;
  kind: 'goal' | 'header' | 'penalty' | 'longshot' | 'freekick' | 'counter';
}

export type MatchEventType =
  | 'goal' | 'miss' | 'save' | 'foul' | 'yellow' | 'red' | 'injury' | 'info';

export interface MatchEvent {
  minute: number;
  side: 'home' | 'away';
  type: MatchEventType;
  text: string;
}

export interface TeamMatchStats {
  possession: number;
  shots: number;
  onTarget: number;
  xG: number;
  corners: number;
  fouls: number;
  yellow: number;
  red: number;
}

export interface MatchResult {
  mode: 'league' | 'cup';
  division: number;
  cupRound?: number;
  opponent: string;
  opponentOvr: number;
  opponentFormation: FormationId;
  opponentBoard: string;
  homeFormation: FormationId;
  homeBoard: string;
  homeGoals: number;
  awayGoals: number;
  outcome: 'win' | 'draw' | 'loss';
  shootout?: { home: number; away: number };
  possession: number;
  shots: number;
  goals: MatchGoal[];
  events: MatchEvent[];
  stats: { home: TeamMatchStats; away: TeamMatchStats };
  reward: number;
  expGain: number;
  seed: number;
  cupWon: boolean;
  playerRatings: { uid: string; name: string; rating: number; goals: number }[];
  injuries: { uid: string; name: string; games: number }[];
  playerStamina: { uid: string; stamina: number }[];
  createdAt: string;
}

export interface GameState {
  version: 2;
  name: string;
  ep: number;
  cards: OwnedCard[];
  squad: Record<string, string | null>;
  formation: FormationId;
  boards: TacticBoard[];
  tactics: TacticSetup;
  season: SeasonState;
  staff: StaffMember[];
  achievements: Record<string, number>;
  packsOpened: number;
  career: {
    matches: number;
    wins: number;
    draws: number;
    losses: number;
    cupsWon: number;
    spent: number;
    earned: number;
    bestDivision: number;
  };
  enhanceLog: { id: string; text: string; ok: boolean; at?: string }[];
  lastMatch: MatchResult | null;
}
