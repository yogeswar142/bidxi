import { Player } from './player';
import { AuthUserProfile } from './auth';
import type { WirePlayerRef, WireRoomState } from './wireState';
import type {
  BallEvent,
  BatterInningsStats,
  BattingTactic,
  BowlerInningsStats,
  BowlingPlacement,
  MatchSimState,
  OverSummary,
  PitchType,
} from '../simulation/types';
import type {
  TournamentFixture,
  TournamentFixtureResult,
  TournamentFixtureRound,
  TournamentStanding,
  TournamentState,
} from '../tournament/types';
import type { RoomTournamentEligibilityResult } from '../tournament/eligibility';

export type RoomPhase = 'LOBBY' | 'AUCTION' | 'TOURNAMENT' | 'COMPLETED';

export interface TeamXIWarning {
  blocked: boolean;
  messages: string[];
}

export type MatchTurnState = 'XI_PREP' | 'TOSS' | 'OVER_LOCK' | 'BATTER_LOCK' | 'COMPLETED';
export type MatchTossDecision = 'BAT' | 'BOWL';

export interface MatchInningsPublicState {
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
  legalBalls: number;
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
  currentOverLegalBalls: number;
  currentOverRuns: number;
  currentOverWickets: number;
  currentOverExtras: number;
  freeHitNextBall: boolean;
  consecutiveDots: number;
  partnershipRuns: number;
  partnershipBalls: number;
  batters: Record<string, BatterInningsStats>;
  bowlers: Record<string, BowlerInningsStats>;
  unusedBatterIds: string[];
  completed: boolean;
}

export interface MatchPublicState {
  matchId: string;
  roundNumber: number;
  round: TournamentFixtureRound;
  label: string;
  teamACode: string;
  teamBCode: string;
  turnId: number;
  turnState: MatchTurnState;
  phase: MatchSimState['phase'] | 'XI_PREP' | 'TOSS';
  isPlayoff: boolean;
  pitch: PitchType | null;
  dewSecondInnings: boolean;
  tossWinnerCode?: string | null;
  tossDecision?: MatchTossDecision | null;
  battingFirstCode: string | null;
  bowlingFirstCode: string | null;
  xiPrepEndsAt: number | null;
  turnEndsAt: number | null;
  revealEndsAt?: number | null;
  revealBallCount?: number;
  pausedRemainingMs: number | null;
  xiSubmitted: { teamA: boolean; teamB: boolean };
  submittedXIs: Record<string, string[]>;
  battingLocked: boolean;
  bowlingLocked: boolean;
  autoPlayVotes: string[];
  innings1: MatchInningsPublicState | null;
  innings2: MatchInningsPublicState | null;
  superOverCount: number;
  superOver1: MatchInningsPublicState | null;
  superOver2: MatchInningsPublicState | null;
  overSummaries: OverSummary[];
  recentBalls: BallEvent[];
  result: TournamentFixtureResult | null;
}

export interface MatchInningsDelta {
  inningsKey: 'innings1' | 'innings2' | 'superOver1' | 'superOver2';
  runs: number;
  wickets: number;
  legalBalls: number;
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
  currentOverLegalBalls: number;
  currentOverRuns: number;
  currentOverWickets: number;
  currentOverExtras: number;
  freeHitNextBall: boolean;
  consecutiveDots: number;
  partnershipRuns: number;
  partnershipBalls: number;
  updatedBatters: Record<string, BatterInningsStats>;
  updatedBowlers: Record<string, BowlerInningsStats>;
  unusedBatterIds: string[];
  completed: boolean;
}
export type ParticipantRole = 'HOST' | 'OWNER' | 'PARTICIPANT' | 'SPECTATOR';
export type RatingGrade = 'S' | 'A+' | 'A' | 'B' | 'C' | 'D' | 'INC';

export interface TeamRatingResult {
  rank: number;
  teamCode: string;
  ownerUserId: string;
  ownerUsername: string;
  qualified: boolean;
  signedCount: number;
  minSquadSize: number;
  emptySlots: number;
  overseasCount: number;
  purseRemainingLakhs: number;
  totalSpentLakhs: number;
  overallScore: number;
  grade: RatingGrade;
  coreSize: number;
  supportCount: number;
  corePlayerIds: string[];
  supportPlayerIds: string[];
  coreScore: number;
  supportScore: number | null;
  formationScore: number;
  efficiencyScore: number;
  imbalancePenalty: number;
  weakestCoreRating: number;
  headlineSummary: string;
  pros: string[];
  cons: string[];
}

