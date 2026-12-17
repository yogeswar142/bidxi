import { PlayerRole, PlayerTrait, SubRole } from '../types/player';
import { pickCommentaryTemplate, buildOverSummaryLine, renderCommentaryFromIds } from './commentary';
import { SeededRng } from './rng';
import {
  BallEvent,
  BatterInningsStats,
  BattingTactic,
  BowlerInningsStats,
  BowlingPlacement,
  CommentaryEventKind,
  CommentaryTemplateVars,
  DismissalType,
  InningsState,
  MatchPhase,
  MatchResultSummary,
  MatchSimState,
  OverSummary,
  PitchType,
  SimPlayer,
  SimTeamSetup,
  SimulateOverSegmentInput,
  SimulateOverSegmentOutput,
} from './types';

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export const BATTING_TACTICS: ReadonlyArray<BattingTactic> = ['Defend', 'Drive', 'Loft', 'Slog'];
export const BOWLING_PLACEMENTS: ReadonlyArray<BowlingPlacement> = ['Attacking', 'Balanced', 'Defending'];
export const PITCH_TYPES: ReadonlyArray<PitchType> = ['FLAT', 'BALANCED', 'SPIN_FRIENDLY', 'SEAMING'];

interface TacticCellProfile {
  dot: number;
  one: number;
  two: number;
  three: number;
  four: number;
  six: number;
  wicket: number;
  /** Shift inside dismissal types (more caught vs bowled/lbw) */
  caughtBias: number;
}

/**
 * 4 x 3 Tactic Interaction Matrix (relative multipliers against neutral 1.0 baselines).
 * Engineered so NO batting tactic and NO bowling placement dominates across phases/contexts:
 * - Defend: beats Attacking new-ball traps & preserves wickets after early strikes.
 * - Drive: pierces Attacking inner-ring gaps (fours + twos) with strong ground safety.
 * - Loft: shines vs Balanced spreads and Powerplay field restrictions.
 * - Slog: maximum six upside vs Defending fields at Death / desperate chases, highest wicket risk vs Attacking.
 */
export const TACTIC_MATRIX: Record<BattingTactic, Record<BowlingPlacement, TacticCellProfile>> = {
  Defend: {
    Attacking: { dot: 1.20, one: 1.08, two: 1.00, three: 0.72, four: 0.56, six: 0.16, wicket: 0.36, caughtBias: 0.88 },
    Balanced:  { dot: 1.24, one: 1.02, two: 0.78, three: 0.55, four: 0.42, six: 0.14, wicket: 0.40, caughtBias: 0.85 },
    Defending: { dot: 1.12, one: 1.18, two: 0.80, three: 0.55, four: 0.34, six: 0.12, wicket: 0.38, caughtBias: 0.82 },
  },
  Drive: {
    Attacking: { dot: 0.88, one: 0.98, two: 1.20, three: 1.25, four: 1.46, six: 0.58, wicket: 0.92, caughtBias: 1.00 },
    Balanced:  { dot: 0.96, one: 1.06, two: 1.05, three: 1.00, four: 1.04, six: 0.50, wicket: 0.80, caughtBias: 0.94 },
    Defending: { dot: 0.90, one: 1.22, two: 1.02, three: 0.90, four: 0.80, six: 0.42, wicket: 0.72, caughtBias: 0.90 },
  },
  Loft: {
    Attacking: { dot: 0.92, one: 0.86, two: 0.92, three: 0.95, four: 1.38, six: 1.36, wicket: 1.26, caughtBias: 1.16 },
    Balanced:  { dot: 0.90, one: 0.95, two: 1.00, three: 0.95, four: 1.34, six: 1.56, wicket: 0.96, caughtBias: 1.12 },
    Defending: { dot: 0.96, one: 1.12, two: 1.00, three: 0.85, four: 0.92, six: 1.16, wicket: 1.22, caughtBias: 1.34 },
  },
  Slog: {
    Attacking: { dot: 1.08, one: 0.74, two: 0.78, three: 0.75, four: 1.30, six: 1.88, wicket: 1.98, caughtBias: 1.28 },
    Balanced:  { dot: 1.02, one: 0.80, two: 0.82, three: 0.75, four: 1.24, six: 1.94, wicket: 1.72, caughtBias: 1.24 },
    Defending: { dot: 0.90, one: 0.98, two: 0.94, three: 0.75, four: 1.16, six: 2.02, wicket: 1.38, caughtBias: 1.26 },
  },
};

function createEmptyBatterStats(player: SimPlayer, battingOrder: number): BatterInningsStats {
  return {
    playerId: player.id,
    name: player.name,
    battingOrder,
    runs: 0,
    balls: 0,
    fours: 0,
    sixes: 0,
    isOut: false,
  };
}

function createEmptyBowlerStats(player: SimPlayer): BowlerInningsStats {
  return {
    playerId: player.id,
    name: player.name,
    bowlingKind: player.attrs.bowlingKind,
    legalBalls: 0,
    runsConceded: 0,
    wickets: 0,
    maidens: 0,
    dots: 0,
    wides: 0,
    noBalls: 0,
    foursConceded: 0,
    sixesConceded: 0,
  };
}

export function createInningsState(params: {
  inningsNumber: 1 | 2;
  isSuperOver: boolean;
  battingTeam: SimTeamSetup;
  bowlingTeam: SimTeamSetup;
  target: number | null;
}): InningsState {
  const { inningsNumber, isSuperOver, battingTeam, bowlingTeam, target } = params;
  const maxOvers = isSuperOver ? 1 : 20;
  const maxWickets = isSuperOver ? 2 : 10;
  const maxBowlerOvers = isSuperOver ? 1 : 4;

  // In a Super Over, pick the top 3 batters by batting skill
  const eligibleLineup = isSuperOver
    ? [...battingTeam.xi]
        .sort((a, b) => (b.attrs.batPower + b.attrs.batControl) - (a.attrs.batPower + a.attrs.batControl))
        .slice(0, 3)
    : battingTeam.xi;

  const batters: Record<string, BatterInningsStats> = {};
  eligibleLineup.forEach((p, idx) => {
    batters[p.id] = createEmptyBatterStats(p, idx + 1);
  });

  const bowlers: Record<string, BowlerInningsStats> = {};
  bowlingTeam.xi.forEach((p) => {
    bowlers[p.id] = createEmptyBowlerStats(p);
  });

  const strikerId = eligibleLineup[0]?.id ?? null;
  const nonStrikerId = eligibleLineup[1]?.id ?? null;
  const unusedBatterIds = eligibleLineup.slice(2).map((p) => p.id);

  return {
    inningsNumber,
    isSuperOver,
    battingTeamCode: battingTeam.teamCode,
    bowlingTeamCode: bowlingTeam.teamCode,
    target,
    maxOvers,
    maxWickets,
    maxBowlerOvers,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
    strikerId,
    nonStrikerId,
    activeBowlerId: null,
    lastOverBowlerId: null,
    currentOverLegalBalls: 0,
    currentOverRuns: 0,
    currentOverWickets: 0,
    currentOverExtras: 0,
    currentOverTactic: 'Drive',
    currentOverPlacement: 'Balanced',
    freeHitNextBall: false,
    consecutiveDots: 0,
    partnershipRuns: 0,
    partnershipBalls: 0,
    batters,
    bowlers,
    unusedBatterIds,
    completed: false,
  };
}

export interface CreateMatchOptions {
  matchId: string;
  seed: string | number;
  teamA: SimTeamSetup;
  teamB: SimTeamSetup;
  battingFirstCode?: string;
  pitch?: PitchType;
  dewSecondInnings?: boolean;
  isPlayoff?: boolean;
}

export function createMatchSimulation(opts: CreateMatchOptions): MatchSimState {
  const rng = new SeededRng(opts.seed);
  const battingFirstCode = opts.battingFirstCode ?? opts.teamA.teamCode;
  const batFirstTeam = battingFirstCode === opts.teamA.teamCode ? opts.teamA : opts.teamB;
  const bowlFirstTeam = batFirstTeam === opts.teamA ? opts.teamB : opts.teamA;

  const pitch = opts.pitch ?? rng.pick(PITCH_TYPES);
  const dewSecondInnings = opts.dewSecondInnings ?? rng.next() < 0.35;

  // Box-Muller sample for venue batting tempo (shared equally by both innings for realistic 28-34 run std dev)
  const u1 = Math.max(1e-7, rng.next());
  const u2 = rng.next();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  const pitchBias = pitch === 'FLAT' ? 0.14 : pitch === 'SPIN_FRIENDLY' ? -0.07 : pitch === 'SEAMING' ? -0.08 : 0.0;
  const matchTempo = Number(clamp(z * 0.14 + pitchBias, -0.34, 0.36).toFixed(4));

  return {
    matchId: opts.matchId,
    isPlayoff: Boolean(opts.isPlayoff),
    pitch,
    dewSecondInnings,
    matchTempo,
    rngState: rng.getState(),
    ballSeq: 0,
    phase: 'FIRST_INNINGS',
    teamA: opts.teamA,
    teamB: opts.teamB,
    battingFirstCode: batFirstTeam.teamCode,
    bowlingFirstCode: bowlFirstTeam.teamCode,
    innings1: createInningsState({
      inningsNumber: 1,
      isSuperOver: false,
      battingTeam: batFirstTeam,
      bowlingTeam: bowlFirstTeam,
      target: null,
    }),
    innings2: null,
    superOverCount: 0,
    superOver1: null,
    superOver2: null,
    recentTemplateIds: [],
    overSummaries: [],
    result: null,
  };
}

