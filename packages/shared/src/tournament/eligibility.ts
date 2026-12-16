import { Player } from '../types/player';
import { canFormLegalXI, isPlayerWicketKeeper } from '../simulation/attributes';
import { AuctionConfig, RoomState, TeamXIWarning } from '../types/protocol';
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
 * Computes mid-auction XI eligibility warnings for a team so managers are alerted
 * before filling their squad if they risk lacking a keeper or enough domestic players.
 */
export function evaluateTeamAuctionEligibilityWarning(
  players: ReadonlyArray<Player>,
  config: AuctionConfig,
  maxOverseasXI = TOURNAMENT_MAX_OVERSEAS_XI
): TeamXIWarning {
  if (!isTournamentEligibleConfig(config).eligible || players.length === 0) {
    return { blocked: false, messages: [] };
  }

  const messages: string[] = [];
  let blocked = false;
  const maxSquad = Math.max(config.minSquadSize, config.maxSquadSize);
  const remainingSlots = Math.max(0, maxSquad - players.length);
  const wkCount = players.filter((p) => isPlayerWicketKeeper(p)).length;
  const domesticCount = players.filter((p) => !p.isOverseas).length;
  const minDomesticNeeded = Math.max(0, 11 - maxOverseasXI);

  if (wkCount === 0) {
    if (remainingSlots === 0) {
      blocked = true;
      messages.push('Squad full with 0 wicketkeepers — ineligible for Tournament (min 1 WK required).');
    } else if (players.length >= config.minSquadSize || remainingSlots <= 3) {
      messages.push(`Need at least 1 wicketkeeper for Tournament (${remainingSlots} slot${remainingSlots === 1 ? '' : 's'} left).`);
    }
  }

  const domesticShortfall = minDomesticNeeded - domesticCount;
  if (domesticShortfall > remainingSlots) {
    blocked = true;
    messages.push(
      `Only ${domesticCount} domestic players signed (${minDomesticNeeded} needed for max ${maxOverseasXI} overseas XI) — ineligible for Tournament.`
    );
  } else if (domesticShortfall > 0 && remainingSlots <= domesticShortfall + 1) {
    messages.push(`Need ${domesticShortfall} more domestic player${domesticShortfall === 1 ? '' : 's'} for a legal Tournament XI.`);
  }

  return { blocked, messages };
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
