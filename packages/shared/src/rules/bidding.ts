import { Player } from '../types/player';

export const IPL_TEAM_CODES = [
  'CSK',
  'MI',
  'RCB',
  'KKR',
  'RR',
  'SRH',
  'GT',
  'LSG',
  'DC',
  'PK',
] as const;

export type IplTeamCode = (typeof IPL_TEAM_CODES)[number];

export const ROOM_CONFIG_LIMITS = {
  MIN_PURSE_CR: 20,
  MAX_PURSE_CR: 500,
  MIN_TIMER_SEC: 5,
  MAX_TIMER_SEC: 60,
  MIN_SQUAD_SIZE: 2,
  MAX_SQUAD_SIZE: 25,
  MIN_OVERSEAS: 0,
  MAX_OVERSEAS: 15,
  MAX_ROOM_CONNECTIONS: 20,
} as const;

export function getLowestBasePriceLakhs(players: ReadonlyArray<Player>): number {
  let lowest = Infinity;
  for (const player of players) {
    const bp = player?.auction?.basePriceLakhs;
    if (typeof bp === 'number' && Number.isFinite(bp) && bp > 0 && bp < lowest) {
      lowest = bp;
    }
  }
  return Number.isFinite(lowest) ? lowest : 20;
}

/**
 * Shared primary bid increment rule derived from the client auction stage:
 * - Below ₹10 Cr (1000 Lakhs): +₹25L default step
 * - At/above ₹10 Cr (1000 Lakhs): +₹50L default step
 */
export function getDefaultBidIncrementLakhs(currentBidLakhs: number): number {
  return currentBidLakhs >= 1000 ? 50 : 25;
}

/**
 * Quick increment buttons shown in the UI:
 * - Below ₹10 Cr: +₹20L, +₹50L, +₹1.00 Cr
 * - At/above ₹10 Cr: +₹50L, +₹1.00 Cr (since +20L is below the 50L slab)
 */
export function getQuickBidIncrementsLakhs(currentBidLakhs: number): readonly number[] {
  return currentBidLakhs >= 1000 ? [50, 100] : [20, 50, 100];
}

/**
 * All valid raise increments accepted on an active leading bid:
 * the primary paddle increment plus the quick increment buttons.
 */
export function getAllowedBidIncrementsLakhs(currentBidLakhs: number): readonly number[] {
  return currentBidLakhs >= 1000 ? [50, 100] : [20, 25, 50, 100];
}

/**
 * Computes the exact bid amount submitted by the UI:
 * - On an unbid lot (`!hasLeadingBid`), opening bid ALWAYS equals `basePriceLakhs`.
 * - On an active lot (`hasLeadingBid`), adds `incrementLakhs` (or default step).
 */
export function getNextBidAmountLakhs(params: {
  basePriceLakhs: number;
  currentBidLakhs: number;
  hasLeadingBid: boolean;
  incrementLakhs?: number;
}): number {
  const { basePriceLakhs, currentBidLakhs, hasLeadingBid, incrementLakhs } = params;
  if (!hasLeadingBid) {
    return basePriceLakhs;
  }
  const step = incrementLakhs ?? getDefaultBidIncrementLakhs(currentBidLakhs);
  return currentBidLakhs + step;
}

export type BidValidationResult =
  | { valid: true }
  | { valid: false; code: 'INVALID_BID_AMOUNT' | 'OPENING_BID_MUST_EQUAL_BASE' | 'OUTBID' | 'INVALID_INCREMENT'; reason: string };

/**
 * Validates any client-submitted bid amount against the shared increment and opening-bid rules.
 */
export function validateBidAmount(params: {
  amountLakhs: number;
  basePriceLakhs: number;
  currentBidLakhs: number;
  hasLeadingBid: boolean;
}): BidValidationResult {
  const { amountLakhs, basePriceLakhs, currentBidLakhs, hasLeadingBid } = params;

  if (typeof amountLakhs !== 'number' || !Number.isSafeInteger(amountLakhs) || amountLakhs <= 0) {
    return {
      valid: false,
      code: 'INVALID_BID_AMOUNT',
      reason: 'Bid amount must be a positive integer in Lakhs',
    };
  }

  if (!hasLeadingBid) {
    if (amountLakhs !== basePriceLakhs) {
      return {
        valid: false,
        code: 'OPENING_BID_MUST_EQUAL_BASE',
        reason: `Opening bid must match the player's base price (₹${basePriceLakhs} L)`,
      };
    }
    return { valid: true };
  }

  if (amountLakhs <= currentBidLakhs) {
    return {
      valid: false,
      code: 'OUTBID',
      reason: `Bid rejected — current high bid is already ₹${currentBidLakhs} L`,
    };
  }

  const diff = amountLakhs - currentBidLakhs;
  const allowed = getAllowedBidIncrementsLakhs(currentBidLakhs);
  if (!allowed.includes(diff)) {
    return {
      valid: false,
      code: 'INVALID_INCREMENT',
      reason: `Invalid bid increment (+₹${diff} L). Allowed raises: ${allowed.map((v) => `+₹${v}L`).join(', ')}`,
    };
  }

  return { valid: true };
}

/**
 * Computes maximum bid permitted while reserving enough purse to complete mandatory minimum squad slots.
 */
export function calculateMaxAllowedBidLakhs(params: {
  purseRemainingLakhs: number;
  currentSquadSize: number;
  minSquadSize: number;
  minReservePerSlotLakhs: number;
}): {
  maxAllowedBidLakhs: number;
  reserveRequiredLakhs: number;
  vacantMandatorySlotsAfterThis: number;
} {
  const vacantMandatorySlotsAfterThis = Math.max(0, params.minSquadSize - params.currentSquadSize - 1);
  const reserveRequiredLakhs = vacantMandatorySlotsAfterThis * params.minReservePerSlotLakhs;
  const maxAllowedBidLakhs = Math.max(0, params.purseRemainingLakhs - reserveRequiredLakhs);
  return {
    maxAllowedBidLakhs,
    reserveRequiredLakhs,
    vacantMandatorySlotsAfterThis,
  };
}