export function getActiveInnings(state: MatchSimState): InningsState | null {
  switch (state.phase) {
    case 'FIRST_INNINGS':
      return state.innings1;
    case 'SECOND_INNINGS':
      return state.innings2;
    case 'SUPER_OVER_FIRST':
      return state.superOver1;
    case 'SUPER_OVER_SECOND':
      return state.superOver2;
    default:
      return null;
  }
}

export function getTeamSetup(state: MatchSimState, teamCode: string): SimTeamSetup {
  return state.teamA.teamCode === teamCode ? state.teamA : state.teamB;
}

export function getMatchPhaseForOver(overOneBased: number): MatchPhase {
  if (overOneBased <= 6) return 'POWERPLAY';
  if (overOneBased <= 15) return 'MIDDLE';
  return 'DEATH';
}

function getBowlerRolePriority(player: SimPlayer): number {
  if (player.role === 'BOWLER') return 4;
  if (player.role === 'ALL_ROUNDER') return 3;
  if (player.role === 'BATTER' && player.attrs.canBowl) return 2;
  if (player.role === 'BATTER') return 1;
  return 0;
}

export function getEligibleBowlersForInnings(
  bowlingXI: ReadonlyArray<SimPlayer>,
  innings: Pick<InningsState, 'isSuperOver' | 'lastOverBowlerId' | 'maxBowlerOvers' | 'bowlers'>
): SimPlayer[] {
  const maxBalls = innings.maxBowlerOvers * 6;
  const notConsecutive = (p: SimPlayer) => innings.isSuperOver || p.id !== innings.lastOverBowlerId;
  const hasQuotaLeft = (p: SimPlayer) => {
    const stats = innings.bowlers[p.id];
    return !stats || stats.legalBalls < maxBalls;
  };

  // Tier 1: All specialist bowlers & all-rounders (plus genuine part-time batters with canBowl)
  const credible = bowlingXI.filter((p) => p.attrs.canBowl && notConsecutive(p) && hasQuotaLeft(p));
  if (credible.length > 0) return credible;

  // Tier 2: Emergency non-wicketkeeper batters when bowlers/all-rounders are exhausted or absent
  const nonWkBatters = bowlingXI.filter(
    (p) => !p.attrs.isKeeper && p.role !== 'WICKET_KEEPER' && notConsecutive(p) && hasQuotaLeft(p)
  );
  if (nonWkBatters.length > 0) return nonWkBatters;

  // Tier 3: Last-resort fallback (e.g., if only keepers remain)
  return bowlingXI.filter((p) => notConsecutive(p) && hasQuotaLeft(p));
}

export function getEligibleBowlers(state: MatchSimState, innings: InningsState): SimPlayer[] {
  const bowlingTeam = getTeamSetup(state, innings.bowlingTeamCode);
  return getEligibleBowlersForInnings(bowlingTeam.xi, innings);
}

export function autoSelectBowler(state: MatchSimState, innings: InningsState): SimPlayer {
  const eligible = getEligibleBowlers(state, innings);
  const bowlingTeam = getTeamSetup(state, innings.bowlingTeamCode);
  const overNum = Math.floor(innings.legalBalls / 6) + 1;
  const phase = getMatchPhaseForOver(overNum);
  const remOvers = Math.max(1, innings.maxOvers - Math.floor(innings.legalBalls / 6));
  const nextRemOvers = Math.max(0, remOvers - 1);
  const maxBalls = innings.maxBowlerOvers * 6;

  // Specialist pool (BOWLER / ALL_ROUNDER) used to prevent unnecessary emergency batter overs
  const specialistBowlers = bowlingTeam.xi.filter(
    (p) => p.role === 'BOWLER' || p.role === 'ALL_ROUNDER' || p.attrs.canBowl
  );

  const deliverableSpecialistOversAfter = (pickedId: string): number => {
    if (nextRemOvers <= 0) return 0;
    let total = 0;
    for (const sp of specialistBowlers) {
      const usedOvers = Math.floor((innings.bowlers[sp.id]?.legalBalls ?? 0) / 6);
      const remQuota = Math.max(0, innings.maxBowlerOvers - usedOvers - (sp.id === pickedId ? 1 : 0));
      const maxNoConsec = sp.id === pickedId ? Math.floor(nextRemOvers / 2) : Math.ceil(nextRemOvers / 2);
      total += Math.min(remQuota, maxNoConsec);
    }
    return total;
  };

  const remQuota = (p: SimPlayer) => {
    const used = Math.floor((innings.bowlers[p.id]?.legalBalls ?? 0) / 6);
    return Math.max(0, innings.maxBowlerOvers - used);
  };

  // Current max specialist overs feasible without consecutive overs after *best* choice
  const bestDeliverableAfter = eligible.reduce(
    (best, c) => Math.max(best, deliverableSpecialistOversAfter(c.id)),
    0
  );
  const feasibleToCoverAllSpecialist =
    !innings.isSuperOver && bestDeliverableAfter >= nextRemOvers;

  return [...eligible].sort((a, b) => {
    // 1. Keep future overs covered by specialists without creating consecutive-over deadlocks
    const aCoversAll = deliverableSpecialistOversAfter(a.id) >= nextRemOvers;
    const bCoversAll = deliverableSpecialistOversAfter(b.id) >= nextRemOvers;
    if (feasibleToCoverAllSpecialist && aCoversAll !== bCoversAll) {
      return aCoversAll ? -1 : 1;
    }

    // 2. Strict role priority: BOWLER (4) -> ALL_ROUNDER (3) -> canBowl BATTER (2) -> BATTER (1) -> WK (0)
    //    Within Specialist tiers, AI prefers BOWLER & ALL_ROUNDER over any non-specialist BATTER
    const aTier = getBowlerRolePriority(a);
    const bTier = getBowlerRolePriority(b);
    if (aTier !== bTier) {
      // Allow ALL_ROUNDER to share middle overs with BOWLERs when both are specialists, while keeping BATTER strictly below both
      const aSpec = aTier >= 3;
      const bSpec = bTier >= 3;
      if (!aSpec || !bSpec) {
        return bTier - aTier;
      }
    }

    const aStats = innings.bowlers[a.id];
    const bStats = innings.bowlers[b.id];
    const aBalls = aStats?.legalBalls ?? 0;
    const bBalls = bStats?.legalBalls ?? 0;

    let aScore = a.attrs.bowlAccuracy * 0.52 + a.attrs.bowlStrike * 0.48;
    let bScore = b.attrs.bowlAccuracy * 0.52 + b.attrs.bowlStrike * 0.48;

    // Slight natural preference for frontline BOWLERs over ALL_ROUNDERs
    if (a.role === 'BOWLER') aScore += 5;
    if (b.role === 'BOWLER') bScore += 5;

    if (phase === 'POWERPLAY') {
      if (a.attrs.bowlingKind === 'PACE') aScore += 5;
      if (b.attrs.bowlingKind === 'PACE') bScore += 5;
    } else if (phase === 'MIDDLE') {
      if (a.attrs.bowlingKind === 'SPIN') aScore += state.pitch === 'SPIN_FRIENDLY' ? 8 : 4;
      if (b.attrs.bowlingKind === 'SPIN') bScore += state.pitch === 'SPIN_FRIENDLY' ? 8 : 4;
      // Preserve premier death specialists (e.g. Bumrah) from exhausting all 4 overs before Death
      if (a.attrs.deathSkill >= 84 && aBalls >= 12) aScore -= 9;
      if (b.attrs.deathSkill >= 84 && bBalls >= 12) bScore -= 9;
    } else {
      aScore = aScore * 0.35 + a.attrs.deathSkill * 0.68;
      bScore = bScore * 0.35 + b.attrs.deathSkill * 0.68;
    }

    // Prevent leaving an eligible specialist completely unbowled into Death trap
    if (phase === 'MIDDLE' && remQuota(a) >= Math.ceil(remOvers / 2)) aScore += 4;
    if (phase === 'MIDDLE' && remQuota(b) >= Math.ceil(remOvers / 2)) bScore += 4;
    if (phase !== 'DEATH' && aBalls >= maxBalls - 6) aScore -= 4;
    if (phase !== 'DEATH' && bBalls >= maxBalls - 6) bScore -= 4;

    return bScore - aScore;
  })[0];
}

export function autoSelectNextBatter(innings: InningsState, battingTeam: SimTeamSetup): string | null {
  if (innings.unusedBatterIds.length === 0) return null;
  // Choose highest-order unused batter in the submitted XI
  for (const player of battingTeam.xi) {
    if (innings.unusedBatterIds.includes(player.id)) {
      return player.id;
    }
  }
  return innings.unusedBatterIds[0] ?? null;
}

/**
 * Transitions between innings / Super Over cleanly when `completeInnings` fires.
 */
