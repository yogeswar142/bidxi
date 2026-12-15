import rawPlayers from '../data/players.json';
import { Player } from '../types/player';
import { AuctionConfig, RatingGrade, RoomState, TeamRatingResult, TeamRoster } from '../types/protocol';

export type BowlingStyleGroup = 'SPIN' | 'PACE' | 'NONE';

interface NormalizedCapability {
  player: Player;
  priceLakhs: number;
  ovrNorm: number;
  batImpact: number;
  bowlImpact: number;
  allRoundImpact: number;
  bestImpact: number;
  bowlingGroup: BowlingStyleGroup;
  isKeeper: boolean;
  isBowlingOption: boolean;
  isBattingOption: boolean;
}

/**
 * Spinners classified under ALL_ROUNDER in canonical dataset so spin coverage
 * accurately credits Rashid Khan, Ravindra Jadeja, Axar Patel, Sunil Narine, etc.
 */
const SPIN_ALL_ROUNDER_IDS = new Set([
  'moeen-ali-eng',
  'ravindra-jadeja-ind',
  'mitchell-santner-nz',
  'axar-patel-ind',
  'lalit-yadav-ind',
  'rahul-tewatia-ind',
  'rashid-khan-afg',
  'sunil-narine-wi',
  'deepak-hooda-ind',
  'krunal-pandya-ind',
  'ayush-badoni-ind',
  'karan-sharma-ind',
  'krishnappa-gowtham-ind',
  'hrithik-shokeen-ind',
  'fabian-allen-wi',
  'kumar-kartikeya-singh-ind',
  'liam-livingstone-eng',
  'harpreet-brar-ind',
  'glenn-maxwell-aus',
  'shahbaz-ahmed-ind',
  'mahipal-lomror-ind',
  'wanindu-hasaranga-sl',
  'ravichandran-ashwin-ind',
  'riyan-parag-ind',
  'abhishek-sharma-ind',
  'aiden-markram-sa',
  'washington-sundar-ind',
  'shreyas-gopal-ind',
  'abdul-samad-ind',
  'jagadeesha-suchith-ind',
]);

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function buildPercentileMap(values: number[]): (x: number) => number {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length <= 1) return () => 60;
  return (x: number) => {
    let lessCount = 0;
    let equalCount = 0;
    for (const v of sorted) {
      if (v < x) lessCount += 1;
      else if (v === x) equalCount += 1;
    }
    // Midpoint rank prevents large ties at baseline OVR (e.g. OVR=50) from inflating above true peers
    const midpointRatio = (lessCount + equalCount * 0.5) / sorted.length;
    return clamp(24 + midpointRatio * 74, 24, 98);
  };
}

interface RoleCalibrations {
  ovrBySub: Record<string, (v: number) => number>;
  batBySub: Record<string, (v: number) => number>;
  bowlBySub: Record<string, (v: number) => number>;
}

const CANONICAL_POOL = rawPlayers as Player[];

function createCalibrations(pool: Player[]): RoleCalibrations {
  const groups = ['BAT', 'WK', 'AR', 'FAST', 'SPIN'];
  const ovrBySub: Record<string, (v: number) => number> = {};
  const batBySub: Record<string, (v: number) => number> = {};
  const bowlBySub: Record<string, (v: number) => number> = {};

  for (const sub of groups) {
    const subset = pool.filter((p) => (p.subRole || p.role) === sub);
    ovrBySub[sub] = buildPercentileMap(subset.map((p) => p.auction.overallRating));
    batBySub[sub] = buildPercentileMap(subset.map((p) => p.auction.battingRating));
    bowlBySub[sub] = buildPercentileMap(subset.map((p) => p.auction.bowlingRating));
  }

  return { ovrBySub, batBySub, bowlBySub };
}

const CALIBRATION = createCalibrations(CANONICAL_POOL);

function getSubRoleKey(player: Player): 'BAT' | 'WK' | 'AR' | 'FAST' | 'SPIN' {
  if (player.subRole) return player.subRole;
  if (player.role === 'WICKET_KEEPER') return 'WK';
  if (player.role === 'ALL_ROUNDER') return 'AR';
  if (player.role === 'BATTER') return 'BAT';
  return 'FAST';
}

