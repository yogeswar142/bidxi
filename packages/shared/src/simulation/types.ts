import { PlayerRole, PlayerTrait, SubRole } from '../types/player';

export type BattingTactic = 'Drive' | 'Loft' | 'Slog' | 'Defend';
export type BowlingPlacement = 'Attacking' | 'Balanced' | 'Defending';
export type PitchType = 'FLAT' | 'BALANCED' | 'SPIN_FRIENDLY' | 'SEAMING';
export type MatchPhase = 'POWERPLAY' | 'MIDDLE' | 'DEATH';
export type DismissalType = 'BOWLED' | 'CAUGHT' | 'LBW' | 'RUN_OUT' | 'STUMPED';
export type BowlingKind = 'PACE' | 'SPIN';
export type CommentaryEventKind =
  | 'DOT'
  | 'ONE'
  | 'TWO'
  | 'THREE'
  | 'FOUR'
  | 'SIX'
  | 'WICKET_BOWLED'
  | 'WICKET_CAUGHT'
  | 'WICKET_LBW'
  | 'WICKET_RUN_OUT'
  | 'WICKET_STUMPED'
  | 'WIDE'
  | 'NO_BALL'
  | 'FREE_HIT_SAVE'
  | 'BYE'
  | 'LEG_BYE';

export interface SimPlayerAttributes {
  /** Base batting timing & average-driven wicket resistance (30..99) */
  batControl: number;
  /** Boundary & loft/slog six-hitting power (30..99) */
  batPower: number;
  /** Effectiveness specifically against pace (30..99) */
  vsPace: number;
  /** Effectiveness specifically against spin (30..99) */
  vsSpin: number;
  /** Composure under chase pressure & settling speed (30..99) */
  temperament: number;

  /** True if eligible frontline/supporting bowler */
  canBowl: boolean;
  /** Pace or Spin delivery family */
  bowlingKind: BowlingKind;
  /** Economy / dot-ball / length discipline (30..99) */
  bowlAccuracy: number;
  /** Wicket-taking strike threat (30..99) */
  bowlStrike: number;
  /** Death-overs execution & yorker control (30..99) */
  deathSkill: number;

  /** Catching, ground fielding & run-out agility (45..95) */
  fielding: number;
  /** Specialist keeper glovework bonus for stumping/caught-behind */
  isKeeper: boolean;
}

export interface SimPlayer {
  id: string;
  name: string;
  shortName: string;
  role: PlayerRole;
  subRole: SubRole;
  isOverseas: boolean;
  overallRating: number;
  battingRating: number;
  bowlingRating: number;
  traits: PlayerTrait[];
  attrs: SimPlayerAttributes;
}

export interface SimTeamSetup {
  teamCode: string;
  teamName?: string;
  /** Ordered batting lineup (length 11 for regular 20-over match) */
  xi: SimPlayer[];
}

export interface BatterInningsStats {
  playerId: string;
  name: string;
  battingOrder: number;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  isOut: boolean;
  dismissalText?: string;
  dismissalType?: DismissalType;
  bowlerId?: string;
}

export interface BowlerInningsStats {
  playerId: string;
  name: string;
  bowlingKind: BowlingKind;
  legalBalls: number;
  runsConceded: number;
  wickets: number;
  maidens: number;
  dots: number;
  wides: number;
  noBalls: number;
  foursConceded: number;
  sixesConceded: number;
}

export interface CommentaryTemplateVars {
  batter: string;
  bowler: string;
  nonStriker: string;
  tactic: BattingTactic;
  placement: BowlingPlacement;
  phase: MatchPhase;
  pitch: PitchType;
  runs: number;
  overBall: string;
  dismissal?: DismissalType;
  milestone?: string;
  chaseInfo?: string;
}

export interface BallEvent {
  seq: number;
  innings: 1 | 2;
  isSuperOver: boolean;
  over: number; // 1-based over number
  ballInOver: number; // 1-based legal ball index within over (or ball at which extra occurred)
  strikerId: string;
  nonStrikerId: string;
  bowlerId: string;
  tactic: BattingTactic;
  placement: BowlingPlacement;
  phase: MatchPhase;
  runsBat: number;
  runsExtra: number;
  runsTotal: number;
  extraType: 'NONE' | 'WIDE' | 'NO_BALL' | 'BYE' | 'LEG_BYE';
  isLegalDelivery: boolean;
  isFreeHit: boolean;
  isBoundary: boolean;
  isSix: boolean;
  isWicket: boolean;
  dismissalType?: DismissalType;
  dismissedBatterId?: string;
  scoreAfter: number;
  wicketsAfter: number;
  legalBallsAfter: number;
  eventKind: CommentaryEventKind;
  templateId?: string;
  extraTemplateIds?: string[];
  triggeredTraits?: PlayerTrait[];
  vars?: CommentaryTemplateVars;
  /** Reconstructed dynamically by commentary engine if omitted in storage */
  commentary?: string;
}