export function advanceMatchAfterInningsComplete(state: MatchSimState): void {
  if (state.phase === 'FIRST_INNINGS') {
    const first = state.innings1;
    const batSecond = getTeamSetup(state, first.bowlingTeamCode);
    const bowlSecond = getTeamSetup(state, first.battingTeamCode);
    state.innings2 = createInningsState({
      inningsNumber: 2,
      isSuperOver: false,
      battingTeam: batSecond,
      bowlingTeam: bowlSecond,
      target: first.runs + 1,
    });
    state.phase = 'INNINGS_BREAK';
    return;
  }

  if (state.phase === 'SECOND_INNINGS' && state.innings2) {
    const i1 = state.innings1;
    const i2 = state.innings2;
    if (i2.runs > i1.runs) {
      const wicketsRemaining = i2.maxWickets - i2.wickets;
      const ballsLeft = i2.maxOvers * 6 - i2.legalBalls;
      finalizeCompletedMatch(
        state,
        i2.battingTeamCode,
        i1.battingTeamCode,
        false,
        false,
        `${i2.battingTeamCode} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? '' : 's'} (${ballsLeft} ball${ballsLeft === 1 ? '' : 's'} left)`
      );
      return;
    }
    if (i1.runs > i2.runs) {
      const runMargin = i1.runs - i2.runs;
      finalizeCompletedMatch(
        state,
        i1.battingTeamCode,
        i2.battingTeamCode,
        false,
        false,
        `${i1.battingTeamCode} won by ${runMargin} run${runMargin === 1 ? '' : 's'}`
      );
      return;
    }

    // Tied after 20 overs -> Super Over (team batting second bats first in Super Over per IRL rules)
    startNextSuperOver(state);
    return;
  }

  if (state.phase === 'SUPER_OVER_FIRST' && state.superOver1) {
    const so1 = state.superOver1;
    const batSecond = getTeamSetup(state, so1.bowlingTeamCode);
    const bowlSecond = getTeamSetup(state, so1.battingTeamCode);
    state.superOver2 = createInningsState({
      inningsNumber: 2,
      isSuperOver: true,
      battingTeam: batSecond,
      bowlingTeam: bowlSecond,
      target: so1.runs + 1,
    });
    state.phase = 'SUPER_OVER_SECOND';
    return;
  }

  if (state.phase === 'SUPER_OVER_SECOND' && state.superOver1 && state.superOver2) {
    const so1 = state.superOver1;
    const so2 = state.superOver2;
    if (so2.runs > so1.runs) {
      const wLeft = so2.maxWickets - so2.wickets;
      finalizeCompletedMatch(
        state,
        so2.battingTeamCode,
        so1.battingTeamCode,
        false,
        true,
        `${so2.battingTeamCode} won Super Over by ${wLeft} wicket${wLeft === 1 ? '' : 's'}`
      );
      return;
    }
    if (so1.runs > so2.runs) {
      const margin = so1.runs - so2.runs;
      finalizeCompletedMatch(
        state,
        so1.battingTeamCode,
        so2.battingTeamCode,
        false,
        true,
        `${so1.battingTeamCode} won Super Over by ${margin} run${margin === 1 ? '' : 's'}`
      );
      return;
    }

    // Super Over tied too!
    if (state.isPlayoff && state.superOverCount < 5) {
      startNextSuperOver(state);
      return;
    }

    // League match with tied Super Over -> match tied (1 pt each)
    finalizeCompletedMatch(
      state,
      null,
      null,
      true,
      true,
      `Match tied after Super Over`
    );
  }
}

export function startSecondInnings(state: MatchSimState): void {
  if (state.phase === 'INNINGS_BREAK') {
    state.phase = 'SECOND_INNINGS';
  } else if (state.phase === 'SUPER_OVER_PREP') {
    state.phase = 'SUPER_OVER_FIRST';
  }
}

function startNextSuperOver(state: MatchSimState): void {
  state.superOverCount += 1;
  // Team batting second in previous completed innings (2nd innings, or prev Super Over 2nd) bats first
  const soBatFirstCode = state.superOver2
    ? state.superOver2.battingTeamCode
    : state.innings2
    ? state.innings2.battingTeamCode
    : state.bowlingFirstCode;
  const soBowlFirstCode = soBatFirstCode === state.teamA.teamCode ? state.teamB.teamCode : state.teamA.teamCode;
  state.superOver1 = createInningsState({
    inningsNumber: 1,
    isSuperOver: true,
    battingTeam: getTeamSetup(state, soBatFirstCode),
    bowlingTeam: getTeamSetup(state, soBowlFirstCode),
    target: null,
  });
  state.superOver2 = null;
  state.phase = 'SUPER_OVER_PREP';
}

function computePlayerOfMatch(state: MatchSimState, winnerCode: string | null): {
  id: string | null;
  name: string | null;
  points: number;
} {
  const scores = new Map<string, { name: string; teamCode: string; pts: number }>();

  const addInnings = (inn: InningsState | null) => {
    if (!inn) return;
    for (const bat of Object.values(inn.batters)) {
      if (bat.balls === 0 && bat.runs === 0) continue;
      const srBonus = bat.runs >= 20 && bat.balls > 0 ? clamp(((bat.runs * 100) / bat.balls - 125) * 0.35, -8, 22) : 0;
      const mile = (bat.runs >= 50 ? 14 : 0) + (bat.runs >= 100 ? 18 : 0);
      const pts = bat.runs * 1.15 + bat.fours * 1 + bat.sixes * 2 + srBonus + mile;
      const cur = scores.get(bat.playerId) ?? { name: bat.name, teamCode: inn.battingTeamCode, pts: 0 };
      cur.pts += pts;
      scores.set(bat.playerId, cur);
    }
    for (const bowl of Object.values(inn.bowlers)) {
      if (bowl.legalBalls === 0 && bowl.wickets === 0) continue;
      const overs = bowl.legalBalls / 6;
      const econ = overs > 0 ? bowl.runsConceded / overs : 8.5;
      const econBonus = bowl.legalBalls >= 12 ? clamp((8.2 - econ) * 4.5, -14, 24) : 0;
      const haulBonus = (bowl.wickets >= 3 ? 16 : 0) + (bowl.wickets >= 5 ? 20 : 0);
      const pts = bowl.wickets * 24 + bowl.maidens * 12 + bowl.dots * 0.5 + econBonus + haulBonus;
      const cur = scores.get(bowl.playerId) ?? { name: bowl.name, teamCode: inn.bowlingTeamCode, pts: 0 };
      cur.pts += pts;
      scores.set(bowl.playerId, cur);
    }
  };

  addInnings(state.innings1);
  addInnings(state.innings2);

  let best: { id: string; name: string; pts: number } | null = null;
  for (const [id, entry] of scores.entries()) {
    const winMult = winnerCode && entry.teamCode === winnerCode ? 1.12 : 1.0;
    const total = entry.pts * winMult;
    if (!best || total > best.pts) {
      best = { id, name: entry.name, pts: Number(total.toFixed(1)) };
    }
  }

  return best ? { id: best.id, name: best.name, points: best.pts } : { id: null, name: null, points: 0 };
}

function finalizeCompletedMatch(
  state: MatchSimState,
  winnerCode: string | null,
  loserCode: string | null,
  isTie: boolean,
  isSuperOverTieBreaker: boolean,
  marginText: string
): void {
  const pom = computePlayerOfMatch(state, winnerCode);
  state.phase = 'COMPLETED';
  state.result = {
    winnerTeamCode: winnerCode,
    loserTeamCode: loserCode,
    isTie,
    isSuperOverTieBreaker,
    marginText,
    playerOfMatchId: pom.id,
    playerOfMatchName: pom.name,
    playerOfMatchPoints: pom.points,
  };
}

function swapStrike(innings: InningsState): void {
  const tmp = innings.strikerId;
  innings.strikerId = innings.nonStrikerId;
  innings.nonStrikerId = tmp;
}

function checkChaseWon(innings: InningsState): boolean {
  return innings.target !== null && innings.runs >= innings.target;
}

function checkAllOut(innings: InningsState): boolean {
  return innings.wickets >= innings.maxWickets || !innings.strikerId || !innings.nonStrikerId;
}

function pickDismissalType(
  bowler: SimPlayer,
  keeper: SimPlayer | undefined,
  tactic: BattingTactic,
  caughtBias: number,
  batterSettlingBalls: number,
  rng: SeededRng
): DismissalType {
  const isSpin = bowler.attrs.bowlingKind === 'SPIN';
  let wCaught = 0.56 * caughtBias;
  let wBowled = isSpin ? 0.17 : 0.21;
  let wLbw = isSpin ? 0.15 : 0.14;
  let wRunOut = 0.06;
  let wStumped = isSpin ? (keeper?.attrs.isKeeper ? 0.065 : 0.04) : 0;

  if (tactic === 'Defend' || tactic === 'Drive') {
    wBowled *= 1.1;
    wLbw *= 1.15;
    wRunOut *= 1.15;
  } else if (tactic === 'Slog') {
    wCaught *= 1.18;
  }

  if (batterSettlingBalls < 5) {
    wBowled *= 1.12;
    wLbw *= 1.12;
  }

  const types: DismissalType[] = ['CAUGHT', 'BOWLED', 'LBW', 'RUN_OUT', 'STUMPED'];
  const idx = rng.weightedIndex([wCaught, wBowled, wLbw, wRunOut, wStumped]);
  return types[idx];
}