export function classifyPlayerBowlingGroup(player: Player): BowlingStyleGroup {
  if (player.subRole === 'SPIN') return 'SPIN';
  if (player.subRole === 'FAST') return 'PACE';

  const bowlWkts = player.stats.iplBowling?.wickets ?? 0;
  const bowlInns = player.stats.iplBowling?.innings ?? 0;
  const isCredible = player.auction.bowlingRating >= 34 || bowlWkts >= 5 || bowlInns >= 8;

  if (player.role === 'BOWLER') {
    return 'PACE';
  }
  if (player.role === 'ALL_ROUNDER' && isCredible) {
    return SPIN_ALL_ROUNDER_IDS.has(player.id) ? 'SPIN' : 'PACE';
  }
  return 'NONE';
}

function evaluatePlayerCapability(entry: { player: Player; priceLakhs: number }): NormalizedCapability {
  const { player, priceLakhs } = entry;
  const subKey = getSubRoleKey(player);
  const ovrPct = (CALIBRATION.ovrBySub[subKey] || CALIBRATION.ovrBySub.BAT)(player.auction.overallRating);
  const batPct = (CALIBRATION.batBySub[subKey] || CALIBRATION.batBySub.BAT)(player.auction.battingRating);
  const bowlPct = (CALIBRATION.bowlBySub[subKey] || CALIBRATION.bowlBySub.FAST)(player.auction.bowlingRating);

  // Subtle T20 phase bonuses from factual IPL stats (strike rate, economy, wicket volume)
  const iplBat = player.stats.iplBatting;
  const sr = iplBat?.strikeRate ?? 0;
  const avg = iplBat?.average ?? 0;
  const batBonus =
    iplBat && iplBat.innings >= 10
      ? clamp((sr - 126) * 0.14 + (avg - 22) * 0.16, -4, 7)
      : 0;

  const iplBowl = player.stats.iplBowling;
  const econ = iplBowl?.economy ?? 8.5;
  const wkts = iplBowl?.wickets ?? 0;
  const bowlBonus =
    iplBowl && iplBowl.innings >= 8
      ? clamp((8.1 - econ) * 2.2 + Math.min(4, wkts * 0.03), -4, 7)
      : 0;

  const fieldingBoost = clamp((player.auction.fieldingRating - 65) * 0.08, -2, 3);

  const batImpact =
    player.role === 'BOWLER'
      ? clamp(player.auction.battingRating * 0.72 + batBonus * 0.5, 18, 65)
      : clamp(batPct * 0.65 + ovrPct * 0.35 + batBonus + fieldingBoost, 32, 99);

  const bowlingGroup = classifyPlayerBowlingGroup(player);
  const isBowlingOption =
    player.role === 'BOWLER' ||
    (player.role === 'ALL_ROUNDER' && (player.auction.bowlingRating >= 36 || wkts >= 6 || (iplBowl?.innings ?? 0) >= 8));

  const bowlImpact = !isBowlingOption
    ? 18
    : clamp(bowlPct * 0.62 + ovrPct * 0.38 + bowlBonus + fieldingBoost, 32, 99);

  const allRoundImpact =
    player.role === 'ALL_ROUNDER'
      ? clamp(
          Math.max(batImpact, bowlImpact) * 0.62 + Math.min(batImpact, bowlImpact) * 0.38 + (isBowlingOption ? 4 : 0),
          36,
          99
        )
      : Math.max(batImpact, bowlImpact);

  const ovrNorm = clamp(ovrPct + fieldingBoost, 34, 99);
  const isKeeper = player.role === 'WICKET_KEEPER' || player.subRole === 'WK';
  const isBattingOption = player.role !== 'BOWLER';

  const bestImpact =
    player.role === 'ALL_ROUNDER'
      ? allRoundImpact
      : player.role === 'BOWLER'
      ? bowlImpact
      : batImpact;

  return {
    player,
    priceLakhs,
    ovrNorm,
    batImpact,
    bowlImpact,
    allRoundImpact,
    bestImpact,
    bowlingGroup,
    isKeeper,
    isBowlingOption,
    isBattingOption,
  };
}

interface CoreMetrics {
  keeperCount: number;
  bowlerCount: number;
  spinCount: number;
  paceCount: number;
  batterCount: number;
  top6BatAvg: number;
  topBowlAvg: number;
  avgCoreImpact: number;
  hasCaptain: boolean;
  coreEmptySlots: number;
  rawFitness: number;
}

