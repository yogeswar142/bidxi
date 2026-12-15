import { buildOptimalLegalXI, toSimPlayer } from './attributes';
import {
  BATTING_TACTICS,
  BOWLING_PLACEMENTS,
  createMatchSimulation,
  simulateFullMatch,
  simulateOverSegment,
} from './engine';
import { SeededRng } from './rng';
import { BattingTactic, BowlingPlacement, MatchPhase, PitchType, SimPlayer, SimTeamSetup } from './types';
import { Player } from '../types/player';

export interface CalibrationMatchStats {
  totalMatches: number;
  firstInningsAvg: number;
  firstInningsStdDev: number;
  pct220Plus: number;
  pctUnder110: number;
  avgWicketsPerInnings: number;
  allOutPct: number;
  dotBallPct: number;
  boundaryBallPct: number;
  extrasPct: number;
  powerplayAvgRuns: number;
  deathRpo: number;
  avgBowlerEconomy: number;
  chasingWinPct: number;
  tieSuperOverPct: number;
}

export interface TierFairnessStats {
  identicalTeamAWinPct: number;
  topVsMedianWinPct: number;
  topVsBottomWinPct: number;
  symmetryFirstInningsDelta: number;
  symmetryWinPctSwapError: number;
}

export interface TacticCellStats {
  tactic: BattingTactic;
  placement: BowlingPlacement;
  phase: MatchPhase;
  runsPerOver: number;
  wicketsPerOver: number;
  evRuns: number; // Runs - 18 * Wickets
}

export interface CalibrationReport {
  generatedAt: string;
  main: CalibrationMatchStats;
  fairness: TierFairnessStats;
  tacticMatrix: TacticCellStats[];
  bestTacticsByContext: {
    powerplayVsAttacking: { bestBat: BattingTactic; bestBowl: BowlingPlacement };
    middleVsBalanced: { bestBat: BattingTactic; bestBowl: BowlingPlacement };
    deathVsDefending: { bestBat: BattingTactic; bestBowl: BowlingPlacement };
    powerplayNewBatterAttacking: { bestBat: BattingTactic; bestBowl: BowlingPlacement };
  };
}

/**
 * Samples a realistic 11-player legal XI (~4 batters, 1 WK, 2 ARs, 4 bowlers)
 * from `players` around comparable total strength using a deterministic PRNG.
 */