function dismissalToCommentaryKind(d: DismissalType): CommentaryEventKind {
  switch (d) {
    case 'BOWLED':
      return 'WICKET_BOWLED';
    case 'CAUGHT':
      return 'WICKET_CAUGHT';
    case 'LBW':
      return 'WICKET_LBW';
    case 'RUN_OUT':
      return 'WICKET_RUN_OUT';
    case 'STUMPED':
      return 'WICKET_STUMPED';
  }
}

function pickWeightedFielder(
  candidates: ReadonlyArray<SimPlayer>,
  rng: SeededRng
): SimPlayer | undefined {
  if (candidates.length === 0) return undefined;
  const weights = candidates.map((p) => Math.max(10, p.attrs.fielding));
  return candidates[rng.weightedIndex(weights)];
}

function pickCatchFielder(
  bowlingXI: ReadonlyArray<SimPlayer>,
  bowler: SimPlayer,
  keeper: SimPlayer | undefined,
  templateId: string,
  rng: SeededRng
): SimPlayer {
  if (templateId === 'CAUGHT_06') {
    return bowler;
  }
  if ((templateId === 'CAUGHT_02' || templateId === 'CAUGHT_14') && keeper) {
    return keeper;
  }
  const outfielders = bowlingXI.filter((p) => p.id !== bowler.id && !p.attrs.isKeeper);
  const nonBowlers = bowlingXI.filter((p) => p.id !== bowler.id);
  return pickWeightedFielder(outfielders, rng) ?? pickWeightedFielder(nonBowlers, rng) ?? bowler;
}

function formatDismissalText(
  d: DismissalType,
  bowlerShort: string,
  fielderShort?: string,
  keeperShort?: string
): string {
  switch (d) {
    case 'BOWLED':
      return `b ${bowlerShort}`;
    case 'CAUGHT':
      if (fielderShort && fielderShort === bowlerShort) {
        return `c & b ${bowlerShort}`;
      }
      return `c ${fielderShort ?? keeperShort ?? 'Sub'} b ${bowlerShort}`;
    case 'LBW':
      return `lbw b ${bowlerShort}`;
    case 'STUMPED':
      return `st ${keeperShort ?? 'wk'} b ${bowlerShort}`;
    case 'RUN_OUT':
      return fielderShort ? `run out (${fielderShort})` : 'run out';
  }
}

/**
 * Simulates ONE delivery synchronously and mutates `innings` + `state.rngState`.
 */
