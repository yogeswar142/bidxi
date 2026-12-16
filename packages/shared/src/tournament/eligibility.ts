import { canFormLegalXI } from '../simulation/attributes';
import { AuctionConfig, RoomState } from '../types/protocol';
import {
  TOURNAMENT_MAX_OVERSEAS_XI,
  TOURNAMENT_MIN_SQUAD_SIZE,
} from './types';

export interface ConfigEligibilityResult {
  eligible: boolean;
  reason?: string;
}

export interface IneligibleTeamDetail {
  teamCode: string;
  reasons: string[];
}

export interface RoomTournamentEligibilityResult {
  eligible: boolean;
  reasons: string[];
  eligibleTeams: string[];
  ineligibleTeams: IneligibleTeamDetail[];
}

/**
 * Tournament mode requires rounds configured with at least 11 players per squad.
 * Fast Blitz rounds (< 11 players, e.g. 5-player blitz) cannot launch tournament mode.
 */
export function isTournamentEligibleConfig(config: AuctionConfig): ConfigEligibilityResult {
  if (config.minSquadSize < TOURNAMENT_MIN_SQUAD_SIZE || config.maxSquadSize < TOURNAMENT_MIN_SQUAD_SIZE) {
    return {
      eligible: false,
      reason: `Tournament mode requires a minimum squad size of ${TOURNAMENT_MIN_SQUAD_SIZE} players (not supported for blitz rounds).`,
    };
  }
  return { eligible: true };
}

/**
 * Checks whether a room and its drafted squads can enter tournament mode:
 * - Room config enforces >= 11 squad size (excludes Fast Blitz)
 * - At least 2 claimed franchises can field a legal 11-player XI
 *   (>= 11 squad players, <= 4 overseas, >= 1 wicketkeeper; no min batters or bowlers)
 */
export function evaluateTournamentRoomEligibility(
  state: RoomState
): RoomTournamentEligibilityResult {
  const reasons: string[] = [];
  const cfgCheck = isTournamentEligibleConfig(state.config);
  if (!cfgCheck.eligible && cfgCheck.reason) {
    reasons.push(cfgCheck.reason);
  }

  const eligibleTeams: string[] = [];
  const ineligibleTeams: IneligibleTeamDetail[] = [];

  for (const teamCode of Object.keys(state.teamAssignments)) {
    const roster = state.teamRosters[teamCode];
    const players = roster ? roster.players.map((entry) => entry.player) : [];
    const xiCheck = canFormLegalXI(players, TOURNAMENT_MAX_OVERSEAS_XI);

    if (xiCheck.valid) {
      eligibleTeams.push(teamCode);
    } else {
      ineligibleTeams.push({ teamCode, reasons: xiCheck.reasons });
    }
  }

  if (eligibleTeams.length < 2) {
    reasons.push(
      `At least 2 teams must each have a valid 11-player squad with >= 1 wicketkeeper (ready: ${eligibleTeams.length}).`
    );
  }

  return {
    eligible: reasons.length === 0,
    reasons,
    eligibleTeams,
    ineligibleTeams,
  };
}