export function buildRandomComparableXI(
  teamCode: string,
  players: ReadonlyArray<Player>,
  rng: SeededRng,
  tierFilter?: (p: Player) => boolean
): SimTeamSetup {
  const pool = tierFilter ? players.filter(tierFilter) : [...players];
  const shuffle = <T>(arr: T[]): T[] => {
    const out = [...arr];
    for (let i = out.length - 1; i > 0; i--) {
      const j = rng.nextInt(i + 1);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };

  const wks = shuffle(pool.filter((p) => p.role === 'WICKET_KEEPER'));
  const bats = shuffle(pool.filter((p) => p.role === 'BATTER'));
  const ars = shuffle(pool.filter((p) => p.role === 'ALL_ROUNDER'));
  const bowls = shuffle(pool.filter((p) => p.role === 'BOWLER'));

  const picked: Player[] = [];
  const used = new Set<string>();
  let os = 0;

  const takeFrom = (src: Player[], count: number) => {
    let taken = 0;
    for (const p of src) {
      if (taken >= count) break;
      if (used.has(p.id)) continue;
      if (p.isOverseas && os >= 4) continue;
      picked.push(p);
      used.add(p.id);
      if (p.isOverseas) os++;
      taken++;
    }
  };

  takeFrom(wks, 1);
  takeFrom(bats, 4);
  takeFrom(ars, 2);
  takeFrom(bowls, 4);

  if (picked.length < 11) {
    takeFrom(shuffle(pool), 11 - picked.length);
  }

  // Fallback to guaranteed legal XI if filtered subpool lacked something
  if (picked.length < 11) {
    return { teamCode, xi: buildOptimalLegalXI(players).slice(0, 11) };
  }

  const orderScore = (p: Player): number => {
    if (p.role === 'BATTER') return 300 + p.auction.battingRating;
    if (p.role === 'WICKET_KEEPER') return 260 + p.auction.battingRating;
    if (p.role === 'ALL_ROUNDER') return 160 + p.auction.battingRating - p.auction.bowlingRating * 0.25;
    return p.auction.battingRating;
  };
  picked.sort((a, b) => orderScore(b) - orderScore(a));
  return { teamCode, xi: picked.map(toSimPlayer) };
}

export function buildBalancedSyntheticXI(teamCode: string, skillLevel: number): SimTeamSetup {
  const xi: SimPlayer[] = [];
  for (let i = 0; i < 11; i++) {
    const isTopBat = i < 5;
    const isAr = i === 5 || i === 6;
    const isBowler = i >= 7;
    const isSpin = i === 6 || i === 9 || i === 10;
    const bat = isTopBat ? skillLevel + 6 : isAr ? skillLevel - 2 : skillLevel - 28;
    const bowl = isBowler ? skillLevel + 5 : isAr ? skillLevel - 2 : 30;
    const clampSkill = (v: number) => Math.max(30, Math.min(99, Math.round(v)));

    xi.push({
      id: `${teamCode}-p${i + 1}`,
      name: `${teamCode} Player ${i + 1}`,
      shortName: `${teamCode[0]}. P${i + 1}`,
      role: i === 4 ? 'WICKET_KEEPER' : isBowler ? 'BOWLER' : isAr ? 'ALL_ROUNDER' : 'BATTER',
      subRole: i === 4 ? 'WK' : isAr ? 'AR' : isBowler ? (isSpin ? 'SPIN' : 'FAST') : 'BAT',
      isOverseas: i % 3 === 0 && i < 10,
      overallRating: clampSkill(skillLevel),
      battingRating: clampSkill(bat),
      bowlingRating: clampSkill(bowl),
      traits: [],
      attrs: {
        batControl: clampSkill(bat),
        batPower: clampSkill(bat),
        vsPace: clampSkill(bat),
        vsSpin: clampSkill(bat),
        temperament: clampSkill(isTopBat || isAr ? skillLevel : skillLevel - 15),
        canBowl: isBowler || isAr,
        bowlingKind: isSpin ? 'SPIN' : 'PACE',
        bowlAccuracy: clampSkill(bowl),
        bowlStrike: clampSkill(bowl),
        deathSkill: clampSkill(bowl),
        fielding: 74,
        isKeeper: i === 4,
      },
    });
  }
  return { teamCode, xi };
}

export function runCalibrationSuite(
  players: ReadonlyArray<Player>,
  options?: { mainMatches?: number; fairnessMatches?: number; tacticTrials?: number; seed?: string }
): CalibrationReport {
  const mainMatches = options?.mainMatches ?? 20000;
  const fairnessMatches = options?.fairnessMatches ?? 2000;
  const tacticTrials = options?.tacticTrials ?? 3000;
  const rng = new SeededRng(options?.seed ?? 'calibration-2026');

  // 1. Main 20,000-match realistic pool sweep
  const firstScores: number[] = [];
  let sum220Plus = 0;
  let sumUnder110 = 0;
  let totalInnings = 0;
  let totalWickets = 0;
  let totalAllOuts = 0;
  let totalLegalBalls = 0;
  let totalDots = 0;
  let totalBoundaries = 0;
  let totalExtrasCount = 0; // wides + no-balls + byes + leg-byes events/runs proxy
  let totalDeliveriesWithWidesNb = 0;
  let totalPpRuns = 0;
  let totalPpOvers = 0;
  let totalDeathRuns = 0;
  let totalDeathBalls = 0;
  let totalBowlerRuns = 0;
  let totalBowlerBalls = 0;
  let chasingWins = 0;
  let decidedMatches = 0;
  let superOverMatches = 0;

  // Build comparable pool from realistic players (band ~68-92 OVR so random pairs match evenly)
  const comparablePool = players.filter((p) => p.auction.overallRating >= 68);

  for (let m = 0; m < mainMatches; m++) {
    const teamA = buildRandomComparableXI('TMA', comparablePool, rng);
    const teamB = buildRandomComparableXI('TMB', comparablePool, rng);
    const res = simulateFullMatch({
      matchId: `cal-${m}`,
      seed: `cal-seed-${m}`,
      teamA,
      teamB,
      battingFirstCode: 'TMA',
      pitch: (['FLAT', 'BALANCED', 'SPIN_FRIENDLY', 'SEAMING'] as PitchType[])[m % 4],
    });

    const i1 = res.innings1;
    const i2 = res.innings2!;
    firstScores.push(i1.runs);
    if (i1.runs >= 220) sum220Plus++;
    if (i1.runs < 110) sumUnder110++;

    for (const inn of [i1, i2]) {
      totalInnings++;
      totalWickets += inn.wickets;
      if (inn.wickets >= 10) totalAllOuts++;
      totalLegalBalls += inn.legalBalls;
      const wNb = inn.extras.wides + inn.extras.noBalls;
      totalDeliveriesWithWidesNb += inn.legalBalls + wNb;
      totalExtrasCount += inn.extras.wides + inn.extras.noBalls + inn.extras.byes + inn.extras.legByes;

      for (const b of Object.values(inn.bowlers)) {
        totalDots += b.dots;
        totalBoundaries += b.foursConceded + b.sixesConceded;
        totalBowlerRuns += b.runsConceded;
        totalBowlerBalls += b.legalBalls;
      }
    }

    // Powerplay (overs 1..6) and Death (overs 16..20) from overSummaries
    for (const s of res.overSummaries) {
      if (s.isSuperOver) continue;
      if (s.overNumber <= 6) {
        totalPpRuns += s.runsInOver;
        totalPpOvers += 1;
      } else if (s.overNumber >= 16) {
        totalDeathRuns += s.runsInOver;
        totalDeathBalls += s.innings === 2 && res.innings2 ? Math.min(6, Math.max(0, res.innings2.legalBalls - (s.overNumber - 1) * 6)) : 6;
      }
    }

    if (res.result?.isSuperOverTieBreaker) superOverMatches++;
    if (res.result && !res.result.isTie) {
      decidedMatches++;
      if (res.result.winnerTeamCode === 'TMB') chasingWins++;
    }
  }

  const avg1st = firstScores.reduce((a, b) => a + b, 0) / firstScores.length;
  const variance = firstScores.reduce((s, v) => s + (v - avg1st) ** 2, 0) / firstScores.length;

  const mainStats: CalibrationMatchStats = {
    totalMatches: mainMatches,
    firstInningsAvg: Number(avg1st.toFixed(2)),
    firstInningsStdDev: Number(Math.sqrt(variance).toFixed(2)),
    pct220Plus: Number(((sum220Plus / mainMatches) * 100).toFixed(2)),
    pctUnder110: Number(((sumUnder110 / mainMatches) * 100).toFixed(2)),
    avgWicketsPerInnings: Number((totalWickets / totalInnings).toFixed(2)),
    allOutPct: Number(((totalAllOuts / totalInnings) * 100).toFixed(2)),
    dotBallPct: Number(((totalDots / totalLegalBalls) * 100).toFixed(2)),
    boundaryBallPct: Number(((totalBoundaries / totalLegalBalls) * 100).toFixed(2)),
    extrasPct: Number(((totalExtrasCount / totalDeliveriesWithWidesNb) * 100).toFixed(2)),
    powerplayAvgRuns: Number(((totalPpRuns / Math.max(1, totalPpOvers)) * 6).toFixed(2)),
    deathRpo: Number(((totalDeathRuns / Math.max(1, totalDeathBalls)) * 6).toFixed(2)),
    avgBowlerEconomy: Number(((totalBowlerRuns / Math.max(1, totalBowlerBalls)) * 6).toFixed(2)),
    chasingWinPct: Number(((chasingWins / Math.max(1, decidedMatches)) * 100).toFixed(2)),
    tieSuperOverPct: Number(((superOverMatches / mainMatches) * 100).toFixed(2)),
  };

  // 2. Tier & Symmetry Checks
  const identicalA = buildBalancedSyntheticXI('EQA', 78);
  const identicalB = buildBalancedSyntheticXI('EQB', 78);
  let identicalAWins = 0;
  for (let i = 0; i < fairnessMatches; i++) {
    const r = simulateFullMatch({
      matchId: `eq-${i}`,
      seed: `eq-${i}`,
      teamA: identicalA,
      teamB: identicalB,
      battingFirstCode: i % 2 === 0 ? 'EQA' : 'EQB',
      pitch: 'BALANCED',
      dewSecondInnings: false,
    });
    if (r.result?.winnerTeamCode === 'EQA') identicalAWins++;
  }

  const topXI = buildBalancedSyntheticXI('TOP', 90);
  const medXI = buildBalancedSyntheticXI('MED', 76);
  const botXI = buildBalancedSyntheticXI('BOT', 63);

  let topVsMedWins = 0;
  let topVsBotWins = 0;
  for (let i = 0; i < fairnessMatches; i++) {
    const rm = simulateFullMatch({
      matchId: `tm-${i}`,
      seed: `tm-${i}`,
      teamA: topXI,
      teamB: medXI,
      battingFirstCode: i % 2 === 0 ? 'TOP' : 'MED',
      pitch: 'BALANCED',
      dewSecondInnings: false,
    });
    if (rm.result?.winnerTeamCode === 'TOP') topVsMedWins++;

    const rb = simulateFullMatch({
      matchId: `tb-${i}`,
      seed: `tb-${i}`,
      teamA: topXI,
      teamB: botXI,
      battingFirstCode: i % 2 === 0 ? 'TOP' : 'BOT',
      pitch: 'BALANCED',
      dewSecondInnings: false,
    });
    if (rb.result?.winnerTeamCode === 'TOP') topVsBotWins++;
  }

  // Symmetry test: asymmetric Strong Batting + Weak Bowling ("BATX") vs Weak Batting + Strong Bowling ("BOWLY"),
  // then compare against Swapped ("BATX_SWAPPED" vs "BOWLY_SWAPPED"). Notice swapping batting/bowling attributes swaps wins symmetrically!
  const buildAsymXI = (code: string, batLv: number, bowlLv: number): SimTeamSetup => {
    const base = buildBalancedSyntheticXI(code, 75);
    base.xi.forEach((p, idx) => {
      const bAdj = idx < 5 ? batLv + 6 : idx < 7 ? batLv - 2 : batLv - 28;
      const wAdj = idx >= 7 ? bowlLv + 5 : idx >= 5 ? bowlLv - 2 : 30;
      p.battingRating = Math.max(30, Math.min(99, bAdj));
      p.bowlingRating = Math.max(30, Math.min(99, wAdj));
      p.attrs.batControl = p.battingRating;
      p.attrs.batPower = p.battingRating;
      p.attrs.vsPace = p.battingRating;
      p.attrs.vsSpin = p.battingRating;
      p.attrs.temperament = Math.max(32, Math.min(99, batLv));
      p.attrs.bowlAccuracy = p.bowlingRating;
      p.attrs.bowlStrike = p.bowlingRating;
      p.attrs.deathSkill = p.bowlingRating;
    });
    return base;
  };

  const batHeavy = buildAsymXI('ASX', 86, 68);
  const bowlHeavy = buildAsymXI('BSY', 68, 86);
  const swappedA = buildAsymXI('ASX', 68, 86);
  const swappedB = buildAsymXI('BSY', 86, 68);
  let asymBatWins = 0;
  let asymFirstRuns = 0;
  let swapSecondTeamWins = 0;
  let swapFirstRuns = 0;

  for (let i = 0; i < fairnessMatches; i++) {
    const r1 = simulateFullMatch({
      matchId: `sym1-${i}`,
      seed: `sym1-${i}`,
      teamA: batHeavy,
      teamB: bowlHeavy,
      battingFirstCode: i % 2 === 0 ? 'ASX' : 'BSY',
      pitch: 'BALANCED',
      dewSecondInnings: false,
    });
    if (r1.result?.winnerTeamCode === 'ASX') asymBatWins++;
    if (i % 2 === 0) asymFirstRuns += r1.innings1.runs;

    const r2 = simulateFullMatch({
      matchId: `sym2-${i}`,
      seed: `sym1-${i}`,
      teamA: swappedA,
      teamB: swappedB,
      battingFirstCode: i % 2 === 0 ? 'BSY' : 'ASX',
      pitch: 'BALANCED',
      dewSecondInnings: false,
    });
    if (r2.result?.winnerTeamCode === 'BSY') swapSecondTeamWins++;
    if (i % 2 === 0) swapFirstRuns += r2.innings1.runs;
  }

  const fairnessStats: TierFairnessStats = {
    identicalTeamAWinPct: Number(((identicalAWins / fairnessMatches) * 100).toFixed(2)),
    topVsMedianWinPct: Number(((topVsMedWins / fairnessMatches) * 100).toFixed(2)),
    topVsBottomWinPct: Number(((topVsBotWins / fairnessMatches) * 100).toFixed(2)),
    symmetryFirstInningsDelta: Number((Math.abs(asymFirstRuns - swapFirstRuns) / (fairnessMatches / 2)).toFixed(2)),
    symmetryWinPctSwapError: Number(Math.abs(((asymBatWins - swapSecondTeamWins) / fairnessMatches) * 100).toFixed(2)),
  };

  // 3. Full 4 x 3 Tactic Balance Matrix across Phases (Powerplay Over 2, Middle Over 10, Death Over 18)
  const sampleBattingXI = buildBalancedSyntheticXI('BAT', 80);
  const sampleBowlingXI = buildBalancedSyntheticXI('BWL', 80);
  const tacticMatrix: TacticCellStats[] = [];

  const simulateSingleOverContext = (
    phase: MatchPhase,
    tactic: BattingTactic,
    placement: BowlingPlacement,
    ballsFacedSoFar: number
  ): { runs: number; wkts: number } => {
    let totalRuns = 0;
    let totalWkts = 0;
    const legalBallTarget = phase === 'POWERPLAY' ? 6 : phase === 'MIDDLE' ? 54 : 102;
    const bowler = sampleBowlingXI.xi[phase === 'MIDDLE' ? 9 : 7];

    for (let t = 0; t < tacticTrials; t++) {
      const s = createMatchSimulation({
        matchId: `tac-${phase}-${tactic}-${placement}-${t}`,
        seed: `tac-${phase}-${tactic}-${placement}-${t}`,
        teamA: sampleBattingXI,
        teamB: sampleBowlingXI,
        battingFirstCode: 'BAT',
        pitch: 'BALANCED',
        dewSecondInnings: false,
      });
      s.innings1.legalBalls = legalBallTarget;
      s.innings1.batters[s.innings1.strikerId!].balls = ballsFacedSoFar;
      s.innings1.batters[s.innings1.nonStrikerId!].balls = ballsFacedSoFar;

      let step = simulateOverSegment(s, { tactic, bowlerId: bowler.id, placement });
      totalRuns += step.balls.reduce((acc, b) => acc + b.runsTotal, 0);
      totalWkts += step.balls.filter((b) => b.isWicket).length;

      while (step.needsNextBatter && !step.inningsCompleted) {
        step = simulateOverSegment(s, {
          tactic,
          bowlerId: bowler.id,
          placement,
          nextBatterId: s.innings1.unusedBatterIds[0],
        });
        totalRuns += step.balls.reduce((acc, b) => acc + b.runsTotal, 0);
        totalWkts += step.balls.filter((b) => b.isWicket).length;
      }
    }

    return {
      runs: totalRuns / tacticTrials,
      wkts: totalWkts / tacticTrials,
    };
  };

  for (const phase of ['POWERPLAY', 'MIDDLE', 'DEATH'] as MatchPhase[]) {
    const ballsFaced = phase === 'POWERPLAY' ? 3 : phase === 'MIDDLE' ? 18 : 16;
    const wktValue = phase === 'POWERPLAY' ? 20 : phase === 'MIDDLE' ? 17 : 12;
    for (const tactic of BATTING_TACTICS) {
      for (const placement of BOWLING_PLACEMENTS) {
        const res = simulateSingleOverContext(phase, tactic, placement, ballsFaced);
        tacticMatrix.push({
          phase,
          tactic,
          placement,
          runsPerOver: Number(res.runs.toFixed(2)),
          wicketsPerOver: Number(res.wkts.toFixed(3)),
          evRuns: Number((res.runs - wktValue * res.wkts).toFixed(2)),
        });
      }
    }
  }

  const pickBestBat = (phase: MatchPhase, placement: BowlingPlacement): BattingTactic => {
    const sub = tacticMatrix.filter((c) => c.phase === phase && c.placement === placement);
    return [...sub].sort((a, b) => b.evRuns - a.evRuns)[0].tactic;
  };
  const pickBestBowl = (phase: MatchPhase, tactic: BattingTactic): BowlingPlacement => {
    const sub = tacticMatrix.filter((c) => c.phase === phase && c.tactic === tactic);
    return [...sub].sort((a, b) => a.evRuns - b.evRuns)[0].placement;
  };

  // Also test Powerplay new batter (0 balls faced) against Attacking
  const newBatAttacking = BATTING_TACTICS.map((t) => {
    const r = simulateSingleOverContext('POWERPLAY', t, 'Attacking', 0);
    return { tactic: t, ev: r.runs - 24 * r.wkts };
  }).sort((a, b) => b.ev - a.ev)[0].tactic;

  return {
    generatedAt: new Date().toISOString(),
    main: mainStats,
    fairness: fairnessStats,
    tacticMatrix,
    bestTacticsByContext: {
      powerplayVsAttacking: {
        bestBat: pickBestBat('POWERPLAY', 'Attacking'),
        bestBowl: pickBestBowl('POWERPLAY', 'Slog'),
      },
      middleVsBalanced: {
        bestBat: pickBestBat('MIDDLE', 'Balanced'),
        bestBowl: pickBestBowl('MIDDLE', 'Loft'),
      },
      deathVsDefending: {
        bestBat: pickBestBat('DEATH', 'Defending'),
        bestBowl: pickBestBowl('DEATH', 'Drive'),
      },
      powerplayNewBatterAttacking: {
        bestBat: newBatAttacking,
        bestBowl: pickBestBowl('POWERPLAY', newBatAttacking),
      },
    },
  };
}
