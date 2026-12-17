import rawPlayers from '../data/players.json';
import { Player } from './player';
import {
  AuctionConfig,
  MatchPublicState,
  Participant,
  RoomPhase,
  SetVotingState,
  TeamRatingResult,
  TeamRoster,
  TeamXIWarning,
  UnsoldVotingState,
} from './protocol';
import type { RoomTournamentEligibilityResult } from '../tournament/eligibility';
import type { TournamentState } from '../tournament/types';

const canonicalPlayersList: Player[] = rawPlayers as Player[];
export const CANONICAL_PLAYER_BY_ID: Map<string, Player> = new Map(canonicalPlayersList.map((p) => [p.id, p]));

export interface WirePlayerRef {
  playerId?: string;
  player?: Player;
}

export interface WireTeamRoster {
  teamCode: string;
  purseRemainingLakhs: number;
  players: Array<WirePlayerRef & { priceLakhs: number }>;
}

export interface WireSoldLogEntry extends WirePlayerRef {
  teamCode: string | null;
  priceLakhs: number;
  status: 'SOLD' | 'UNSOLD';
}

export interface WireCurrentLot extends WirePlayerRef {
  lotNumber: number;
  totalLots?: number;
  lotIndexInSet?: number;
  totalLotsInSet?: number;
  highestBidLakhs: number;
  highestBidderId: string | null;
  highestBidderTeam: string | null;
  highestBidderName: string | null;
  timerRemaining: number;
  lotEndsAt?: number | null;
  revealAt?: number | null;
  status: 'BIDDING' | 'SOLD' | 'UNSOLD';
  skipVotes?: string[];
}

export interface WireRoomState {
  roomId: string;
  roomCode: string;
  phase: RoomPhase;
  hostId: string;
  config: AuctionConfig;
  participants: Record<string, Participant>;
  teamAssignments: Record<string, string>;
  teamRosters: Record<string, WireTeamRoster>;
  currentLotIndex: number;
  currentLot?: WireCurrentLot;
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
  soldLog: WireSoldLogEntry[];
}

export function isCanonicalPlayer(player: Player): boolean {
  const canon = CANONICAL_PLAYER_BY_ID.get(player.id);
  if (!canon) return false;
  return (
    canon.name === player.name &&
    canon.auction.basePriceLakhs === player.auction.basePriceLakhs &&
    canon.auction.overallRating === player.auction.overallRating
  );
}

export function toWirePlayerRef(player: Player): WirePlayerRef {
  if (isCanonicalPlayer(player)) {
    return { playerId: player.id };
  }
  return { player };
}

export function fromWirePlayerRef(ref: WirePlayerRef): Player | null {
  if (ref.player) {
    return ref.player;
  }
  if (ref.playerId) {
    return CANONICAL_PLAYER_BY_ID.get(ref.playerId) ?? null;
  }
  return null;
}

export function compactTeamRostersForWire(
  rosters: Record<string, TeamRoster>
): Record<string, WireTeamRoster> {
  const out: Record<string, WireTeamRoster> = {};
  for (const [code, roster] of Object.entries(rosters)) {
    out[code] = {
      teamCode: roster.teamCode,
      purseRemainingLakhs: roster.purseRemainingLakhs,
      players: roster.players.map((item) => ({
        ...toWirePlayerRef(item.player),
        priceLakhs: item.priceLakhs,
      })),
    };
  }
  return out;
}

export function hydrateWireTeamRosters(
  rosters: Record<string, TeamRoster | WireTeamRoster>
): Record<string, TeamRoster> {
  const out: Record<string, TeamRoster> = {};
  for (const [code, roster] of Object.entries(rosters || {})) {
    const players: TeamRoster['players'] = [];
    for (const item of roster.players || []) {
      const resolved = fromWirePlayerRef(item as WirePlayerRef);
      if (resolved) {
        players.push({ player: resolved, priceLakhs: item.priceLakhs });
      }
    }
    out[code] = {
      teamCode: roster.teamCode,
      purseRemainingLakhs: roster.purseRemainingLakhs,
      players,
    };
  }
  return out;
}

export function compactRoomStateForWire<TState extends {
  teamRosters: Record<string, TeamRoster>;
  soldLog: Array<{ player: Player; teamCode: string | null; priceLakhs: number; status: 'SOLD' | 'UNSOLD' }>;
  currentLot?: { player: Player } & Record<string, any>;
}>(state: TState): WireRoomState {
  const { currentLot, teamRosters, soldLog, ...rest } = state as any;

  let wireLot: WireCurrentLot | undefined;
  if (currentLot) {
    const { player, ...lotRest } = currentLot;
    wireLot = {
      ...lotRest,
      ...toWirePlayerRef(player),
    };
  }

  return {
    ...rest,
    teamRosters: compactTeamRostersForWire(teamRosters),
    soldLog: soldLog.map((entry: { player: Player; teamCode: string | null; priceLakhs: number; status: 'SOLD' | 'UNSOLD' }) => ({
      ...toWirePlayerRef(entry.player),
      teamCode: entry.teamCode,
      priceLakhs: entry.priceLakhs,
      status: entry.status,
    })),
    ...(wireLot ? { currentLot: wireLot } : {}),
  };
}

export function hydrateWireRoomState(wire: any): any {
  if (!wire || typeof wire !== 'object') return wire;

  const hydratedSoldLog = Array.isArray(wire.soldLog)
    ? wire.soldLog
        .map((entry: WireSoldLogEntry) => {
          const player = fromWirePlayerRef(entry);
          return player
            ? {
                player,
                teamCode: entry.teamCode,
                priceLakhs: entry.priceLakhs,
                status: entry.status,
              }
            : null;
        })
        .filter(Boolean)
    : [];

  let hydratedLot = wire.currentLot;
  if (wire.currentLot) {
    const lotPlayer = fromWirePlayerRef(wire.currentLot);
    if (lotPlayer) {
      const { playerId: _pid, ...lotRest } = wire.currentLot;
      hydratedLot = {
        ...lotRest,
        player: lotPlayer,
      };
    }
  }

  return {
    ...wire,
    ...(wire.activeMatches ? { activeMatches: { ...wire.activeMatches } } : {}),
    teamRosters: hydrateWireTeamRosters(wire.teamRosters || {}),
    soldLog: hydratedSoldLog,
    ...(hydratedLot !== undefined ? { currentLot: hydratedLot } : {}),
  };
}
