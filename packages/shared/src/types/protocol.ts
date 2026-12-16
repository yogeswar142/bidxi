import { Player } from './player';
import { AuthUserProfile } from './auth';
import type { WirePlayerRef, WireRoomState } from './wireState';

export type RoomPhase = 'LOBBY' | 'AUCTION' | 'COMPLETED';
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
  currentSetFinished: string; // e.g. 'M1'
  timerRemaining: number; // seconds left to vote, e.g. 10
  votingEndsAt?: number | null; // Authoritative epoch timestamp (ms) when voting ends
  eligibleSets: string[]; // sets available to vote on
  votes: Record<string, string>; // userId -> setCode (e.g. 'user_123': 'FAST1')
  winningSet: string | null;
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
  queuedNextSet?: string | null;
  upcomingSets?: string[];
  remainingSetCounts?: Record<string, number>;
  teamRatings?: TeamRatingResult[];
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
  | { type: 'SELECT_NEXT_SET'; setCode: string }
  | { type: 'UPDATE_CONFIG'; config: Partial<AuctionConfig> }
  | { type: 'END_AUCTION' }
  | { type: 'LEAVE_ROOM' }
  | { type: 'REQUEST_RESYNC' }
  | { type: 'HEARTBEAT'; clientSentAt?: number };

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
  | { type: 'ROOM_DISCARDED'; reason: string; seq?: number; serverTime?: number }
  | { type: 'ERROR'; message: string; code?: string; serverTime?: number };