export interface OverSummary {
  innings: 1 | 2;
  isSuperOver: boolean;
  overNumber: number;
  bowlerId: string;
  bowlerName: string;
  tactic: BattingTactic;
  placement: BowlingPlacement;
  runsInOver: number;
  wicketsInOver: number;
  extrasInOver: number;
  isMaiden: boolean;
  scoreAfter: number;
  wicketsAfter: number;
  runRate: string;
  targetRemainingText?: string;
  summaryTemplateId: string;
  summaryLine: string;
}

export type OverLockStatus =
  | 'INNINGS_ACTIVE'
  | 'AWAITING_NEXT_BATTER'
  | 'OVER_COMPLETE'
  | 'INNINGS_COMPLETE'
  | 'MATCH_COMPLETE';

export interface InningsState {
  inningsNumber: 1 | 2;
  isSuperOver: boolean;
  battingTeamCode: string;
  bowlingTeamCode: string;
  target: number | null;
  maxOvers: number;
  maxWickets: number;
  maxBowlerOvers: number;
  runs: number;
  wickets: number;
  legalBalls: number; // total completed legal balls in innings
  extras: {
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
  };
  strikerId: string | null;
  nonStrikerId: string | null;
  activeBowlerId: string | null;
  lastOverBowlerId: string | null;
  currentOverLegalBalls: number; // 0..5
  currentOverRuns: number;
  currentOverWickets: number;
  currentOverExtras: number;
  currentOverTactic: BattingTactic;
  currentOverPlacement: BowlingPlacement;
  freeHitNextBall: boolean;
  consecutiveDots: number;
  partnershipRuns: number;
  partnershipBalls: number;
  batters: Record<string, BatterInningsStats>;
  bowlers: Record<string, BowlerInningsStats>;
  /** Player IDs from batting XI not yet dismissed or batted */
  unusedBatterIds: string[];
  completed: boolean;
}

export interface MatchResultSummary {
  winnerTeamCode: string | null; // null if tied after league Super Over
  loserTeamCode: string | null;
  isTie: boolean;
  isSuperOverTieBreaker: boolean;
  marginText: string;
  playerOfMatchId: string | null;
  playerOfMatchName: string | null;
  playerOfMatchPoints: number;
}

export interface MatchSimState {
  matchId: string;
  isPlayoff: boolean;
  pitch: PitchType;
  dewSecondInnings: boolean;
  /** Per-match venue batting conditions factor (-0.30 slow track .. +0.32 belter), shared symmetrically across both innings */
  matchTempo: number;
  rngState: number;
  ballSeq: number;
  phase:
    | 'FIRST_INNINGS'
    | 'INNINGS_BREAK'
    | 'SECOND_INNINGS'
    | 'SUPER_OVER_PREP'
    | 'SUPER_OVER_FIRST'
    | 'SUPER_OVER_SECOND'
    | 'COMPLETED';
  teamA: SimTeamSetup;
  teamB: SimTeamSetup;
  battingFirstCode: string;
  bowlingFirstCode: string;
  innings1: InningsState;
  innings2: InningsState | null;
  superOverCount: number;
  superOver1: InningsState | null;
  superOver2: InningsState | null;
  /** Ring buffer of recent commentary template IDs for no-repeat guarantee */
  recentTemplateIds: string[];
  overSummaries: OverSummary[];
  result: MatchResultSummary | null;
}

export interface SimulateOverSegmentInput {
  tactic: BattingTactic;
  bowlerId: string;
  placement: BowlingPlacement;
  /** Optional explicit choice when resuming after mid-over wicket */
  nextBatterId?: string;
}

export interface SimulateOverSegmentOutput {
  status: OverLockStatus;
  balls: BallEvent[];
  overSummary: OverSummary | null;
  /** True when a wicket fell and innings continues -> UI/server opens Next Batter modal */
  needsNextBatter: boolean;
  /** True when wicket happened on ball #6 of the over (over ended, batter picked alongside next over's tactic) */
  wicketOnLastBall: boolean;
  inningsCompleted: boolean;
  matchCompleted: boolean;
}
