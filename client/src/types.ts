export type UserRole = 'fan' | 'admin';

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface MatchInfo {
  id: string;
  title: string;
  shortTitle: string;
  format: string;
  venue: string;
  teamA: string;
  teamACode: string;
  teamAColor: string;
  teamB: string;
  teamBCode: string;
  teamBColor: string;
  oversPerInnings: number;
  status: string;
  currentCycle: number;
  currentInnings: number;
  lastSeq: number;
  winner: string | null;
  resultText: string | null;
  simulatorPaused: boolean;
}

export interface BallEvent {
  seq: number;
  matchId: string;
  cycle: number;
  innings: number;
  over: number;
  ballInOver: number;
  legalBallNumber: number;
  ballLabel: string;
  battingTeam: string;
  bowlingTeam: string;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsBatter: number;
  runsExtras: number;
  totalRuns: number;
  extraType: 'wide' | 'noball' | 'bye' | 'legbye' | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  dismissedBatter: string | null;
  shotZone: string | null;
  commentary: string | null;
  commentarySource: string | null;
  commentaryStatus: 'pending' | 'ready';
  createdAt: string;
  replay?: boolean;
}

export interface BatterStat {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: boolean;
  dismissal: string;
  isStriker: boolean;
  isNonStriker: boolean;
}

export interface BowlerStat {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
  economy: number;
  wides: number;
  noballs: number;
  dots: number;
  maidens: number;
  isCurrent: boolean;
}

export interface OverBallChip {
  seq: number;
  ballLabel: string;
  runs: number;
  runsBatter: number;
  extraType: string | null;
  isWicket: boolean;
  isLegal: boolean;
  label: string;
}

export interface OverSummary {
  innings: number;
  over: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  bowler: string;
  balls: OverBallChip[];
  isComplete: boolean;
}

export interface FallOfWicket {
  wicket: number;
  score: number;
  batter: string;
  ballLabel: string;
  bowler: string;
  wicketType: string;
}

export interface InningsScorecard {
  innings: number;
  battingTeam: string;
  battingCode: string;
  bowlingTeam: string;
  bowlingCode: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  maxLegalBalls: number;
  overs: string;
  runRate: number;
  fours: number;
  sixes: number;
  dots: number;
  extras: {
    wides: number;
    noballs: number;
    byes: number;
    legbyes: number;
    total: number;
  };
  isComplete: boolean;
  batters: BatterStat[];
  bowlers: BowlerStat[];
  fallOfWickets: FallOfWicket[];
  overSummaries: OverSummary[];
  partnership: {
    runs: number;
    balls: number;
    batters: string[];
  };
}

export interface Scorecard {
  matchId: string;
  cycle: number;
  oversPerInnings: number;
  lastSeq: number;
  activeInnings: number;
  battingTeam: string;
  battingCode: string;
  bowlingTeam: string;
  bowlingCode: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  target: number | null;
  runsNeeded: number | null;
  ballsRemaining: number | null;
  requiredRunRate: number | null;
  equationText: string;
  isCycleComplete: boolean;
  winner: string | null;
  resultText: string | null;
  currentOver: number;
  startedOversInActive: number;
  completedOversInActive: number;
  nextPredictable: { innings: number; over: number } | null;
  currentOverBalls: OverBallChip[];
  innings1: InningsScorecard;
  innings2: InningsScorecard;
  latestBall: BallEvent | null;
}

export interface InningsSummary {
  id: string;
  matchId: string;
  cycle: number;
  innings: number;
  battingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  highlights: string[];
  source: string;
  createdAt: string;
}

export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface PredictionRecord {
  id: string;
  matchId: string;
  cycle: number;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  status: 'pending' | 'scored';
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  points: number | null;
  createdAt: string;
  scoredAt: string | null;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  exactHits: number;
  closeHits: number;
  predictionsCount: number;
  scoredCount: number;
}

export interface ChatMessage {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  text: string;
  createdAt: string;
}

export interface AskResponse {
  answer: string;
  grounded: boolean;
  refused: boolean;
  sources: string[];
  source: string;
}

export interface HealthInfo {
  status: string;
  instanceId: string;
  pubsubMode: string;
  llmProvider: string;
  wsClients: number;
  uptimeSec: number;
}

export type ConnectionState = 'connecting' | 'live' | 'reconnecting' | 'offline';