function simulateSingleDelivery(
  state: MatchSimState,
  innings: InningsState,
  batter: SimPlayer,
  nonStriker: SimPlayer,
  bowler: SimPlayer,
  tactic: BattingTactic,
  placement: BowlingPlacement,
  rng: SeededRng
): BallEvent {
  const battingTeam = getTeamSetup(state, innings.battingTeamCode);
  const bowlingTeam = getTeamSetup(state, innings.bowlingTeamCode);
  const keeper = bowlingTeam.xi.find((p) => p.attrs.isKeeper);

  const overNumber = Math.floor(innings.legalBalls / 6) + 1;
  const ballNumberInOver = innings.currentOverLegalBalls + 1;
  const phase: MatchPhase = innings.isSuperOver ? 'DEATH' : getMatchPhaseForOver(overNumber);
  const batterStats = innings.batters[batter.id];
  const bowlerStats = innings.bowlers[bowler.id];
  const batterBallsFaced = batterStats?.balls ?? 0;
  const bowlerCompletedOvers = Math.floor((bowlerStats?.legalBalls ?? 0) / 6);
  const fieldingFactor = clamp((bowlingTeam.xi.reduce((s, p) => s + p.attrs.fielding, 0) / bowlingTeam.xi.length - 70) / 100, -0.15, 0.15);

  const triggeredTraits: PlayerTrait[] = [];
  const markTrait = (t: PlayerTrait) => {
    if (!triggeredTraits.includes(t)) triggeredTraits.push(t);
  };
  const batTraits = batter.traits ?? [];
  const bowlTraits = bowler.traits ?? [];
  const canBatTrait = batter.role !== 'BOWLER' || batter.battingRating >= 58;
  const canBowlTrait = bowler.attrs.canBowl && bowler.bowlingRating >= 58;
  const isClutchMoment = Boolean(
    state.isPlayoff || innings.wickets >= 4 || innings.isSuperOver || overNumber >= 19
  );
  const batHasChaseMaster = canBatTrait && batTraits.includes('CHASE_MASTER') && innings.inningsNumber === 2;
  const batHasAnchor = canBatTrait && batTraits.includes('ANCHOR');
  const bowlHasAnchor = canBowlTrait && bowlTraits.includes('ANCHOR');
  const bowlHasDeath = canBowlTrait && bowlTraits.includes('DEATH_OVERS_EXPERT') && (phase === 'DEATH' || innings.isSuperOver);

  // 1. Symmetric Bat vs Bowl Skill Matchup
  const matchupBatAttr = bowler.attrs.bowlingKind === 'SPIN'
    ? batter.attrs.vsSpin + (canBatTrait && batTraits.includes('MIDDLE_OVERS_SPECIALIST') && phase === 'MIDDLE' ? 3 : 0)
    : batter.attrs.vsPace;
  const batControlBlend = batter.attrs.batControl * 0.45 + matchupBatAttr * 0.35 + batter.attrs.batPower * 0.20;
  const batPowerBlend = batter.attrs.batPower * 0.55 + matchupBatAttr * 0.30 + batter.attrs.batControl * 0.15;

  let bowlEffective =
    phase === 'DEATH'
      ? bowler.attrs.deathSkill * 0.48 + bowler.attrs.bowlStrike * 0.28 + bowler.attrs.bowlAccuracy * 0.24
      : bowler.attrs.bowlAccuracy * 0.50 + bowler.attrs.bowlStrike * 0.50;

  // Context adjustments to bowler effectiveness
  if (bowlerCompletedOvers === 2) bowlEffective -= 1.2; // 3rd over mild workload
  if (bowlerCompletedOvers >= 3) bowlEffective -= 2.6; // 4th over fatigue

  if (state.pitch === 'SPIN_FRIENDLY') {
    bowlEffective += bowler.attrs.bowlingKind === 'SPIN' ? 3.8 : -1.5;
  } else if (state.pitch === 'SEAMING') {
    bowlEffective += bowler.attrs.bowlingKind === 'PACE' ? 3.5 : -1.2;
  } else if (state.pitch === 'FLAT') {
    bowlEffective -= 3.2;
  }

  if (innings.inningsNumber === 2 && state.dewSecondInnings) {
    bowlEffective -= bowler.attrs.bowlingKind === 'SPIN' ? 2.6 : 1.4;
  }

  // Average skill delta across control & power
  const avgBatSkill = batControlBlend * 0.55 + batPowerBlend * 0.45;
  const skillDelta = clamp((avgBatSkill - bowlEffective) / 100, -0.35, 0.35);
  const powerDelta = clamp((batPowerBlend - bowlEffective) / 100, -0.35, 0.35);

  // 2. Stage 1: Extras Check (Wide / No-Ball)
  // Baseline ~2.7% wide, ~0.55% no-ball -> keeps total extras (~3.8% w/ byes & LB) cleanly in 3%-5% target!
  let wideProb = 0.0255 - (bowler.attrs.bowlAccuracy - 68) * 0.00024;
  let noBallProb = 0.0052 - (bowler.attrs.bowlAccuracy - 68) * 0.00009;
  if (!bowler.attrs.canBowl) {
    wideProb += 0.012;
    noBallProb += 0.004;
  }
  if (innings.inningsNumber === 2 && state.dewSecondInnings) {
    wideProb += 0.004;
  }
  if (phase === 'DEATH') {
    wideProb += 0.006;
    noBallProb += 0.002;
  }
  if (bowlHasAnchor) {
    wideProb *= 0.84;
    noBallProb *= 0.84;
  }
  if (bowlHasDeath) {
    wideProb *= 0.86;
    noBallProb *= 0.86;
  }
  wideProb = clamp(wideProb, 0.012, 0.055);
  noBallProb = clamp(noBallProb, 0.002, 0.02);

  const wasFreeHit = innings.freeHitNextBall;
  const extraRoll = rng.next();

  let isWide = false;
  let isNoBall = false;
  if (extraRoll < wideProb) {
    isWide = true;
  } else if (extraRoll < wideProb + noBallProb) {
    isNoBall = true;
  }

  const makeVars = (runs: number, overBallStr: string, dismissal?: DismissalType): CommentaryTemplateVars => {
    const ballsRem = Math.max(0, innings.maxOvers * 6 - innings.legalBalls);
    const runsReq = innings.target !== null ? Math.max(0, innings.target - innings.runs) : 0;
    return {
      batter: batter.shortName,
      bowler: bowler.shortName,
      nonStriker: nonStriker.shortName,
      tactic,
      placement,
      phase,
      pitch: state.pitch,
      runs,
      overBall: overBallStr,
      dismissal,
      chaseInfo: innings.target !== null ? `need ${runsReq} off ${ballsRem}` : undefined,
    };
  };

  if (isWide) {
    state.ballSeq += 1;
    innings.runs += 1;
    innings.currentOverRuns += 1;
    innings.extras.wides += 1;
    innings.currentOverExtras += 1;
    innings.partnershipRuns += 1;
    if (bowlerStats) {
      bowlerStats.runsConceded += 1;
      bowlerStats.wides += 1;
    }

    const vars = makeVars(1, `${overNumber - 1}.${innings.currentOverLegalBalls}`);
    const picked = pickCommentaryTemplate('WIDE', vars, state.recentTemplateIds, rng);
    return {
      seq: state.ballSeq,
      innings: innings.inningsNumber,
      isSuperOver: innings.isSuperOver,
      over: overNumber,
      ballInOver: ballNumberInOver,
      strikerId: batter.id,
      nonStrikerId: nonStriker.id,
      bowlerId: bowler.id,
      tactic,
      placement,
      phase,
      runsBat: 0,
      runsExtra: 1,
      runsTotal: 1,
      extraType: 'WIDE',
      isLegalDelivery: false,
      isFreeHit: wasFreeHit, // Free Hit persists on a Wide!
      isBoundary: false,
      isSix: false,
      isWicket: false,
      scoreAfter: innings.runs,
      wicketsAfter: innings.wickets,
      legalBallsAfter: innings.legalBalls,
      eventKind: 'WIDE',
      templateId: picked.templateId,
      extraTemplateIds: [],
      vars,
      commentary: picked.text,
    };
  }

  // 3. Stage 2: Contact Outcome Probabilities (applied to legal balls AND No-Balls)
  // Tuned for IPL ~175-179 avg score, 35-38% dot, 16-17.5% boundaries, 6.1-6.5 wickets/inn
  const profile = TACTIC_MATRIX[tactic][placement];
  const tempoBoundary = Math.exp(state.matchTempo * 0.95);
  const tempoDot = Math.exp(-state.matchTempo * 0.55);
  const tempoWkt = Math.exp(-state.matchTempo * 0.45);

  let wDot = 0.354 * profile.dot * tempoDot;
  let wOne = 0.386 * profile.one;
  let wTwo = 0.080 * profile.two;
  let wThree = 0.008 * profile.three;
  let wFour = 0.104 * profile.four * tempoBoundary;
  let wSix = 0.048 * profile.six * tempoBoundary;
  let wWicket = 0.049 * profile.wicket * tempoWkt;

  // Phase modifiers (keeps PP ~50-56 runs, Middle ~8.2-8.8 RPO, Death ~10.2-10.9 RPO)
  if (phase === 'POWERPLAY') {
    wFour *= 1.25;
    wSix *= 1.12;
    wDot *= 0.99;
    wOne *= 0.92;
    wWicket *= bowler.attrs.bowlingKind === 'PACE' ? 0.96 : 0.85;
  } else if (phase === 'MIDDLE') {
    wOne *= 1.14;
    wTwo *= 1.10;
    wFour *= 0.94;
    wSix *= 0.92;
    wWicket *= bowler.attrs.bowlingKind === 'SPIN' ? 1.03 : 0.95;
  } else {
    // DEATH
    wDot *= 0.69;
    wOne *= 0.92;
    wTwo *= 1.18;
    wFour *= 1.28;
    wSix *= 1.60;
    wWicket *= 1.32;
  }

  // Batter settling (first ~10 balls -> vulnerable to early strike; >=20 balls -> settled timing)
  if (batterBallsFaced < 10) {
    const settleFactor = (10 - batterBallsFaced) / 10; // 1.0 down to 0.1
    const settleShield = (batter.attrs.temperament - 65) * 0.004;
    const anchorScale = batHasAnchor ? 0.5 : 1.0;
    wWicket *= 1 + clamp((0.22 * settleFactor - settleShield) * anchorScale, 0.01, 0.25);
    wFour *= 1 - 0.08 * settleFactor * anchorScale;
    wSix *= 1 - 0.14 * settleFactor * anchorScale;
  } else if (batterBallsFaced >= 20) {
    wWicket *= 0.91;
    wFour *= 1.06;
    wSix *= 1.08;
  }

  // Chase Pressure in 2nd innings (RRR influence; Chase Master stays composed)
  if (innings.inningsNumber === 2 && innings.target !== null) {
    const ballsRem = Math.max(1, innings.maxOvers * 6 - innings.legalBalls);
    const runsReq = Math.max(0, innings.target - innings.runs);
    const rrr = (runsReq * 6) / ballsRem;
    if (rrr > 10.5 && !batHasChaseMaster) {
      const pressure = clamp((rrr - 10.5) * 0.04, 0, 0.18);
      const poiseReduction = clamp((batter.attrs.temperament - 65) * 0.0025, -0.04, 0.07);
      wWicket *= 1 + (tactic === 'Defend' ? pressure * 0.25 : pressure) - poiseReduction;
      wSix *= 1 + pressure * 0.25;
      wDot *= 1 - pressure * 0.18;
    } else if (rrr < 6.5 && !innings.isSuperOver) {
      wWicket *= 0.90;
      wOne *= 1.06;
    }
  }

  // Apply 7 Pure Tactical Traits (bounded relative multipliers)
  if (canBatTrait && batTraits.includes('POWERPLAY_EXPERT') && (phase === 'POWERPLAY' || innings.isSuperOver)) {
    wFour *= 1.08;
    wSix *= 1.06;
    wDot *= 0.94;
    wWicket *= 0.92;
    markTrait('POWERPLAY_EXPERT');
  }
  if (canBowlTrait && bowlTraits.includes('POWERPLAY_EXPERT') && (phase === 'POWERPLAY' || innings.isSuperOver)) {
    wWicket *= 1.11;
    wDot *= 1.06;
    wFour *= 0.94;
    markTrait('POWERPLAY_EXPERT');
  }
  if (canBatTrait && batTraits.includes('MIDDLE_OVERS_SPECIALIST') && phase === 'MIDDLE') {
    wOne *= 1.08;
    wTwo *= 1.10;
    wDot *= 0.92;
    wFour *= 1.05;
    markTrait('MIDDLE_OVERS_SPECIALIST');
  }
  if (canBowlTrait && bowlTraits.includes('MIDDLE_OVERS_SPECIALIST') && phase === 'MIDDLE') {
    wDot *= 1.08;
    wWicket *= 1.09;
    wFour *= 0.94;
    wSix *= 0.94;
    markTrait('MIDDLE_OVERS_SPECIALIST');
  }
  if (canBatTrait && batTraits.includes('DEATH_OVERS_EXPERT') && (phase === 'DEATH' || innings.isSuperOver)) {
    wSix *= 1.12;
    wFour *= 1.07;
    wDot *= 0.92;
    markTrait('DEATH_OVERS_EXPERT');
  }
  if (bowlHasDeath) {
    wFour *= 0.90;
    wSix *= 0.89;
    wDot *= 1.07;
    wWicket *= 1.10;
    markTrait('DEATH_OVERS_EXPERT');
  }
  if (batHasChaseMaster) {
    wWicket *= 0.91;
    wOne *= 1.06;
    wFour *= 1.06;
    wSix *= 1.05;
    markTrait('CHASE_MASTER');
  }
  if (batHasAnchor) {
    wWicket *= 0.93;
    markTrait('ANCHOR');
  }
  if (bowlHasAnchor) {
    wDot *= 1.06;
    wFour *= 0.94;
    wSix *= 0.94;
    markTrait('ANCHOR');
  }
  if (canBatTrait && batTraits.includes('CLUTCH_PERFORMER') && isClutchMoment) {
    wWicket *= 0.91;
    wFour *= 1.06;
    wSix *= 1.06;
    markTrait('CLUTCH_PERFORMER');
  }
  if (canBowlTrait && bowlTraits.includes('CLUTCH_PERFORMER') && isClutchMoment) {
    wWicket *= 1.10;
    wDot *= 1.06;
    wFour *= 0.94;
    markTrait('CLUTCH_PERFORMER');
  }
  if (canBowlTrait && bowlTraits.includes('PARTNERSHIP_BREAKER') && (innings.partnershipRuns >= 35 || batterBallsFaced >= 20)) {
    wWicket *= 1.14;
    markTrait('PARTNERSHIP_BREAKER');
  }

  // Symmetric Skill Modifiers!
  // Tuned so Top XI (90) vs Median XI (76) wins ~63-66% and Top vs Bottom <= 80%
  wDot *= Math.exp(-0.15 * skillDelta);
  wOne *= Math.exp(0.05 * skillDelta);
  wTwo *= Math.exp(0.09 * skillDelta);
  wFour *= Math.exp(0.23 * skillDelta + 0.11 * powerDelta);
  wSix *= Math.exp(0.27 * skillDelta + 0.16 * powerDelta);
  wWicket *= Math.exp(-0.30 * skillDelta) * (1 + fieldingFactor * 0.12);

  // Non-credible emergency bowlers (pure batters / keepers forced to bowl) get punished realistically
  if (!bowler.attrs.canBowl) {
    wDot *= 0.64;
    wOne *= 0.92;
    wFour *= 1.52;
    wSix *= 1.72;
    wWicket *= 0.38;
  }

  // Pick outcome
  const outcomes: Array<'DOT' | 'ONE' | 'TWO' | 'THREE' | 'FOUR' | 'SIX' | 'WICKET'> = [
    'DOT',
    'ONE',
    'TWO',
    'THREE',
    'FOUR',
    'SIX',
    'WICKET',
  ];
  const rawOutcome = outcomes[rng.weightedIndex([wDot, wOne, wTwo, wThree, wFour, wSix, wWicket])];

  // No-Ball branch: advances ballSeq, adds +1 NB, enables next-ball Free Hit, never consumes a legal ball!
  if (isNoBall) {
    state.ballSeq += 1;
    let batRuns = 0;
    let isBoundary = false;
    let isSix = false;
    if (rawOutcome === 'ONE') batRuns = 1;
    else if (rawOutcome === 'TWO') batRuns = 2;
    else if (rawOutcome === 'THREE') batRuns = 3;
    else if (rawOutcome === 'FOUR') {
      batRuns = 4;
      isBoundary = true;
    } else if (rawOutcome === 'SIX') {
      batRuns = 6;
      isBoundary = true;
      isSix = true;
    }

    // Rare run-out only on No-Ball? Keep NB wickets limited strictly to run-outs cleanly
    let nbRunOut = false;
    if (rawOutcome === 'WICKET' && rng.next() < 0.08) {
      nbRunOut = true;
    }

    const totalRuns = 1 + batRuns;
    innings.runs += totalRuns;
    innings.currentOverRuns += totalRuns;
    innings.extras.noBalls += 1;
    innings.currentOverExtras += 1;
    innings.partnershipRuns += totalRuns;
    innings.freeHitNextBall = true;

    if (batterStats) {
      batterStats.balls += 1;
      batterStats.runs += batRuns;
      if (batRuns === 4) batterStats.fours += 1;
      if (batRuns === 6) batterStats.sixes += 1;
    }
    if (bowlerStats) {
      bowlerStats.runsConceded += totalRuns;
      bowlerStats.noBalls += 1;
      if (batRuns === 4) bowlerStats.foursConceded += 1;
      if (batRuns === 6) bowlerStats.sixesConceded += 1;
    }

    if (nbRunOut) {
      const nbFielder = pickWeightedFielder(bowlingTeam.xi, rng) ?? bowler;
      innings.wickets += 1;
      innings.currentOverWickets += 1;
      innings.partnershipRuns = 0;
      innings.partnershipBalls = 0;
      if (batterStats) {
        batterStats.isOut = true;
        batterStats.dismissalType = 'RUN_OUT';
        batterStats.dismissalText = formatDismissalText('RUN_OUT', bowler.shortName, nbFielder.shortName, keeper?.shortName);
      }
    }

    if (!nbRunOut && batRuns % 2 === 1) {
      swapStrike(innings);
    }

    const vars = makeVars(totalRuns, `${overNumber - 1}.${innings.currentOverLegalBalls}`, nbRunOut ? 'RUN_OUT' : undefined);
    const picked = pickCommentaryTemplate('NO_BALL', vars, state.recentTemplateIds, rng);
    const nbCommentary = nbRunOut
      ? `${picked.text} Wait — run out! ${batter.shortName} is caught short of the crease!`
      : picked.text;

    const ev: BallEvent = {
      seq: state.ballSeq,
      innings: innings.inningsNumber,
      isSuperOver: innings.isSuperOver,
      over: overNumber,
      ballInOver: ballNumberInOver,
      strikerId: batter.id,
      nonStrikerId: nonStriker.id,
      bowlerId: bowler.id,
      tactic,
      placement,
      phase,
      runsBat: batRuns,
      runsExtra: 1,
      runsTotal: totalRuns,
      extraType: 'NO_BALL',
      isLegalDelivery: false,
      isFreeHit: true,
      isBoundary,
      isSix,
      isWicket: nbRunOut,
      dismissalType: nbRunOut ? 'RUN_OUT' : undefined,
      dismissedBatterId: nbRunOut ? batter.id : undefined,
      scoreAfter: innings.runs,
      wicketsAfter: innings.wickets,
      legalBallsAfter: innings.legalBalls,
      eventKind: nbRunOut ? 'WICKET_RUN_OUT' : 'NO_BALL',
      templateId: picked.templateId,
      extraTemplateIds: [],
      ...(triggeredTraits.length ? { triggeredTraits } : {}),
      vars,
      commentary: nbCommentary,
    };

    if (nbRunOut) {
      innings.strikerId = null; // Needs replacement unless innings ends
    }
    return ev;
  }

  // 4. Legal Delivery Consumption
  state.ballSeq += 1;
  innings.legalBalls += 1;
  innings.currentOverLegalBalls += 1;
  innings.partnershipBalls += 1;
  innings.freeHitNextBall = false;

  if (batterStats) batterStats.balls += 1;
  if (bowlerStats) bowlerStats.legalBalls += 1;

  // Handle Free Hit Reprieve when bowler would otherwise take non-run-out wicket
  if (rawOutcome === 'WICKET' && wasFreeHit) {
    const fhD = pickDismissalType(bowler, keeper, tactic, profile.caughtBias, batterBallsFaced, rng);
    if (fhD !== 'RUN_OUT') {
      innings.consecutiveDots += 1;
      if (bowlerStats) bowlerStats.dots += 1;
      const vars = makeVars(0, `${overNumber - 1}.${innings.currentOverLegalBalls}`);
      const picked = pickCommentaryTemplate('FREE_HIT_SAVE', vars, state.recentTemplateIds, rng);
      return {
        seq: state.ballSeq,
        innings: innings.inningsNumber,
        isSuperOver: innings.isSuperOver,
        over: overNumber,
        ballInOver: innings.currentOverLegalBalls,
        strikerId: batter.id,
        nonStrikerId: nonStriker.id,
        bowlerId: bowler.id,
        tactic,
        placement,
        phase,
        runsBat: 0,
        runsExtra: 0,
        runsTotal: 0,
        extraType: 'NONE',
        isLegalDelivery: true,
        isFreeHit: true,
        isBoundary: false,
        isSix: false,
        isWicket: false,
        scoreAfter: innings.runs,
        wicketsAfter: innings.wickets,
        legalBallsAfter: innings.legalBalls,
        eventKind: 'FREE_HIT_SAVE',
        templateId: picked.templateId,
        extraTemplateIds: [],
        ...(triggeredTraits.length ? { triggeredTraits } : {}),
        vars,
        commentary: picked.text,
      };
    }
  }

  // Handle Legal Wicket
  if (rawOutcome === 'WICKET') {
    const dismissal = wasFreeHit
      ? 'RUN_OUT'
      : pickDismissalType(bowler, keeper, tactic, profile.caughtBias, batterBallsFaced, rng);
    innings.wickets += 1;
    innings.currentOverWickets += 1;
    innings.consecutiveDots += 1;
    innings.partnershipRuns = 0;
    innings.partnershipBalls = 0;

    if (bowlerStats) {
      bowlerStats.dots += 1;
      if (dismissal !== 'RUN_OUT') {
        bowlerStats.wickets += 1;
      }
    }

    const extraIds: string[] = [];
    if (dismissal !== 'RUN_OUT' && bowlerStats && bowlerStats.wickets === 3) {
      extraIds.push('MS_3W');
    }

    const kind = dismissalToCommentaryKind(dismissal);
    const vars = makeVars(0, `${overNumber - 1}.${innings.currentOverLegalBalls}`, dismissal);
    const picked = pickCommentaryTemplate(kind, vars, state.recentTemplateIds, rng);
    const commentary = renderCommentaryFromIds(kind, picked.templateId, extraIds, vars);

    const fielder =
      dismissal === 'CAUGHT'
        ? pickCatchFielder(bowlingTeam.xi, bowler, keeper, picked.templateId, rng)
        : dismissal === 'RUN_OUT'
        ? pickWeightedFielder(bowlingTeam.xi, rng)
        : undefined;

    if (batterStats) {
      batterStats.isOut = true;
      batterStats.dismissalType = dismissal;
      batterStats.bowlerId = dismissal === 'RUN_OUT' ? undefined : bowler.id;
      batterStats.dismissalText = formatDismissalText(dismissal, bowler.shortName, fielder?.shortName, keeper?.shortName);
    }

    // Striker departed -> vacant until batter selection
    innings.strikerId = null;

    return {
      seq: state.ballSeq,
      innings: innings.inningsNumber,
      isSuperOver: innings.isSuperOver,
      over: overNumber,
      ballInOver: innings.currentOverLegalBalls,
      strikerId: batter.id,
      nonStrikerId: nonStriker.id,
      bowlerId: bowler.id,
      tactic,
      placement,
      phase,
      runsBat: 0,
      runsExtra: 0,
      runsTotal: 0,
      extraType: 'NONE',
      isLegalDelivery: true,
      isFreeHit: wasFreeHit,
      isBoundary: false,
      isSix: false,
      isWicket: true,
      dismissalType: dismissal,
      dismissedBatterId: batter.id,
      scoreAfter: innings.runs,
      wicketsAfter: innings.wickets,
      legalBallsAfter: innings.legalBalls,
      eventKind: kind,
      templateId: picked.templateId,
      extraTemplateIds: extraIds,
      ...(triggeredTraits.length ? { triggeredTraits } : {}),
      vars,
      commentary,
    };
  }

  // Handle Byes / Leg-Byes on missed deliveries (small fraction ~3.0% of DOTs -> ~1.1% total deliveries)
  let extraType: 'NONE' | 'BYE' | 'LEG_BYE' = 'NONE';
  let batRuns = 0;
  let extraRuns = 0;
  let eventKind: CommentaryEventKind = 'DOT';

  if (rawOutcome === 'DOT') {
    const byeRoll = rng.next();
    if (byeRoll < 0.011) {
      extraType = 'BYE';
      extraRuns = 1;
      eventKind = 'BYE';
    } else if (byeRoll < 0.032) {
      extraType = 'LEG_BYE';
      extraRuns = 1;
      eventKind = 'LEG_BYE';
    }
  } else if (rawOutcome === 'ONE') {
    batRuns = 1;
    eventKind = 'ONE';
  } else if (rawOutcome === 'TWO') {
    batRuns = 2;
    eventKind = 'TWO';
  } else if (rawOutcome === 'THREE') {
    batRuns = 3;
    eventKind = 'THREE';
  } else if (rawOutcome === 'FOUR') {
    batRuns = 4;
    eventKind = 'FOUR';
  } else if (rawOutcome === 'SIX') {
    batRuns = 6;
    eventKind = 'SIX';
  }

  const totalRuns = batRuns + extraRuns;
  const isBoundary = batRuns === 4 || batRuns === 6;
  const isSix = batRuns === 6;

  innings.runs += totalRuns;
  innings.currentOverRuns += totalRuns;
  innings.partnershipRuns += totalRuns;

  if (extraType === 'BYE') {
    innings.extras.byes += extraRuns;
    innings.currentOverExtras += extraRuns;
  } else if (extraType === 'LEG_BYE') {
    innings.extras.legByes += extraRuns;
    innings.currentOverExtras += extraRuns;
  }

  if (totalRuns === 0) {
    innings.consecutiveDots += 1;
    if (bowlerStats) bowlerStats.dots += 1;
  } else {
    innings.consecutiveDots = 0;
  }

  const prevBatRuns = batterStats?.runs ?? 0;
  if (batterStats) {
    batterStats.runs += batRuns;
    if (batRuns === 4) batterStats.fours += 1;
    if (batRuns === 6) batterStats.sixes += 1;
  }

  if (bowlerStats && extraType === 'NONE') {
    bowlerStats.runsConceded += batRuns;
    if (batRuns === 4) bowlerStats.foursConceded += 1;
    if (batRuns === 6) bowlerStats.sixesConceded += 1;
  }

  if (totalRuns % 2 === 1) {
    swapStrike(innings);
  }

  // Milestones & Streak Commentary Tags
  const extraIds: string[] = [];
  const newBatRuns = batterStats?.runs ?? 0;
  if (prevBatRuns < 50 && newBatRuns >= 50) extraIds.push('MS_50');
  if (prevBatRuns < 100 && newBatRuns >= 100) extraIds.push('MS_100');
  if (innings.partnershipRuns >= 50 && innings.partnershipRuns - totalRuns < 50) extraIds.push('MS_50PART');
  if (totalRuns === 0 && innings.consecutiveDots === 3) extraIds.push('MS_3DOTS');

  const vars = makeVars(totalRuns, `${overNumber - 1}.${innings.currentOverLegalBalls}`);
  const picked = pickCommentaryTemplate(eventKind, vars, state.recentTemplateIds, rng);
  const commentary = renderCommentaryFromIds(eventKind, picked.templateId, extraIds, vars);

  return {
    seq: state.ballSeq,
    innings: innings.inningsNumber,
    isSuperOver: innings.isSuperOver,
    over: overNumber,
    ballInOver: innings.currentOverLegalBalls,
    strikerId: batter.id,
    nonStrikerId: nonStriker.id,
    bowlerId: bowler.id,
    tactic,
    placement,
    phase,
    runsBat: batRuns,
    runsExtra: extraRuns,
    runsTotal: totalRuns,
    extraType,
    isLegalDelivery: true,
    isFreeHit: wasFreeHit,
    isBoundary,
    isSix,
    isWicket: false,
    scoreAfter: innings.runs,
    wicketsAfter: innings.wickets,
    legalBallsAfter: innings.legalBalls,
    eventKind,
    templateId: picked.templateId,
    extraTemplateIds: extraIds,
    ...(triggeredTraits.length ? { triggeredTraits } : {}),
    vars,
    commentary,
  };
}

