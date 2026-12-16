import { Player } from '../types/player';
import { BowlingKind, SimPlayer, SimPlayerAttributes } from './types';

const clamp = (val: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, val));

const SPIN_NAME_TOKENS = new Set([
  'maheesh theekshana',
  'prashant solanki',
  'kuldeep yadav',
  'sai kishore',
  'varun chakaravarthy',
  'anukul roy',
  'ravi bishnoi',
  'murugan ashwin',
  'mayank markande',
  'rahul chahar',
  'yuzvendra chahal',
  'moeen ali',
  'ravindra jadeja',
  'mitchell santner',
  'axar patel',
  'rashid khan',
  'sunil narine',
  'krunal pandya',
  'ayush badoni',
  'krishnappa gowtham',
  'hrithik shokeen',
  'fabian allen',
  'kumar kartikeya singh',
  'shahbaz ahmed',
  'wanindu hasaranga',
  'ravichandran ashwin',
  'washington sundar',
  'shreyas gopal',
  'jagadeesha suchith',
  'harpreet brar',
  'swapnil singh',
  'liam livingstone',
  'abhishek sharma',
  'riyan parag',
  'glenn maxwell',
  'deepak hooda',
  'nitish rana',
  'lalit yadav',
  'mahipal lomror',
  'aiden markram',
]);

export function formatShortPlayerName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  if (parts.length <= 1) return parts[0] || fullName;
  const first = parts[0];
  const rest = parts.slice(1).join(' ');
  if (rest.length >= 12) return rest;
  return `${first[0]}. ${rest}`;
}

export function isSpinBowler(player: Player): boolean {
  if (player.subRole === 'SPIN') return true;
  if (player.subRole === 'FAST') return false;
  return SPIN_NAME_TOKENS.has(player.name.trim().toLowerCase());
}

export function isPlayerCredibleBowler(player: Player): boolean {
  const totalWkts = (player.stats.iplBowling?.wickets ?? 0) + (player.stats.t20iBowling?.wickets ?? 0);
  const totalBalls = (player.stats.iplBowling?.balls ?? 0) + (player.stats.t20iBowling?.balls ?? 0);
  return (
    player.role === 'BOWLER' ||
    player.role === 'ALL_ROUNDER' ||
    player.auction.bowlingRating >= 34 ||
    totalWkts >= 5 ||
    totalBalls >= 48
  );
}

/**
 * Deterministic derivation of simulation attributes from existing Player dataset.
 * Never mutates source Player data.
 */