function evaluateCoreFitness(
  core: NormalizedCapability[],
  coreSize: number
): CoreMetrics {
  const isBlitz = coreSize <= 5;
  const requiredBowlers = isBlitz ? 2 : 5;
  const requiredPace = isBlitz ? 1 : 2;
  const requiredBatters = isBlitz ? 3 : 6;

  let keeperCount = 0;
  let bowlerCount = 0;
  let spinCount = 0;
  let paceCount = 0;
  let batterCount = 0;
  let hasCaptain = false;

  const batScores: number[] = [];
  const bowlScores: number[] = [];

  for (const c of core) {
    if (c.isKeeper) keeperCount += 1;
    if (c.isBowlingOption) {
      bowlerCount += 1;
      bowlScores.push(c.bowlImpact);
    }
    if (c.bowlingGroup === 'SPIN') spinCount += 1;
    if (c.bowlingGroup === 'PACE') paceCount += 1;
    if (c.isBattingOption) {
      batterCount += 1;
      batScores.push(c.batImpact);
    } else if (c.batImpact >= 42) {
      batScores.push(c.batImpact);
    }
    if ((c.player.captaincyExperience || 0) > 0) hasCaptain = true;
  }

  batScores.sort((a, b) => b - a);
  bowlScores.sort((a, b) => b - a);

  const batSlots = Math.min(isBlitz ? 3 : 6, Math.max(1, batScores.length));
  const top6BatAvg =
    batScores.length > 0
      ? batScores.slice(0, batSlots).reduce((s, v) => s + v, 0) / batSlots
      : 0;

  const bowlSlots = requiredBowlers;
  const bowlFilled = Math.min(bowlSlots, bowlScores.length);
  const topBowlAvg =
    bowlFilled > 0
      ? bowlScores.slice(0, bowlFilled).reduce((s, v) => s + v, 0) / bowlSlots
      : 0;

  const avgCoreImpact =
    coreSize > 0
      ? core.reduce((s, c) => s + c.bestImpact, 0) / coreSize
      : 0;

  const coreEmptySlots = Math.max(0, coreSize - core.length);

  // Solver objective balancing raw player caliber + complete T20 unit roles
  let roleBonus = 0;
  roleBonus += keeperCount >= 1 ? 16 : -22;
  roleBonus += Math.min(bowlerCount, requiredBowlers) * 12;
  if (bowlerCount < requiredBowlers) {
    roleBonus -= (requiredBowlers - bowlerCount) * 18;
  } else if (!isBlitz && bowlerCount >= 6) {
    roleBonus += 5;
  }
  roleBonus += spinCount >= 1 ? 10 : -14;
  roleBonus += Math.min(paceCount, requiredPace) * 7;
  if (paceCount < requiredPace) {
    roleBonus -= (requiredPace - paceCount) * 12;
  }
  if (batterCount < requiredBatters) {
    roleBonus -= (requiredBatters - batterCount) * 11;
  }

  const rawFitness =
    avgCoreImpact * core.length +
    top6BatAvg * 0.25 +
    topBowlAvg * 0.25 +
    roleBonus -
    coreEmptySlots * 35;

  return {
    keeperCount,
    bowlerCount,
    spinCount,
    paceCount,
    batterCount,
    top6BatAvg,
    topBowlAvg,
    avgCoreImpact,
    hasCaptain,
    coreEmptySlots,
    rawFitness,
  };
}

/**
 * Deterministic constrained Core XI (or Core 5) optimizer.
 * Respects Playing XI overseas cap so hoarding >4 Overseas stars without strong local backups
 * correctly surfaces real Core limitations rather than fantasy all-star totals.
 */