export interface Participant {
  userId: string;
  username: string;
  avatarUrl?: string;
  role: ParticipantRole;
  teamCode: string | null; // e.g. 'CSK', 'MI', or null if not yet chosen
  teamName: string | null;
  isHost: boolean;
  isReady: boolean;
  connected: boolean;
  joinedAt: number;
}

export interface AuctionConfig {
  startingPurseCr: number;
  bidTimerSeconds: number;
  minSquadSize: number;
  maxSquadSize: number;
  maxOverseas: number;
  bidIncrementLakhs: number;
}

export interface TeamRoster {
  teamCode: string;
  purseRemainingLakhs: number;
  players: Array<{
    player: Player;
    priceLakhs: number;
  }>;
}

export interface SetVotingState {
  currentSetFinished: string; // e.g. 'M'
  timerRemaining: number; // seconds left to vote, e.g. 10
  votingEndsAt?: number | null; // Authoritative epoch timestamp (ms) when voting ends
  eligibleSets: string[]; // sets available to vote on
  votes: Record<string, string>; // userId -> setCode (e.g. 'user_123': 'BOWL')
  winningSet: string | null;
  hasMajority: boolean;
  status: 'VOTING' | 'RESOLVED';
}

export interface UnsoldVotingState {
  timerRemaining: number;
  votingEndsAt?: number | null;
  unsoldCount: number;
  underfilledTeams: Array<{ teamCode: string; count: number; maxSquadSize: number }>;
  votes: Record<string, 'YES' | 'NO'>;
  approved: boolean;
  hasMajority: boolean;
  status: 'VOTING' | 'RESOLVED';
}

export interface RoomState {
  roomId: string;
  roomCode: string;
  phase: RoomPhase;
  hostId: string;
  config: AuctionConfig;
  participants: Record<string, Participant>;
  teamAssignments: Record<string, string>; // teamCode -> userId (e.g. 'CSK': '12345')
  teamRosters: Record<string, TeamRoster>; // teamCode -> TeamRoster
  currentLotIndex: number;
  currentLot?: {
    player: Player;
    lotNumber: number;
    totalLots?: number;
    lotIndexInSet?: number;
    totalLotsInSet?: number;
    highestBidLakhs: number;
    highestBidderId: string | null;
    highestBidderTeam: string | null;
    highestBidderName: string | null;
    timerRemaining: number;
    lotEndsAt?: number | null; // Authoritative epoch timestamp (ms) when current lot expires
    revealAt?: number | null; // Authoritative epoch timestamp (ms) when current lot reveals and bidding opens
    status: 'BIDDING' | 'SOLD' | 'UNSOLD';
    skipVotes?: string[]; // userIds who voted to skip/pass this lot
  };
  isPaused?: boolean;
  restoredPauseNotice?: boolean;
  pausedRemainingMs?: number | null;
  lastTimerConfigUpdatedAt?: number | null;
  setVotingState?: SetVotingState | null;
  unsoldVotingState?: UnsoldVotingState | null;
  queuedNextSet?: string | null;
  upcomingSets?: string[];
  upcomingPlayerIds?: string[];
  remainingSetCounts?: Record<string, number>;
  teamRatings?: TeamRatingResult[];
  teamWarnings?: Record<string, TeamXIWarning>;
  tournamentEligibility?: RoomTournamentEligibilityResult | null;
  tournament?: TournamentState | null;
  activeMatches?: Record<string, MatchPublicState>;
  soldLog: Array<{
    player: Player;
    teamCode: string | null;
    priceLakhs: number;
    status: 'SOLD' | 'UNSOLD';
  }>;
}