export function deriveSimAttributes(player: Player): SimPlayerAttributes {
  const batRating = clamp(player.auction.battingRating, 30, 99);
  const bowlRating = clamp(player.auction.bowlingRating, 30, 99);
  const fielding = clamp(player.auction.fieldingRating, 45, 95);

  const iplBat = player.stats.iplBatting;
  const t20iBat = player.stats.t20iBatting;
  const iplBowl = player.stats.iplBowling;
  const t20iBowl = player.stats.t20iBowling;

  const bf = (iplBat?.ballsFaced ?? 0) + (t20iBat?.ballsFaced ?? 0) * 0.85;
  const runs = (iplBat?.runs ?? 0) + (t20iBat?.runs ?? 0) * 0.85;
  const outs = Math.max(
    1,
    ((iplBat?.innings ?? 0) - (iplBat?.notOuts ?? 0)) + ((t20iBat?.innings ?? 0) - (t20iBat?.notOuts ?? 0)) * 0.85
  );
  const fours = (iplBat?.fours ?? 0) + (t20iBat?.fours ?? 0) * 0.85;
  const sixes = (iplBat?.sixes ?? 0) + (t20iBat?.sixes ?? 0) * 0.85;
  const matches = (iplBat?.matches ?? 0) + (t20iBat?.matches ?? 0) + Math.floor((iplBowl?.innings ?? 0) * 0.6);

  // Career batting strike rate & average with prior stabilization
  const effSr = ((runs + 115 * 1.4) / (bf + 140)) * 100;
  const effAvg = (runs + 19 * 6) / (outs + 6);
  const boundaryShare = bf > 0 ? (fours + sixes * 1.5) / bf : 0.12;
  const sixShare = bf > 0 ? sixes / bf : 0.035;

  const srDelta = clamp((effSr - 128) * 0.42, -12, 16);
  const avgDelta = clamp((effAvg - 25) * 0.45, -10, 12);
  const powerBias = clamp(srDelta * 0.6 + (boundaryShare - 0.14) * 90 + (sixShare - 0.045) * 140, -10, 14);
  const controlBias = clamp(avgDelta * 0.7 - srDelta * 0.15, -9, 12);

  const batControl = Math.round(clamp(batRating + controlBias * 0.55, 30, 99));
  const batPower = Math.round(clamp(batRating + powerBias * 0.65, 30, 99));

  // Subtle deterministic pace vs spin inclination based on style proxy (six-hitters excel vs spin/loft, classic anchors steady vs pace)
  const spinHitterEdge = clamp((sixShare - 0.05) * 90 - (player.isOverseas ? 1.0 : -1.5), -6, 6);
  const vsPace = Math.round(clamp(batRating + avgDelta * 0.25 - spinHitterEdge * 0.4, 30, 99));
  const vsSpin = Math.round(clamp(batRating + spinHitterEdge * 0.75, 30, 99));

  const temperament = Math.round(
    clamp(batRating * 0.62 + Math.min(24, matches * 0.14) + clamp(player.captaincyExperience * 1.4, 0, 10) + 12, 32, 99)
  );

  // Bowling metrics
  const bowlingKind: BowlingKind = isSpinBowler(player) ? 'SPIN' : 'PACE';
  const bBalls = (iplBowl?.balls ?? 0) + (t20iBowl?.balls ?? 0) * 0.85;
  const bRuns = (iplBowl?.runsConceded ?? 0) + (t20iBowl?.runsConceded ?? 0) * 0.85;
  const bWkts = (iplBowl?.wickets ?? 0) + (t20iBowl?.wickets ?? 0) * 0.85;

  const effEcon = ((bRuns + (8.4 / 6) * 140) / (bBalls + 140)) * 6;
  const effBowlSr = (bBalls + 140) / (bWkts + 6);
  const econTilt = clamp((8.3 - effEcon) * 3.8, -8, 10);
  const strikeTilt = clamp((20.5 - effBowlSr) * 1.15, -8, 10);

  const canBowl = isPlayerCredibleBowler(player);
  const bowlAccuracy = canBowl ? Math.round(clamp(bowlRating + econTilt * 0.55, 30, 99)) : 30;
  const bowlStrike = canBowl ? Math.round(clamp(bowlRating + strikeTilt * 0.55, 30, 99)) : 30;
  const deathSkill = canBowl
    ? Math.round(clamp(bowlRating * 0.72 + econTilt * 0.85 + (bowlingKind === 'PACE' ? 5 : 2) + Math.min(10, matches * 0.08) + 8, 30, 99))
    : 30;

  return {
    batControl,
    batPower,
    vsPace,
    vsSpin,
    temperament,
    canBowl,
    bowlingKind,
    bowlAccuracy,
    bowlStrike,
    deathSkill,
    fielding,
    isKeeper: isPlayerWicketKeeper(player),
  };
}

export function isPlayerWicketKeeper(player: Player): boolean {
  return (
    player.role === 'WICKET_KEEPER' ||
    player.subRole === 'WK' ||
    player.auction?.subRole === 'WK'
  );
}