function selectBestCore(
  capabilities: NormalizedCapability[],
  coreSize: number,
  coreMaxOS: number
): { core: NormalizedCapability[]; support: NormalizedCapability[]; metrics: CoreMetrics } {
  const domestic = capabilities
    .filter((c) => !c.player.isOverseas)
    .sort((a, b) => b.bestImpact - a.bestImpact);
  const overseas = capabilities
    .filter((c) => c.player.isOverseas)
    .sort((a, b) => b.bestImpact - a.bestImpact);

  const selectedSet = new Set<string>();
  const initialCore: NormalizedCapability[] = [];

  const pickBestAvailable = (pool: NormalizedCapability[], predicate: (c: NormalizedCapability) => boolean) => {
    const canTakeMoreOS = initialCore.filter((c) => c.player.isOverseas).length < coreMaxOS;
    const match = pool.find(
      (c) => !selectedSet.has(c.player.id) && predicate(c) && (!c.player.isOverseas || canTakeMoreOS)
    );
    if (match && initialCore.length < coreSize) {
      selectedSet.add(match.player.id);
      initialCore.push(match);
      return true;
    }
    return false;
  };

  const combined = [...capabilities].sort((a, b) => b.bestImpact - a.bestImpact);

  // Seed essential cricket spine first: 1 WK, 1 Spin, Pace(s), Batters/Bowlers, then best remaining
  pickBestAvailable(combined, (c) => c.isKeeper);
  pickBestAvailable(combined, (c) => c.bowlingGroup === 'SPIN');
  const targetPace = coreSize <= 5 ? 1 : 2;
  for (let i = 0; i < targetPace; i++) {
    pickBestAvailable(combined, (c) => c.bowlingGroup === 'PACE');
  }

  const targetBowlers = coreSize <= 5 ? 2 : 5;
  while (initialCore.filter((c) => c.isBowlingOption).length < targetBowlers) {
    if (!pickBestAvailable(combined, (c) => c.isBowlingOption)) break;
  }

  // Fill remaining slots with best eligible players respecting coreMaxOS
  for (const c of combined) {
    if (initialCore.length >= coreSize) break;
    if (selectedSet.has(c.player.id)) continue;
    const currentOS = initialCore.filter((p) => p.player.isOverseas).length;
    if (c.player.isOverseas && currentOS >= coreMaxOS) continue;
    selectedSet.add(c.player.id);
    initialCore.push(c);
  }

  // Iterative 1-for-1 local swap refinement to guarantee globally cohesive Core XI
  let bestCore = initialCore;
  let bestMetrics = evaluateCoreFitness(bestCore, coreSize);

  let improved = true;
  let passes = 0;
  while (improved && passes < 15) {
    improved = false;
    passes += 1;
    const coreIds = new Set(bestCore.map((c) => c.player.id));
    const currentOSCount = bestCore.filter((c) => c.player.isOverseas).length;
    const benchPool = [...domestic, ...overseas].filter((c) => !coreIds.has(c.player.id));

    for (let i = 0; i < bestCore.length; i++) {
      const outPlayer = bestCore[i];
      for (const inPlayer of benchPool) {
        const nextOSCount =
          currentOSCount - (outPlayer.player.isOverseas ? 1 : 0) + (inPlayer.player.isOverseas ? 1 : 0);
        if (nextOSCount > coreMaxOS) continue;

        const candidate = [...bestCore];
        candidate[i] = inPlayer;
        const candMetrics = evaluateCoreFitness(candidate, coreSize);
        if (candMetrics.rawFitness > bestMetrics.rawFitness + 0.01) {
          bestCore = candidate;
          bestMetrics = candMetrics;
          improved = true;
          break;
        }
      }
      if (improved) break;
    }
  }

  const finalCoreIds = new Set(bestCore.map((c) => c.player.id));
  const support = capabilities
    .filter((c) => !finalCoreIds.has(c.player.id))
    .sort((a, b) => b.bestImpact - a.bestImpact);

  // Order Core cleanly: Keepers/Batters -> All-rounders -> Bowlers for display consistency
  bestCore.sort((a, b) => {
    const order = (c: NormalizedCapability) =>
      c.player.role === 'BATTER' ? 0 : c.isKeeper ? 1 : c.player.role === 'ALL_ROUNDER' ? 2 : 3;
    const diff = order(a) - order(b);
    return diff !== 0 ? diff : b.bestImpact - a.bestImpact;
  });

  return { core: bestCore, support, metrics: bestMetrics };
}

function getGrade(score: number, qualified: boolean): RatingGrade {
  if (!qualified) return 'INC';
  if (score >= 88) return 'S';
  if (score >= 80) return 'A+';
  if (score >= 72) return 'A';
  if (score >= 62) return 'B';
  if (score >= 50) return 'C';
  return 'D';
}