// Client -> Server messages
export type ClientMessage =
  | { type: 'AUTH'; token: string }
  | {
      type: 'JOIN_ROOM';
      roomCode: string;
      user: { id: string; username: string; avatarUrl?: string };
      initialConfig?: Partial<AuctionConfig>;
    }
  | { type: 'CLAIM_TEAM'; teamCode: string }
  | { type: 'UNCLAIM_TEAM' }
  | { type: 'TOGGLE_READY' }
  | { type: 'START_AUCTION' }
  | { type: 'PLACE_BID'; amountLakhs: number; lotNumber?: number }
  | { type: 'VOTE_SKIP' }
  | { type: 'FORCE_SKIP_LOT' }
  | { type: 'PAUSE_AUCTION' }
  | { type: 'RESUME_AUCTION' }
  | { type: 'ADVANCE_LOT' }
  | { type: 'RESET_AUCTION' }
  | { type: 'VOTE_NEXT_SET'; setCode: string }
  | { type: 'VOTE_UNSOLD_REDO'; choice: 'YES' | 'NO' }
  | { type: 'TRIGGER_UNSOLD_VOTING' }
  | { type: 'SELECT_NEXT_SET'; setCode: string }
  | { type: 'UPDATE_CONFIG'; config: Partial<AuctionConfig> }
  | { type: 'END_AUCTION' }
  | { type: 'LEAVE_ROOM' }
  | { type: 'REQUEST_RESYNC' }
  | { type: 'HEARTBEAT'; clientSentAt?: number }
  | { type: 'START_TOURNAMENT' }
  | { type: 'SUBMIT_MATCH_XI'; matchId: string; turnId: number; playerIds: string[] }
  | { type: 'SUBMIT_TOSS_DECISION'; matchId: string; turnId: number; decision: MatchTossDecision }
  | { type: 'SUBMIT_BATTING_TACTIC'; matchId: string; turnId: number; tactic: BattingTactic; nextBatterId?: string }
  | { type: 'SUBMIT_BOWLING_PLAN'; matchId: string; turnId: number; bowlerId: string; placement: BowlingPlacement }
  | { type: 'SUBMIT_NEXT_BATTER'; matchId: string; turnId: number; playerId: string }
  | { type: 'AUTO_PLAY_MATCH'; matchId: string; decline?: boolean }
  | { type: 'PAUSE_TOURNAMENT' }
  | { type: 'RESUME_TOURNAMENT' };