export function toSimPlayer(player: Player): SimPlayer {
  return {
    id: player.id,
    name: player.name,
    shortName: formatShortPlayerName(player.name),
    role: player.role,
    subRole: player.subRole ?? (player.role === 'WICKET_KEEPER' ? 'WK' : player.role === 'ALL_ROUNDER' ? 'AR' : player.role === 'BOWLER' ? 'FAST' : 'BAT'),
    isOverseas: player.isOverseas,
    overallRating: player.auction.overallRating,
    battingRating: player.auction.battingRating,
    bowlingRating: player.auction.bowlingRating,
    traits: (player.traits ?? []).slice(0, 3),
    attrs: deriveSimAttributes(player),
  };
}

export interface XIValidationResult {
  valid: boolean;
  reasons: string[];
  overseasCount: number;
  bowlerCount: number;
  wkCount: number;
}

/**
 * Validates that an XI obeys tournament rules:
 * - Exactly 11 distinct players belonging to the squad
 * - At most 4 overseas players
 * - At least 1 wicketkeeper (no minimum batters or minimum bowlers requirement)
 */
export function validateMatchXI(
  xiPlayerIds: ReadonlyArray<string>,
  squadPlayers: ReadonlyArray<Player>,
  maxOverseas = 4
): XIValidationResult {
  const reasons: string[] = [];
  const squadMap = new Map(squadPlayers.map((p) => [p.id, p]));
  const seen = new Set<string>();
  const resolved: Player[] = [];

  if (xiPlayerIds.length !== 11) {
    reasons.push(`Playing XI must contain exactly 11 players (got ${xiPlayerIds.length})`);
  }

  for (const id of xiPlayerIds) {
    if (seen.has(id)) {
      reasons.push(`Duplicate player in XI: ${id}`);
      continue;
    }
    seen.add(id);
    const p = squadMap.get(id);
    if (!p) {
      reasons.push(`Player ${id} is not in this team's squad`);
      continue;
    }
    resolved.push(p);
  }

  const overseasCount = resolved.filter((p) => p.isOverseas).length;
  if (overseasCount > maxOverseas) {
    reasons.push(`Too many overseas players in XI (${overseasCount}/${maxOverseas})`);
  }

  const wkCount = resolved.filter((p) => isPlayerWicketKeeper(p)).length;
  if (wkCount < 1) {
    reasons.push('Playing XI must include at least 1 wicketkeeper');
  }

  const bowlerCount = resolved.filter((p) => isPlayerCredibleBowler(p)).length;

  return {
    valid: reasons.length === 0,
    reasons,
    overseasCount,
    bowlerCount,
    wkCount,
  };
}

/**
 * Checks whether a full squad has ANY legal 11-player XI combination
 * (11 players, <= 4 overseas, >= 1 wicketkeeper; no min batters or bowlers).
 */