export function evaluateSingleTeamRoster(params: {
  teamCode: string;
  ownerUserId: string;
  ownerUsername: string;
  roster: TeamRoster | undefined;
  config: AuctionConfig;
}): Omit<TeamRatingResult, 'rank'> {
  const { teamCode, ownerUserId, ownerUsername, roster, config } = params;
  const players = roster?.players || [];
  const signedCount = players.length;
  const minSquadSize = Math.max(1, config.minSquadSize || 18);
  const coreSize = Math.min(11, minSquadSize);
  const coreMaxOS = coreSize <= 5 ? Math.min(2, config.maxOverseas) : Math.min(4, config.maxOverseas);
  const requiredBench = Math.max(0, minSquadSize - coreSize);
  const qualified = signedCount >= minSquadSize;
  const emptySlots = Math.max(0, minSquadSize - signedCount);

  const capabilities = players.map(evaluatePlayerCapability);
  const overseasCount = players.filter((p) => p.player.isOverseas).length;
  const totalSpentLakhs = players.reduce((s, p) => s + p.priceLakhs, 0);
  const purseRemainingLakhs = roster?.purseRemainingLakhs ?? config.startingPurseCr * 100;

  if (signedCount === 0) {
    return {
      teamCode,
      ownerUserId,
      ownerUsername,
      qualified: false,
      signedCount: 0,
      minSquadSize,
      emptySlots,
      overseasCount: 0,
      purseRemainingLakhs,
      totalSpentLakhs: 0,
      overallScore: 0,
      grade: 'INC',
      coreSize,
      supportCount: 0,
      corePlayerIds: [],
      supportPlayerIds: [],
      coreScore: 0,
      supportScore: requiredBench > 0 ? 0 : null,
      formationScore: 0,
      efficiencyScore: 0,
      imbalancePenalty: 0,
      weakestCoreRating: 0,
      headlineSummary: `Incomplete 0/${minSquadSize} squad — failed to sign any players before auction close.`,
      pros: [],
      cons: [`${minSquadSize} empty squad slots below minimum requirement`],
    };
  }

  const { core, support, metrics } = selectBestCore(capabilities, coreSize, coreMaxOS);
  const isBlitz = coreSize <= 5;
  const neededBowlers = isBlitz ? 2 : 5;
  const neededPace = isBlitz ? 1 : 2;
  const neededBatters = isBlitz ? 3 : 6;

  // 1. Core Strength Score (0..100)
  const fieldingAvg =
    coreSize > 0
      ? core.reduce((s, c) => s + clamp(c.player.auction.fieldingRating, 40, 95), 0) / coreSize
      : 0;
  const leadershipBonus = metrics.hasCaptain ? 2.5 : 0;
  const coreRaw =
    metrics.top6BatAvg * 0.40 +
    metrics.topBowlAvg * 0.40 +
    metrics.avgCoreImpact * 0.14 +
    fieldingAvg * 0.06 +
    leadershipBonus;
  const coreScore = clamp(round1(coreRaw), 0, 100);

  // 2. Tactical Formation Score (0..100)
  let formation = 100;
  if (metrics.coreEmptySlots > 0) formation -= metrics.coreEmptySlots * 18;
  if (metrics.keeperCount === 0) formation -= 24;
  if (metrics.bowlerCount < neededBowlers) formation -= (neededBowlers - metrics.bowlerCount) * 16;
  else if (!isBlitz && metrics.bowlerCount >= 6) formation += 4;
  if (metrics.spinCount === 0) formation -= 15;
  if (metrics.paceCount < neededPace) formation -= (neededPace - metrics.paceCount) * 12;
  if (metrics.batterCount < neededBatters) formation -= (neededBatters - metrics.batterCount) * 10;

  // Finisher / top-order batting quality depth check for full XIs
  const strongCoreBatters = core.filter((c) => c.batImpact >= 58).length;
  if (!isBlitz && strongCoreBatters < 4) {
    formation -= (4 - strongCoreBatters) * 5;
  }
  const formationScore = clamp(round1(formation), 0, 100);

  // 3. Support Depth Score (0..100 when bench exists)
  let supportScore: number | null = null;
  if (requiredBench > 0) {
    const fillRatio = clamp(support.length / requiredBench, 0, 1);
    const hasBackupWK = support.some((c) => c.isKeeper);
    const hasBackupBat = support.some((c) => c.player.role === 'BATTER' || c.batImpact >= 58);
    const hasBackupAR = support.some((c) => c.player.role === 'ALL_ROUNDER');
    const hasBackupPace = support.some((c) => c.bowlingGroup === 'PACE');
    const hasBackupSpin = support.some((c) => c.bowlingGroup === 'SPIN');
    const coveredUnits = [hasBackupWK, hasBackupBat, hasBackupAR, hasBackupPace, hasBackupSpin].filter(Boolean).length;
    const unitScore = (coveredUnits / 5) * 100;

    const topBench = support.slice(0, requiredBench);
    const avgBenchImpact =
      topBench.length > 0 ? topBench.reduce((s, c) => s + c.bestImpact, 0) / topBench.length : 0;

    supportScore = clamp(round1(fillRatio * 42 + unitScore * 35 * 0.01 + avgBenchImpact * 0.23), 0, 100);
  }

  // 4. Purse & Value Efficiency (0..100, gated by Core quality & formation so cheap fillers cannot farm efficiency)
  const spentRatio = clamp(totalSpentLakhs / Math.max(1, config.startingPurseCr * 100), 0, 1);
  const avgSpentCrPerCore = Math.max(0.5, totalSpentLakhs / 100 / Math.max(1, core.length));
  const valueYield = clamp((coreScore / Math.max(4.5, avgSpentCrPerCore)) * 4.8, 20, 92);
  const reserveDiscipline = spentRatio >= 0.78 ? 8 : spentRatio >= 0.55 ? 2 : -12;
  const qualityGate = clamp(coreScore / 74, 0.2, 1) * clamp(formationScore / 85, 0.4, 1);
  const efficiencyScore = clamp(round1((valueYield + reserveDiscipline) * qualityGate), 0, 100);

  // 5. Weak-Link & "Extra Good Support Over Weak Main Core" Penalties
  const sortedCoreAsc = [...core].sort((a, b) => a.bestImpact - b.bestImpact);
  const weakestCoreRating = sortedCoreAsc[0]?.bestImpact ?? 0;
  const secondWeakestRating = sortedCoreAsc[1]?.bestImpact ?? weakestCoreRating;

  let imbalancePenalty = 0;
  // Weakest-link floor drag (captures top-heavy squads carried by 2-4 stars + weak tail)
  const weakThreshold = 52;
  const weakStarters = sortedCoreAsc.filter((c) => c.bestImpact < weakThreshold);
  if (core.length >= 4 && weakStarters.length > 0) {
    const avgShortfall =
      weakStarters.reduce((s, c) => s + (weakThreshold - c.bestImpact), 0) / weakStarters.length;
    imbalancePenalty += Math.min(11, weakStarters.length * 1.4 + avgShortfall * 0.25);
  }

  // Overseas 4-OS bench logjam: strong Overseas talent trapped on Support Bench while weaker locals play
  const overseasTrappedBetter = support.filter(
    (s) => s.player.isOverseas && s.bestImpact > weakestCoreRating + 6
  );
  if (overseasTrappedBetter.length > 0) {
    imbalancePenalty += Math.min(8, overseasTrappedBetter.length * 3);
  }

  // Support-heavy redundancy check: bloated redundant specialists / expensive bench while Core leaks
  const totalWKs = capabilities.filter((c) => c.isKeeper).length;
  const totalPureBats = capabilities.filter((c) => c.player.role === 'BATTER').length;
  const avgSupportImpact =
    support.length > 0 ? support.reduce((s, c) => s + c.bestImpact, 0) / support.length : 0;
  const hasBenchOverCoreWaste =
    support.length >= 2 &&
    ((avgSupportImpact > metrics.avgCoreImpact - 3 && metrics.avgCoreImpact < 68) ||
      ((totalWKs >= 3 || (!isBlitz && totalPureBats >= 8)) && formationScore < 82));
  if (hasBenchOverCoreWaste) {
    imbalancePenalty += 4.5;
  }

  imbalancePenalty = round1(Math.min(18, imbalancePenalty));

  // Empty-slot structural penalties for incomplete squads
  const emptyBenchSlots = Math.max(0, emptySlots - metrics.coreEmptySlots);
  const emptyPenalty = metrics.coreEmptySlots * 8 + emptyBenchSlots * 2.5;

  // Weighted composite (Blitz 5-player mode has 0 bench -> Core 60%, Formation 30%, Efficiency 10%)
  const composite =
    supportScore === null
      ? coreScore * 0.6 + formationScore * 0.3 + efficiencyScore * 0.1
      : coreScore * 0.5 + formationScore * 0.25 + supportScore * 0.15 + efficiencyScore * 0.1;

  const overallScore = clamp(round1(composite - imbalancePenalty - emptyPenalty), 0, 100);
  const grade = getGrade(overallScore, qualified);

  // 6. Dynamic Scouting Explanation: Pros, Cons, & 1-Line Verdict
  const pros: string[] = [];
  const cons: string[] = [];

  // Pros
  if (qualified) {
    pros.push(`Completed minimum squad target (${signedCount}/${minSquadSize})`);
  }
  if (metrics.keeperCount >= 1 && metrics.bowlerCount >= neededBowlers && metrics.spinCount >= 1 && metrics.paceCount >= neededPace) {
    pros.push(
      `Complete ${isBlitz ? 'Core V' : 'Starting XI'} balance (WK, ${metrics.paceCount} Pace, ${metrics.spinCount} Spin)`
    );
  } else {
    if (metrics.top6BatAvg >= 66) {
      pros.push(`Explosive top-order batting unit (${Math.round(metrics.top6BatAvg)} core bat score)`);
    }
    if (metrics.bowlerCount >= (isBlitz ? 3 : 6)) {
      pros.push(`${metrics.bowlerCount} bowling options give extra tactical depth`);
    } else if (metrics.topBowlAvg >= 64 && metrics.bowlerCount >= neededBowlers) {
      pros.push(`Potent bowling attack (${Math.round(metrics.topBowlAvg)} attack score)`);
    }
  }
  if (supportScore !== null && supportScore >= 72) {
    pros.push(`Reliable support bench covering key backup slots`);
  }
  if (metrics.hasCaptain) {
    pros.push(`Proven captaincy leadership inside Starting ${isBlitz ? 'V' : 'XI'}`);
  }
  if (efficiencyScore >= 72 && qualified) {
    pros.push(`Smart purse management (₹${(purseRemainingLakhs / 100).toFixed(2)} Cr left)`);
  }
  if (pros.length === 0) {
    pros.push(`Best unit built around ${core[0]?.player.name || 'marquee core'} (${Math.round(core[0]?.bestImpact || 0)} role index)`);
  }

  // Cons / Weak Spots
  if (!qualified) {
    cons.push(`${emptySlots} empty spot${emptySlots > 1 ? 's' : ''} below ${minSquadSize}-player minimum (disqualified from #1)`);
  }
  if (metrics.coreEmptySlots > 0 && signedCount >= coreSize) {
    cons.push(`Insufficient domestic depth: ${overseasCount} Overseas leaves ${metrics.coreEmptySlots} Starting XI slot(s) unfilled`);
  }
  if (metrics.keeperCount === 0) {
    cons.push(`No specialist Wicketkeeper in Starting ${isBlitz ? 'V' : 'XI'}`);
  }
  if (metrics.bowlerCount < neededBowlers) {
    cons.push(`Short of bowling depth: only ${metrics.bowlerCount}/${neededBowlers} credible bowlers in Starting ${isBlitz ? 'V' : 'XI'}`);
  }
  if (metrics.spinCount === 0) {
    cons.push(`No specialist Spin bowling option in Starting ${isBlitz ? 'V' : 'XI'}`);
  }
  if (metrics.paceCount < neededPace) {
    cons.push(`Thin Pace attack: only ${metrics.paceCount}/${neededPace} fast bowlers in Starting ${isBlitz ? 'V' : 'XI'}`);
  }
  if (metrics.batterCount < neededBatters) {
    cons.push(`Fragile batting tail: only ${metrics.batterCount}/${neededBatters} frontline batters/ARs in Starting ${isBlitz ? 'V' : 'XI'}`);
  }
  if (overseasTrappedBetter.length > 0) {
    cons.push(
      `Bench stronger than Core: ${overseasTrappedBetter.length} stronger Overseas player${overseasTrappedBetter.length > 1 ? 's' : ''} stranded outside ${coreMaxOS}-OS limit`
    );
  } else if (hasBenchOverCoreWaste) {
    cons.push(`Misallocated support depth: extra bench spend/duplication while Starting ${isBlitz ? 'V' : 'XI'} has weak links`);
  }
  if (core.length >= 4 && weakestCoreRating < 52 && sortedCoreAsc[0]) {
    cons.push(`Weak starter floor: ${sortedCoreAsc[0].player.name} (& ${weakStarters.length} sub-52 slot${weakStarters.length > 1 ? 's' : ''}) lowers Starting ${isBlitz ? 'V' : 'XI'} floor`);
  }
  if (cons.length === 0) {
    cons.push(`No major tactical holes across Starting ${isBlitz ? 'V' : 'XI'} or squad depth`);
  }

  // Concise one-line verdict summarizing why this exact score was awarded
  let headlineSummary: string;
  if (!qualified) {
    headlineSummary = `Incomplete ${signedCount}/${minSquadSize} squad (${emptySlots} empty spot${emptySlots > 1 ? 's' : ''}) cannot contend for #1 despite ${Math.round(coreScore)} core talent.`;
  } else if (overseasTrappedBetter.length > 0 || hasBenchOverCoreWaste) {
    headlineSummary = `Complete ${signedCount}/${minSquadSize} squad held back by support-over-core imbalance (${cons[0]}).`;
  } else if (formationScore < 72) {
    headlineSummary = `${signedCount}/${minSquadSize} roster shows tactical weak spots — ${cons[0]}.`;
  } else if (overallScore >= 82) {
    headlineSummary = `Title-caliber ${signedCount}/${minSquadSize} squad combining a ${Math.round(coreScore)}-${isBlitz ? 'Core V' : 'XI'} with ${supportScore !== null ? 'reliable depth' : 'sharp balance'}.`;
  } else {
    headlineSummary = `Solid ${signedCount}/${minSquadSize} squad led by ${pros[0].toLowerCase()}, though ${cons[0].toLowerCase()}.`;
  }

  return {
    teamCode,
    ownerUserId,
    ownerUsername,
    qualified,
    signedCount,
    minSquadSize,
    emptySlots,
    overseasCount,
    purseRemainingLakhs,
    totalSpentLakhs,
    overallScore,
    grade,
    coreSize,
    supportCount: support.length,
    corePlayerIds: core.map((c) => c.player.id),
    supportPlayerIds: support.map((c) => c.player.id),
    coreScore,
    supportScore,
    formationScore,
    efficiencyScore,
    imbalancePenalty,
    weakestCoreRating: round1(weakestCoreRating),
    headlineSummary,
    pros: pros.slice(0, 4),
    cons: cons.slice(0, 4),
  };
}