function bringInNextBatter(innings: InningsState, battingTeam: SimTeamSetup, requestedBatterId?: string): boolean {
  if (innings.strikerId && innings.nonStrikerId) return true;
  if (innings.unusedBatterIds.length === 0) return false;

  let chosenId: string | null = null;
  if (requestedBatterId && innings.unusedBatterIds.includes(requestedBatterId)) {
    chosenId = requestedBatterId;
  } else {
    chosenId = autoSelectNextBatter(innings, battingTeam);
  }
  if (!chosenId) return false;

  innings.unusedBatterIds = innings.unusedBatterIds.filter((id) => id !== chosenId);
  if (!innings.strikerId) {
    innings.strikerId = chosenId;
  } else {
    innings.nonStrikerId = chosenId;
  }
  return true;
}

/**
 * Synchronous server-authoritative over / mid-over-segment simulator.
 *
 * Exact user-approved wicket flow:
 * - Resolves deliveries synchronously for the locked (tactic, bowlerId, placement).
 * - Pauses mid-over immediately if a wicket falls (`wickets < maxWickets` and ball < 6), returning all
 *   balls up to that wicket at once (`status: 'AWAITING_NEXT_BATTER'`, `needsNextBatter: true`).
 * - When called again with `nextBatterId` (on manual pick or 15s/5s timeout), brings in the chosen batter
 *   at the striker end and resumes simulating the remaining balls of the over cleanly.
 * - If a wicket falls on ball #6 of the over, the over ends (`status: 'OVER_COMPLETE'`, `wicketOnLastBall: true`);
 *   end-of-over strike swaps, so the newly incoming batter waits at the non-striker end unless picked!
 */