// Server -> Client messages
export type ServerMessage =
  | { type: 'AUTH_OK'; user: AuthUserProfile; serverTime?: number }
  | { type: 'HEARTBEAT_ACK'; clientSentAt?: number; serverTime: number }
  | { type: 'ROOM_STATE_SNAPSHOT'; state: RoomState | WireRoomState; seq?: number; serverTime?: number }
  | { type: 'PARTICIPANT_UPDATE'; participants: Record<string, Participant>; teamAssignments: Record<string, string>; seq?: number; serverTime?: number }
  | { type: 'TEAM_CLAIMED'; teamCode: string; userId: string; seq?: number; serverTime?: number }
  | { type: 'TEAM_UNCLAIMED'; teamCode: string; seq?: number; serverTime?: number }
  | { type: 'AUCTION_STARTED'; seq?: number; serverTime?: number }
  | {
      type: 'LOT_STARTED';
      lotIndex: number;
      lotNumber: number;
      totalLots: number;
      lotIndexInSet: number;
      totalLotsInSet: number;
      playerId?: string;
      player?: Player;
      basePriceLakhs: number;
      timerRemaining: number;
      lotEndsAt: number;
      revealAt?: number | null;
      upcomingSets: string[];
      upcomingPlayerIds?: string[];
      remainingSetCounts: Record<string, number>;
      queuedNextSet: string | null;
      isPaused: boolean;
      restoredPauseNotice: boolean;
      pausedRemainingMs: number | null;
      seq?: number;
      serverTime?: number;
    }
  | { type: 'HOST_CHANGED'; newHostId: string; newHostUsername: string; seq?: number; serverTime?: number }
  | {
      type: 'BID_UPDATE';
      lotNumber: number;
      totalLots?: number;
      highestBidLakhs: number;
      highestBidderId: string;
      highestBidderTeam: string | null;
      highestBidderName: string | null;
      timerRemaining: number;
      lotEndsAt?: number | null;
      skipVotes?: string[];
      seq?: number;
      serverTime?: number;
    }
  | { type: 'SET_VOTING_STATE'; setVotingState: SetVotingState | null; seq?: number; serverTime?: number }
  | { type: 'UNSOLD_VOTING_STATE'; unsoldVotingState: UnsoldVotingState | null; seq?: number; serverTime?: number }
  | { type: 'NEXT_SET_QUEUED'; setCode: string; seq?: number; serverTime?: number }
  | { type: 'BID_REJECTED'; reason: string; code?: string; serverTime?: number }
  | ({
      type: 'LOT_SOLD';
      lotNumber: number;
      winnerId: string;
      winnerTeam: string;
      winnerName: string | null;
      priceLakhs: number;
      purseRemainingLakhs: number;
      seq?: number;
      serverTime?: number;
    } & WirePlayerRef)
  | ({
      type: 'LOT_UNSOLD';
      lotNumber: number;
      priceLakhs: number;
      seq?: number;
      serverTime?: number;
    } & WirePlayerRef)
  | { type: 'AUCTION_COMPLETED'; summary: any; seq?: number; serverTime?: number }
  | { type: 'TEAM_XI_WARNING'; teamCode: string; blocked: boolean; messages: string[]; seq?: number; serverTime?: number }
  | {
      type: 'TOURNAMENT_STARTED';
      tournament: TournamentState;
      activeMatches: Record<string, MatchPublicState>;
      seq?: number;
      serverTime?: number;
    }
  | {
      type: 'TOURNAMENT_ROUND_STARTED';
      roundNumber: number;
      phase: TournamentState['phase'];
      activeMatches: Record<string, MatchPublicState>;
      seq?: number;
      serverTime?: number;
    }
  | { type: 'MATCH_XI_LOCKED'; matchId: string; turnId: number; teamCode: string; xiSubmitted: { teamA: boolean; teamB: boolean }; seq?: number; serverTime?: number }
  | { type: 'MATCH_TOSS_READY'; matchId: string; match: MatchPublicState; seq?: number; serverTime?: number }
  | { type: 'MATCH_STARTED'; matchId: string; match: MatchPublicState; seq?: number; serverTime?: number }
  | {
      type: 'MATCH_TURN_LOCKED';
      matchId: string;
      turnId: number;
      side: 'BATTING' | 'BOWLING';
      teamCode: string;
      battingLocked: boolean;
      bowlingLocked: boolean;
      seq?: number;
      serverTime?: number;
    }
  | {
      type: 'MATCH_OVER_RESULT';
      matchId: string;
      resolvedTurnId: number;
      nextTurnId: number;
      turnState: MatchTurnState;
      phase: MatchPublicState['phase'];
      turnEndsAt: number | null;
      revealEndsAt?: number | null;
      revealBallCount?: number;
      battingLocked: boolean;
      bowlingLocked: boolean;
      inningsDelta: MatchInningsDelta;
      newInnings?: {
        key: 'innings2' | 'superOver1' | 'superOver2';
        state: MatchInningsPublicState;
        superOverCount?: number;
      };
      overSummary: OverSummary | null;
      balls: BallEvent[];
      seq?: number;
      serverTime?: number;
    }
  | { type: 'MATCH_AUTO_PLAY_VOTED'; matchId: string; teamCode: string; autoPlayVotes: string[]; declinedByTeam?: string; seq?: number; serverTime?: number }
  | {
      type: 'TOURNAMENT_MATCH_COMPLETED';
      matchId: string;
      result: TournamentFixtureResult;
      updatedFixtures: TournamentFixture[];
      standings: TournamentStanding[];
      phase: TournamentState['phase'];
      championTeamCode: string | null;
      runnerUpTeamCode: string | null;
      autoPlayed: boolean;
      seq?: number;
      serverTime?: number;
    }
  | { type: 'TOURNAMENT_COMPLETED'; tournament: TournamentState; seq?: number; serverTime?: number }
  | { type: 'TOURNAMENT_PAUSED'; pausedRemainingByMatch: Record<string, number>; seq?: number; serverTime?: number }
  | {
      type: 'TOURNAMENT_RESUMED';
      turnDeadlinesByMatch: Record<string, { turnEndsAt: number | null; xiPrepEndsAt: number | null; revealEndsAt?: number | null }>;
      seq?: number;
      serverTime?: number;
    }
  | { type: 'ROOM_DISCARDED'; reason: string; seq?: number; serverTime?: number }
  | { type: 'ERROR'; message: string; code?: string; serverTime?: number };