export function canFormLegalXI(squadPlayers: ReadonlyArray<Player>, maxOverseas = 4): XIValidationResult {
  const reasons: string[] = [];
  if (squadPlayers.length < 11) {
    reasons.push(`Squad needs at least 11 players (${squadPlayers.length}/11)`);
  }
  const domesticCount = squadPlayers.filter((p) => !p.isOverseas).length;
  const minDomesticNeeded = Math.max(0, 11 - maxOverseas);
  if (domesticCount < minDomesticNeeded) {
    reasons.push(`Need at least ${minDomesticNeeded} domestic players for a legal XI (${domesticCount}/${minDomesticNeeded})`);
  }

  // Exact feasibility check: pick 1 eligible WK (preferring domestic WK to save OS quota), then fill 10 slots within maxOverseas
  const keepers = squadPlayers
    .filter((p) => isPlayerWicketKeeper(p))
    .sort((a, b) => Number(a.isOverseas) - Number(b.isOverseas) || b.auction.overallRating - a.auction.overallRating);

  let wkCount = 0;
  let osUsed = 0;
  const pickedIds = new Set<string>();
  for (const k of keepers) {
    if (k.isOverseas && osUsed >= maxOverseas) continue;
    wkCount = 1;
    if (k.isOverseas) osUsed++;
    pickedIds.add(k.id);
    break;
  }

  const others = squadPlayers
    .filter((p) => !pickedIds.has(p.id))
    .sort((a, b) => Number(a.isOverseas) - Number(b.isOverseas) || b.auction.overallRating - a.auction.overallRating);

  let nonWkPicked = 0;
  let pickedBowlers = 0;
  if (wkCount === 1) {
    const pickedKeeper = squadPlayers.find((p) => pickedIds.has(p.id));
    if (pickedKeeper && isPlayerCredibleBowler(pickedKeeper)) pickedBowlers++;
  }
  for (const p of others) {
    if (wkCount + nonWkPicked >= 11) break;
    if (p.isOverseas && osUsed >= maxOverseas) continue;
    nonWkPicked++;
    if (p.isOverseas) osUsed++;
    if (isPlayerCredibleBowler(p)) pickedBowlers++;
  }

  if (wkCount < 1) {
    reasons.push(
      maxOverseas === 0
        ? 'Need at least 1 domestic wicketkeeper in the squad'
        : 'Squad must include at least 1 wicketkeeper for a legal Playing XI'
    );
  }
  if (wkCount + nonWkPicked < 11 && squadPlayers.length >= 11 && domesticCount >= minDomesticNeeded && wkCount >= 1) {
    reasons.push(`Cannot assemble 11 players within the ${maxOverseas}-overseas limit`);
  }

  return {
    valid: reasons.length === 0,
    reasons,
    overseasCount: Math.min(maxOverseas, squadPlayers.filter((p) => p.isOverseas).length),
    bowlerCount: pickedBowlers,
    wkCount,
  };
}

/**
 * Sensible deterministic auto-pick & batting order for a squad (timeout fallback or bots).
 * Guarantees a legal XI whenever `canFormLegalXI` is true.
 */
export function buildOptimalLegalXI(squadPlayers: ReadonlyArray<Player>, maxOverseas = 4): SimPlayer[] {
  const ranked = [...squadPlayers].sort((a, b) => b.auction.overallRating - a.auction.overallRating);
  const chosen: Player[] = [];
  const chosenIds = new Set<string>();
  let osUsed = 0;

  const tryAdd = (p: Player): boolean => {
    if (chosen.length >= 11 || chosenIds.has(p.id)) return false;
    if (p.isOverseas && osUsed >= maxOverseas) return false;
    chosen.push(p);
    chosenIds.add(p.id);
    if (p.isOverseas) osUsed++;
    return true;
  };

  // 1. Ensure at least 1 Wicketkeeper (respecting overseas cap when domestic WKs are needed)
  const sortedKeepers = ranked
    .filter((p) => isPlayerWicketKeeper(p))
    .sort((a, b) => (maxOverseas === 0 ? Number(a.isOverseas) - Number(b.isOverseas) : b.auction.overallRating - a.auction.overallRating));
  for (const p of sortedKeepers) {
    if (tryAdd(p)) break;
  }

  // 2. Soft preference for up to 5 bowlers for balanced AI lineups (not a hard rule)
  const sortedBowlers = ranked.filter((p) => isPlayerCredibleBowler(p));
  for (const p of sortedBowlers) {
    if (chosen.filter((c) => isPlayerCredibleBowler(c)).length >= 5) break;
    tryAdd(p);
  }

  // 3. Fill remaining slots up to 11 with best remaining by OVR respecting OS cap
  for (const p of ranked) {
    if (chosen.length >= 11) break;
    tryAdd(p);
  }

  // 4. Order batting lineup sensibly: Top batters/WK -> ARs -> tail bowlers
  const orderScore = (p: Player): number => {
    if (p.role === 'BATTER') return 300 + p.auction.battingRating;
    if (p.role === 'WICKET_KEEPER') return 260 + p.auction.battingRating;
    if (p.role === 'ALL_ROUNDER') return 160 + p.auction.battingRating - p.auction.bowlingRating * 0.25;
    return p.auction.battingRating;
  };

  chosen.sort((a, b) => orderScore(b) - orderScore(a));
  return chosen.map(toSimPlayer);
}
