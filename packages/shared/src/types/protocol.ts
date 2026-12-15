import { Player } from './player';

export type RoomPhase = 'LOBBY' | 'AUCTION' | 'COMPLETED';

export interface Participant {
  userId: string;
  username: string;
  avatarUrl?: string;
  teamCode: string | null; // e.g. 'CSK', 'MI', or null if not yet chosen
  teamName: string | null;
  isHost: boolean;
  isReady: boolean;
  connected: boolean;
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
    status: 'BIDDING' | 'SOLD' | 'UNSOLD';
    skipVotes?: string[]; // userIds who voted to skip/pass this lot
  };
  setVotingState?: SetVotingState | null;
  queuedNextSet?: string | null;
  upcomingSets?: string[];
  soldLog: Array<{
    player: Player;
    teamCode: string | null;
    priceLakhs: number;
    status: 'SOLD' | 'UNSOLD';
  }>;
}

// Client -> Server messages
export type ClientMessage =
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
  | { type: 'PLACE_BID'; amountLakhs: number }
  | { type: 'VOTE_SKIP' }
  | { type: 'FORCE_SKIP_LOT' }
  | { type: 'VOTE_NEXT_SET'; setCode: string }
  | { type: 'SELECT_NEXT_SET'; setCode: string }
  | { type: 'UPDATE_CONFIG'; config: Partial<AuctionConfig> }
  | { type: 'END_AUCTION' }
  | { type: 'LEAVE_ROOM' }
  | { type: 'HEARTBEAT' };

// Server -> Client messages
export type ServerMessage =
  | { type: 'ROOM_STATE_SNAPSHOT'; state: RoomState }
  | { type: 'PARTICIPANT_UPDATE'; participants: Record<string, Participant>; teamAssignments: Record<string, string> }
  | { type: 'TEAM_CLAIMED'; teamCode: string; userId: string }
  | { type: 'TEAM_UNCLAIMED'; teamCode: string }
  | { type: 'AUCTION_STARTED' }
  | {
      type: 'BID_UPDATE';
      lotNumber: number;
      totalLots?: number;
      highestBidLakhs: number;
      highestBidderId: string;
      highestBidderTeam: string | null;
      highestBidderName: string | null;
      timerRemaining: number;
      skipVotes?: string[];
    }
  | { type: 'SET_VOTING_STATE'; setVotingState: SetVotingState | null }
  | { type: 'NEXT_SET_QUEUED'; setCode: string }
  | { type: 'BID_REJECTED'; reason: string }
  | { type: 'LOT_SOLD'; player: Player; winnerId: string; priceLakhs: number }
  | { type: 'LOT_UNSOLD'; player: Player }
  | { type: 'AUCTION_COMPLETED'; summary: any }
  | { type: 'ROOM_DISCARDED'; reason: string }
  | { type: 'ERROR'; message: string };