export function simulateOverSegment(
  state: MatchSimState,
  input: SimulateOverSegmentInput
): SimulateOverSegmentOutput {
  const innings = getActiveInnings(state);
  if (!innings || innings.completed) {
    throw new Error('No active innings to simulate');
  }

  const battingTeam = getTeamSetup(state, innings.battingTeamCode);
  const bowlingTeam = getTeamSetup(state, innings.bowlingTeamCode);
  const rng = new SeededRng(state.rngState);

  // If resuming with an empty crease slot (after mid-over wicket or wicket on last ball of prev over)
  if (!innings.strikerId || !innings.nonStrikerId) {
    const ok = bringInNextBatter(innings, battingTeam, input.nextBatterId);
    if (!ok) {
      innings.completed = true;
      advanceMatchAfterInningsComplete(state);
      state.rngState = rng.getState();
      return {
        status: state.phase === 'COMPLETED' ? 'MATCH_COMPLETE' : 'INNINGS_COMPLETE',
        balls: [],
        overSummary: null,
        needsNextBatter: false,
        wicketOnLastBall: false,
        inningsCompleted: true,
        matchCompleted: state.phase === 'COMPLETED',
      };
    }
  }

  const bowler = bowlingTeam.xi.find((p) => p.id === input.bowlerId);
  if (!bowler) {
    throw new Error(`Bowler ${input.bowlerId} is not in ${bowlingTeam.teamCode} XI`);
  }
  const bowlerStats = innings.bowlers[bowler.id];
  if (innings.currentOverLegalBalls === 0 && !innings.isSuperOver && innings.lastOverBowlerId === bowler.id) {
    throw new Error(`Bowler ${bowler.name} cannot bowl consecutive overs`);
  }
  if (innings.currentOverLegalBalls === 0 && bowlerStats && bowlerStats.legalBalls >= innings.maxBowlerOvers * 6) {
    throw new Error(`Bowler ${bowler.name} has already bowled maximum ${innings.maxBowlerOvers} overs`);
  }

  if (innings.currentOverLegalBalls === 0 && !innings.activeBowlerId) {
    innings.activeBowlerId = bowler.id;
    innings.currentOverTactic = input.tactic;
    innings.currentOverPlacement = input.placement;
  }

  const activeTactic = innings.currentOverTactic;
  const activePlacement = innings.currentOverPlacement;
  const activeBowlerId = innings.activeBowlerId ?? bowler.id;
  const activeBowler = bowlingTeam.xi.find((p) => p.id === activeBowlerId) ?? bowler;

  const balls: BallEvent[] = [];
  let needsNextBatter = false;
  let wicketOnLastBall = false;
  let inningsCompleted = false;

  while (innings.currentOverLegalBalls < 6) {
    const striker = battingTeam.xi.find((p) => p.id === innings.strikerId);
    const nonStriker = battingTeam.xi.find((p) => p.id === innings.nonStrikerId);
    if (!striker || !nonStriker) {
      inningsCompleted = true;
      break;
    }

    const ev = simulateSingleDelivery(
      state,
      innings,
      striker,
      nonStriker,
      activeBowler,
      activeTactic,
      activePlacement,
      rng
    );
    balls.push(ev);

    // 1. Check Chase Victory immediately
    if (checkChaseWon(innings)) {
      inningsCompleted = true;
      break;
    }

    // 2. Check All Out immediately
    if (ev.isWicket && (innings.wickets >= innings.maxWickets || innings.unusedBatterIds.length === 0)) {
      inningsCompleted = true;
      break;
    }

    // 3. Check Mid-Over Wicket Pause (`legalBallsInOver < 6`)
    if (ev.isWicket && innings.currentOverLegalBalls < 6) {
      needsNextBatter = true;
      break;
    }

    // 4. Check Wicket on 6th legal ball of the over
    if (ev.isWicket && innings.currentOverLegalBalls === 6) {
      wicketOnLastBall = true;
      break;
    }
  }

  let overSummary: OverSummary | null = null;

  // Finalize Over Summary if all 6 legal balls completed OR innings finished mid-over
  if (inningsCompleted || innings.currentOverLegalBalls === 6) {
    const completedOverNumber = innings.legalBalls > 0 ? Math.floor((innings.legalBalls - 1) / 6) + 1 : 1;
    const isFullOver = innings.currentOverLegalBalls === 6;
    const isMaiden = isFullOver && innings.currentOverRuns - innings.currentOverExtras === 0 && innings.currentOverExtras === 0;

    if (isMaiden && innings.bowlers[activeBowler.id]) {
      innings.bowlers[activeBowler.id].maidens += 1;
    }

    const rr = innings.legalBalls > 0 ? ((innings.runs * 6) / innings.legalBalls).toFixed(2) : '0.00';
    let targetRemainingText: string | undefined;
    if (innings.target !== null && !inningsCompleted) {
      const remRuns = Math.max(0, innings.target - innings.runs);
      const remBalls = Math.max(0, innings.maxOvers * 6 - innings.legalBalls);
      targetRemainingText = `Need ${remRuns} off ${remBalls} balls`;
    }

    const sumBuilt = buildOverSummaryLine({
      overNumber: completedOverNumber,
      bowlerName: activeBowler.shortName,
      tactic: activeTactic,
      placement: activePlacement,
      runsInOver: innings.currentOverRuns,
      wicketsInOver: innings.currentOverWickets,
      isMaiden,
      scoreAfter: innings.runs,
      wicketsAfter: innings.wickets,
      runRate: rr,
      targetRemainingText,
    });

    overSummary = {
      innings: innings.inningsNumber,
      isSuperOver: innings.isSuperOver,
      overNumber: completedOverNumber,
      bowlerId: activeBowler.id,
      bowlerName: activeBowler.shortName,
      tactic: activeTactic,
      placement: activePlacement,
      runsInOver: innings.currentOverRuns,
      wicketsInOver: innings.currentOverWickets,
      extrasInOver: innings.currentOverExtras,
      isMaiden,
      scoreAfter: innings.runs,
      wicketsAfter: innings.wickets,
      runRate: rr,
      targetRemainingText,
      summaryTemplateId: sumBuilt.summaryTemplateId,
      summaryLine: sumBuilt.summaryLine,
    };
    state.overSummaries.push(overSummary);

    // End of 20 overs (or 1 over in Super Over) closes innings!
    if (!inningsCompleted && innings.legalBalls >= innings.maxOvers * 6) {
      inningsCompleted = true;
    }

    // End-of-over housekeeping
    if (!inningsCompleted && isFullOver) {
      // Note: if wicket fell on last ball, `strikerId` is null (nonStriker sits at striker's end after swap).
      swapStrike(innings);
      innings.lastOverBowlerId = activeBowler.id;
      innings.activeBowlerId = null;
      innings.currentOverLegalBalls = 0;
      innings.currentOverRuns = 0;
      innings.currentOverWickets = 0;
      innings.currentOverExtras = 0;
      innings.freeHitNextBall = false;
    }
  }

  if (inningsCompleted) {
    innings.completed = true;
    advanceMatchAfterInningsComplete(state);
  }

  state.rngState = rng.getState();

  const status =
    state.phase === 'COMPLETED'
      ? 'MATCH_COMPLETE'
      : inningsCompleted
      ? 'INNINGS_COMPLETE'
      : needsNextBatter
      ? 'AWAITING_NEXT_BATTER'
      : isFullOverComplete(innings)
      ? 'OVER_COMPLETE'
      : 'INNINGS_ACTIVE';

  return {
    status,
    balls,
    overSummary,
    needsNextBatter,
    wicketOnLastBall,
    inningsCompleted,
    matchCompleted: state.phase === 'COMPLETED',
  };
}