/**
 * Evaluates and ranks strictly human-owned franchises in user-created rooms.
 * Unclaimed teams are ignored (no AI team scoring).
 */
export function evaluateRoomTeamRatings(roomState: RoomState): TeamRatingResult[] {
  const claimedEntries = Object.entries(roomState.teamAssignments || {});
  if (claimedEntries.length === 0) return [];

  const evaluated = claimedEntries.map(([teamCode, ownerUserId]) => {
    const owner = roomState.participants?.[ownerUserId];
    return evaluateSingleTeamRoster({
      teamCode,
      ownerUserId,
      ownerUsername: owner?.username || teamCode,
      roster: roomState.teamRosters?.[teamCode],
      config: roomState.config,
    });
  });

  // Deterministic ranking sort: Qualified first -> Overall Score -> Core Score -> Formation -> Purse Remaining
  evaluated.sort((a, b) => {
    if (a.qualified !== b.qualified) return a.qualified ? -1 : 1;
    if (b.overallScore !== a.overallScore) return b.overallScore - a.overallScore;
    if (b.coreScore !== a.coreScore) return b.coreScore - a.coreScore;
    if (b.formationScore !== a.formationScore) return b.formationScore - a.formationScore;
    if (b.purseRemainingLakhs !== a.purseRemainingLakhs) return b.purseRemainingLakhs - a.purseRemainingLakhs;
    return a.teamCode.localeCompare(b.teamCode);
  });

  return evaluated.map((item, idx) => ({
    ...item,
    rank: idx + 1,
  }));
}