function isFullOverComplete(innings: InningsState): boolean {
  return innings.currentOverLegalBalls === 0 && innings.activeBowlerId === null;
}

/**
 * Contextual tactical AI used for automated match simulations & 20k calibration.
 */
export function chooseAiOverDecisions(
  state: MatchSimState,
  innings: InningsState,
  rng: SeededRng
): { tactic: BattingTactic; bowlerId: string; placement: BowlingPlacement } {
  const overNum = Math.floor(innings.legalBalls / 6) + 1;
  const phase = getMatchPhaseForOver(overNum);
  const wicketsLost = innings.wickets;

  // Choose Batting Tactic contextually
  let tacticWeights: Record<BattingTactic, number>;
  if (innings.inningsNumber === 2 && innings.target !== null) {
    const ballsRem = Math.max(1, innings.maxOvers * 6 - innings.legalBalls);
    const runsReq = Math.max(0, innings.target - innings.runs);
    const rrr = (runsReq * 6) / ballsRem;
    if (rrr >= 11.5) {
      tacticWeights = { Defend: 0.04, Drive: 0.18, Loft: 0.34, Slog: 0.44 };
    } else if (rrr >= 8.5) {
      tacticWeights = { Defend: 0.08, Drive: 0.36, Loft: 0.34, Slog: 0.22 };
    } else if (wicketsLost >= 6) {
      tacticWeights = { Defend: 0.35, Drive: 0.45, Loft: 0.14, Slog: 0.06 };
    } else {
      tacticWeights = { Defend: 0.18, Drive: 0.50, Loft: 0.24, Slog: 0.08 };
    }
  } else {
    if (phase === 'POWERPLAY') {
      tacticWeights =
        wicketsLost >= 3
          ? { Defend: 0.30, Drive: 0.45, Loft: 0.20, Slog: 0.05 }
          : { Defend: 0.08, Drive: 0.38, Loft: 0.38, Slog: 0.16 };
    } else if (phase === 'MIDDLE') {
      tacticWeights =
        wicketsLost >= 5
          ? { Defend: 0.36, Drive: 0.44, Loft: 0.14, Slog: 0.06 }
          : { Defend: 0.14, Drive: 0.48, Loft: 0.26, Slog: 0.12 };
    } else {
      tacticWeights =
        wicketsLost >= 7
          ? { Defend: 0.18, Drive: 0.36, Loft: 0.26, Slog: 0.20 }
          : { Defend: 0.03, Drive: 0.18, Loft: 0.35, Slog: 0.44 };
    }
  }

  const tactics: BattingTactic[] = ['Defend', 'Drive', 'Loft', 'Slog'];
  const tactic = tactics[rng.weightedIndex(tactics.map((t) => tacticWeights[t]))];

  // Choose Bowling Placement contextually
  const placementWeights: Record<BowlingPlacement, number> =
    phase === 'POWERPLAY'
      ? { Attacking: 0.45, Balanced: 0.40, Defending: 0.15 }
      : phase === 'MIDDLE'
      ? { Attacking: 0.25, Balanced: 0.50, Defending: 0.25 }
      : { Attacking: 0.18, Balanced: 0.36, Defending: 0.46 };

  const placements: BowlingPlacement[] = ['Attacking', 'Balanced', 'Defending'];
  const placement = placements[rng.weightedIndex(placements.map((p) => placementWeights[p]))];

  const bowler = autoSelectBowler(state, innings);
  return { tactic, bowlerId: bowler.id, placement };
}

/**
 * Runs an entire 20-over (+ Super Over if tied) match synchronously using seeded RNG.
 * Ideal for fast tests and the 20,000-match calibration harness.
 */
export function simulateFullMatch(opts: CreateMatchOptions): MatchSimState {
  const state = createMatchSimulation(opts);
  const aiRng = new SeededRng(`${opts.seed}:ai`);

  let safety = 0;
  while (state.phase !== 'COMPLETED' && safety < 200) {
    safety++;
    if (state.phase === 'INNINGS_BREAK' || state.phase === 'SUPER_OVER_PREP') {
      startSecondInnings(state);
      continue;
    }

    const innings = getActiveInnings(state);
    if (!innings) break;

    const dec = chooseAiOverDecisions(state, innings, aiRng);
    const battingTeam = getTeamSetup(state, innings.battingTeamCode);
    let nextBatterId =
      innings.strikerId && innings.nonStrikerId ? undefined : autoSelectNextBatter(innings, battingTeam) ?? undefined;

    let step = simulateOverSegment(state, {
      tactic: dec.tactic,
      bowlerId: dec.bowlerId,
      placement: dec.placement,
      nextBatterId,
    });

    while (step.needsNextBatter && !step.inningsCompleted && !step.matchCompleted) {
      nextBatterId = autoSelectNextBatter(innings, battingTeam) ?? undefined;
      step = simulateOverSegment(state, {
        tactic: dec.tactic,
        bowlerId: dec.bowlerId,
        placement: dec.placement,
        nextBatterId,
      });
    }
  }

  return state;
}
