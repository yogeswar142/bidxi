import { CANONICAL_PLAYERS } from '../index';
import {
  buildOptimalLegalXI,
  canFormLegalXI,
  validateMatchXI,
} from './attributes';
import {
  COMMENTARY_CATALOG,
  pickCommentaryTemplate,
  renderCommentaryFromIds,
} from './commentary';
import {
  autoSelectBowler,
  createMatchSimulation,
  getActiveInnings,
  simulateFullMatch,
  simulateOverSegment,
  startSecondInnings,
} from './engine';
import { SeededRng } from './rng';
import { buildBalancedSyntheticXI, runCalibrationSuite } from './calibration';
import { CommentaryEventKind, CommentaryTemplateVars, MatchSimState } from './types';

describe('Phase 2: Match Simulation Engine & Commentary Tests', () => {
  const xiA = { teamCode: 'CSK', xi: buildOptimalLegalXI(CANONICAL_PLAYERS.slice(0, 60)) };
  const xiB = { teamCode: 'MI', xi: buildOptimalLegalXI(CANONICAL_PLAYERS.slice(60, 130)) };

  test('determinism: identical seed and inputs produce byte-for-byte identical match outcomes', () => {
    const m1 = simulateFullMatch({ matchId: 'det-1', seed: 'fixed-seed-abc', teamA: xiA, teamB: xiB });
    const m2 = simulateFullMatch({ matchId: 'det-1', seed: 'fixed-seed-abc', teamA: xiA, teamB: xiB });

    expect(m1.innings1.runs).toBe(m2.innings1.runs);
    expect(m1.innings1.wickets).toBe(m2.innings1.wickets);
    expect(m1.innings2?.runs).toBe(m2.innings2?.runs);
    expect(m1.overSummaries).toEqual(m2.overSummaries);
    expect(m1.result).toEqual(m2.result);

    // Different seed should diverge cleanly
    const m3 = simulateFullMatch({ matchId: 'det-1', seed: 'different-seed-xyz', teamA: xiA, teamB: xiB });
    expect(m3.rngState).not.toBe(m1.rngState);
  });

  test('XI eligibility & validation enforces 11 distinct players, <=4 overseas, >=1 WK, and allows 0 min bowlers/batters', () => {
    const fullSquad = CANONICAL_PLAYERS.slice(0, 18);
    expect(canFormLegalXI(fullSquad).valid).toBe(true);

    const legalXI = buildOptimalLegalXI(fullSquad);
    expect(legalXI).toHaveLength(11);
    const legalRes = validateMatchXI(legalXI.map((p) => p.id), fullSquad);
    expect(legalRes.valid).toBe(true);
    expect(legalRes.wkCount).toBeGreaterThanOrEqual(1);

    // Duplicate player rejected
    const dup = [...legalXI.slice(0, 10).map((p) => p.id), legalXI[0].id];
    expect(validateMatchXI(dup, fullSquad).valid).toBe(false);

    // Foreign squad player rejected
    const outsider = CANONICAL_PLAYERS[181];
    const forged = [...legalXI.slice(0, 10).map((p) => p.id), outsider.id];
    expect(validateMatchXI(forged, fullSquad).valid).toBe(false);

    // Too many overseas (>=5 OS) rejected
    const domesticKeepers = CANONICAL_PLAYERS.filter((p) => !p.isOverseas && p.role === 'WICKET_KEEPER');
    const osHeavySquad = [
      ...CANONICAL_PLAYERS.filter((p) => p.isOverseas).slice(0, 6),
      domesticKeepers[0],
      ...CANONICAL_PLAYERS.filter((p) => !p.isOverseas && p.role !== 'WICKET_KEEPER').slice(0, 5),
    ];
    const fiveOsIds = [
      ...osHeavySquad.filter((p) => p.isOverseas).slice(0, 5),
      ...osHeavySquad.filter((p) => !p.isOverseas).slice(0, 6),
    ].map((p) => p.id);
    const osCheck = validateMatchXI(fiveOsIds, osHeavySquad, 4);
    expect(osCheck.valid).toBe(false);
    expect(osCheck.overseasCount).toBe(5);

    // Zero wicketkeepers rejected (even with balanced batters & bowlers)
    const noWkSquad = CANONICAL_PLAYERS.filter(
      (p) => !p.isOverseas && p.role !== 'WICKET_KEEPER' && p.subRole !== 'WK'
    ).slice(0, 11);
    expect(canFormLegalXI(noWkSquad).valid).toBe(false);
    const noWkRes = validateMatchXI(noWkSquad.map((p) => p.id), noWkSquad);
    expect(noWkRes.valid).toBe(false);
    expect(noWkRes.wkCount).toBe(0);

    // Zero frontline bowlers & batters-only + 1 WK is ALLOWED (no min batters or min bowlers req)
    const noBowlerSquad = [
      domesticKeepers[0],
      ...CANONICAL_PLAYERS.filter((p) => !p.isOverseas && p.role === 'BATTER' && p.subRole !== 'WK').slice(0, 10),
    ];
    expect(canFormLegalXI(noBowlerSquad).valid).toBe(true);
    const noBowlerXI = buildOptimalLegalXI(noBowlerSquad);
    const noBowlerRes = validateMatchXI(noBowlerXI.map((p) => p.id), noBowlerSquad);
    expect(noBowlerRes.valid).toBe(true);
    expect(noBowlerRes.wkCount).toBeGreaterThanOrEqual(1);

    // Engine completes cleanly even if a team picks 0 frontline bowlers
    const simNoBowl = simulateFullMatch({
      matchId: 'no-bowler-xi-1',
      seed: 'no-bowler-seed',
      teamA: { teamCode: 'CSK', xi: noBowlerXI },
      teamB: xiB,
    });
    expect(simNoBowl.phase).toBe('COMPLETED');
    expect(simNoBowl.result).not.toBeNull();
  });

  test('bowler 4-over cap enforced and back-to-back overs by the same bowler are allowed', () => {
    const state = createMatchSimulation({
      matchId: 'bowler-cap-test',
      seed: 'bowler-cap-seed',
      teamA: xiA,
      teamB: xiB,
      battingFirstCode: 'CSK',
    });

    const openerBowler = autoSelectBowler(state, state.innings1);

    // Bowl overs 1, 2, 3, and 4 back-to-back with the exact same bowler (allowed rule!)
    for (let over = 1; over <= 4; over++) {
      let step = simulateOverSegment(state, {
        tactic: 'Defend',
        bowlerId: openerBowler.id,
        placement: 'Defending',
      });
      while (step.needsNextBatter && !step.inningsCompleted) {
        step = simulateOverSegment(state, {
          tactic: 'Defend',
          bowlerId: openerBowler.id,
          placement: 'Defending',
          nextBatterId: state.innings1.unusedBatterIds[0],
        });
      }
      expect(state.innings1.bowlers[openerBowler.id].legalBalls).toBe(over * 6);
    }

    // 5th over by the same bowler MUST throw!
    expect(() =>
      simulateOverSegment(state, {
        tactic: 'Drive',
        bowlerId: openerBowler.id,
        placement: 'Balanced',
      })
    ).toThrow(/already bowled maximum 4 overs/i);
  });

  test('mid-over wicket pauses for Next Batter choice and resumes remainder of the over seamlessly', () => {
    // Sweep deterministic seeds until we observe a mid-over wicket cleanly
    let foundMidOverPause = false;
    for (let s = 1; s <= 30; s++) {
      const st = createMatchSimulation({
        matchId: `mid-${s}`,
        seed: `mid-wicket-${s}`,
        teamA: xiA,
        teamB: xiB,
        battingFirstCode: 'CSK',
      });
      const bId = autoSelectBowler(st, st.innings1).id;
      const step1 = simulateOverSegment(st, { tactic: 'Slog', bowlerId: bId, placement: 'Attacking' });
      if (step1.status === 'AWAITING_NEXT_BATTER') {
        foundMidOverPause = true;
        expect(step1.needsNextBatter).toBe(true);
        expect(step1.balls[step1.balls.length - 1].isWicket).toBe(true);
        expect(st.innings1.currentOverLegalBalls).toBeLessThan(6);
        expect(st.innings1.strikerId).toBeNull();

        // Pick a specific custom tail/middle batter (last unused or second unused) and resume over!
        const customPick = st.innings1.unusedBatterIds[st.innings1.unusedBatterIds.length - 1];
        const step2 = simulateOverSegment(st, {
          tactic: 'Slog',
          bowlerId: bId,
          placement: 'Attacking',
          nextBatterId: customPick,
        });
        // Either another wicket fell or over completed with 6 legal balls
        if (!step2.needsNextBatter && !step2.inningsCompleted) {
          expect(step2.status).toBe('OVER_COMPLETE');
          expect(st.innings1.currentOverLegalBalls).toBe(0);
          expect(st.innings1.batters[customPick].battingOrder).toBeGreaterThan(2);
        }
        expect(st.innings1.unusedBatterIds.includes(customPick)).toBe(false);
        break;
      }
    }
    expect(foundMidOverPause).toBe(true);
  });

  test('wicket on ball #6 finishes over, swaps ends cleanly, and incoming batter enters at non-striker end next over', () => {
    let observedLastBallWicket = false;
    for (let s = 1; s <= 150; s++) {
      const st = createMatchSimulation({
        matchId: `lastball-${s}`,
        seed: `lastball-${s}`,
        teamA: xiA,
        teamB: xiB,
        battingFirstCode: 'CSK',
      });
      const bId = autoSelectBowler(st, st.innings1).id;
      let step = simulateOverSegment(st, { tactic: 'Slog', bowlerId: bId, placement: 'Attacking' });
      while (step.needsNextBatter && !step.inningsCompleted) {
        step = simulateOverSegment(st, {
          tactic: 'Slog',
          bowlerId: bId,
          placement: 'Attacking',
          nextBatterId: st.innings1.unusedBatterIds[0],
        });
      }
      if (step.wicketOnLastBall) {
        observedLastBallWicket = true;
        expect(step.status).toBe('OVER_COMPLETE');
        expect(st.innings1.strikerId).toBeTruthy();
        expect(st.innings1.nonStrikerId).toBeNull();

        const nextB = autoSelectBowler(st, st.innings1).id;
        const incomingId = st.innings1.unusedBatterIds[0];
        const nextStep = simulateOverSegment(st, {
          tactic: 'Drive',
          bowlerId: nextB,
          placement: 'Balanced',
          nextBatterId: incomingId,
        });
        expect(nextStep.balls.length).toBeGreaterThan(0);
        // Incoming batter did not stay null — placed at nonStriker before over started
        expect(st.innings1.unusedBatterIds.includes(incomingId)).toBe(false);
        break;
      }
    }
    expect(observedLastBallWicket).toBe(true);
  });

  test('free hit follows a no-ball and disallows non-run-out dismissals', () => {
    let sawNoBallFreeHit = false;
    for (let s = 1; s <= 120 && !sawNoBallFreeHit; s++) {
      const m = simulateFullMatch({ matchId: `fh-${s}`, seed: `fh-seed-${s}`, teamA: xiA, teamB: xiB });
      // Inspect by re-running step-by-step only if any NB existed in innings1
      if (m.innings1.extras.noBalls > 0) {
        const st = createMatchSimulation({ matchId: `fh-${s}`, seed: `fh-seed-${s}`, teamA: xiA, teamB: xiB });
        const aiRng = new SeededRng(`fh-seed-${s}:ai`);
        let prevWasNb = false;
        while (st.phase === 'FIRST_INNINGS') {
          const bId = autoSelectBowler(st, st.innings1).id;
          const step = simulateOverSegment(st, {
            tactic: aiRng.pick(['Drive', 'Loft', 'Slog', 'Defend']),
            bowlerId: bId,
            placement: aiRng.pick(['Attacking', 'Balanced', 'Defending']),
            nextBatterId: st.innings1.unusedBatterIds[0],
          });
          for (const ball of step.balls) {
            if (prevWasNb) {
              expect(ball.isFreeHit).toBe(true);
              if (ball.isWicket) {
                expect(ball.dismissalType).toBe('RUN_OUT');
              }
              sawNoBallFreeHit = true;
            }
            prevWasNb = ball.extraType === 'NO_BALL' || (ball.extraType === 'WIDE' && prevWasNb);
          }
        }
      }
    }
    expect(sawNoBallFreeHit).toBe(true);
  });

  test('chase ends immediately mid-over when target is passed', () => {
    let sawMidOverChaseWin = false;
    for (let s = 1; s <= 25; s++) {
      const st: MatchSimState = createMatchSimulation({
        matchId: `chase-${s}`,
        seed: `chase-${s}`,
        teamA: xiA,
        teamB: xiB,
        battingFirstCode: 'CSK',
      });
      // Fast-forward innings1 with a modest artificial low target so innings2 chases easily
      st.innings1.runs = 22;
      st.innings1.completed = true;
      st.phase = 'INNINGS_BREAK';
      // Initialize innings 2 manually via helper
      const { createInningsState } = require('./engine');
      st.innings2 = createInningsState({
        inningsNumber: 2,
        isSuperOver: false,
        battingTeam: xiB,
        bowlingTeam: xiA,
        target: 23,
      });
      startSecondInnings(st);

      for (let o = 0; o < 6 && (st.phase as string) !== 'COMPLETED'; o++) {
        const bId = autoSelectBowler(st, st.innings2!).id;
        let step = simulateOverSegment(st, { tactic: 'Loft', bowlerId: bId, placement: 'Balanced' });
        while (step.needsNextBatter && !step.inningsCompleted && !step.matchCompleted) {
          step = simulateOverSegment(st, {
            tactic: 'Loft',
            bowlerId: bId,
            placement: 'Balanced',
            nextBatterId: st.innings2!.unusedBatterIds[0],
          });
        }
        if (step.matchCompleted && st.innings2!.legalBalls % 6 !== 0) {
          sawMidOverChaseWin = true;
          expect(st.result?.winnerTeamCode).toBe('MI');
          expect(st.result?.marginText).toMatch(/won by \d+ wicket/i);
          break;
        }
      }
      if (sawMidOverChaseWin) break;
    }
    expect(sawMidOverChaseWin).toBe(true);
  });

  test('super over resolves tie after 20 overs cleanly', () => {
    const st: MatchSimState = createMatchSimulation({
      matchId: 'so-test',
      seed: 'so-seed-1',
      teamA: xiA,
      teamB: xiB,
      battingFirstCode: 'CSK',
      isPlayoff: false,
    });
    const { createInningsState, advanceMatchAfterInningsComplete } = require('./engine');
    st.innings1.runs = 175;
    st.innings1.legalBalls = 120;
    st.innings1.completed = true;
    st.innings2 = createInningsState({
      inningsNumber: 2,
      isSuperOver: false,
      battingTeam: xiB,
      bowlingTeam: xiA,
      target: 176,
    });
    st.innings2!.runs = 175;
    st.innings2!.legalBalls = 120;
    st.innings2!.completed = true;
    st.phase = 'SECOND_INNINGS';

    advanceMatchAfterInningsComplete(st);
    expect(st.phase).toBe('SUPER_OVER_PREP');
    expect(st.superOverCount).toBe(1);
    expect(st.superOver1?.maxOvers).toBe(1);
    expect(st.superOver1?.maxWickets).toBe(2);

    startSecondInnings(st);
    expect(st.phase).toBe('SUPER_OVER_FIRST');

    // Play Super Over 1 & 2
    while ((st.phase as string) !== 'COMPLETED') {
      const inn = getActiveInnings(st)!;
      const teamBat = inn.battingTeamCode === 'CSK' ? xiA : xiB;
      const bId = autoSelectBowler(st, inn).id;
      let step = simulateOverSegment(st, { tactic: 'Slog', bowlerId: bId, placement: 'Balanced' });
      while (step.needsNextBatter && !step.inningsCompleted && !step.matchCompleted) {
        step = simulateOverSegment(st, {
          tactic: 'Slog',
          bowlerId: bId,
          placement: 'Balanced',
          nextBatterId: inn.unusedBatterIds[0] ?? teamBat.xi[2].id,
        });
      }
    }

    expect(st.phase).toBe('COMPLETED');
    expect(st.result?.isSuperOverTieBreaker).toBe(true);
  });

  test('commentary catalog has >= 15 templates per event kind and obeys no-repeat window', () => {
    const kinds = Object.keys(COMMENTARY_CATALOG) as CommentaryEventKind[];
    for (const kind of kinds) {
      expect(COMMENTARY_CATALOG[kind].length).toBeGreaterThanOrEqual(15);
    }

    const recent: string[] = [];
    const rng = new SeededRng('comm-no-repeat');
    const vars: CommentaryTemplateVars = {
      batter: 'V. Kohli',
      bowler: 'J. Bumrah',
      nonStriker: 'R. Sharma',
      tactic: 'Drive',
      placement: 'Attacking',
      phase: 'POWERPLAY',
      pitch: 'BALANCED',
      runs: 4,
      overBall: '1.3',
    };

    const pickedIds: string[] = [];
    for (let i = 0; i < 12; i++) {
      const picked = pickCommentaryTemplate('FOUR', vars, recent, rng, 12);
      expect(pickedIds).not.toContain(picked.templateId);
      pickedIds.push(picked.templateId);

      // Reconstruct from ID identically
      const rebuilt = renderCommentaryFromIds('FOUR', picked.templateId, [], vars);
      expect(rebuilt).toBe(picked.text);
    }
  });

  test('calibration & symmetry checks hold under automated suite tolerances', () => {
    const report = runCalibrationSuite(CANONICAL_PLAYERS, {
      mainMatches: 2500,
      fairnessMatches: 600,
      tacticTrials: 800,
      seed: 'jest-cal-ci',
    });

    expect(report.main.firstInningsAvg).toBeGreaterThanOrEqual(167);
    expect(report.main.firstInningsAvg).toBeLessThanOrEqual(188);
    expect(report.main.firstInningsStdDev).toBeGreaterThanOrEqual(27);
    expect(report.main.firstInningsStdDev).toBeLessThanOrEqual(36);
    expect(report.main.avgWicketsPerInnings).toBeGreaterThanOrEqual(5.6);
    expect(report.main.avgWicketsPerInnings).toBeLessThanOrEqual(7.3);
    expect(report.main.dotBallPct).toBeGreaterThanOrEqual(33);
    expect(report.main.dotBallPct).toBeLessThanOrEqual(41);
    expect(report.main.boundaryBallPct).toBeGreaterThanOrEqual(14.5);
    expect(report.main.boundaryBallPct).toBeLessThanOrEqual(19.5);
    expect(report.main.extrasPct).toBeGreaterThanOrEqual(2.8);
    expect(report.main.extrasPct).toBeLessThanOrEqual(5.3);

    expect(Math.abs(report.fairness.identicalTeamAWinPct - 50)).toBeLessThanOrEqual(5.5);
    expect(report.fairness.topVsMedianWinPct).toBeGreaterThanOrEqual(58);
    expect(report.fairness.topVsMedianWinPct).toBeLessThanOrEqual(72);
    expect(report.fairness.topVsBottomWinPct).toBeLessThanOrEqual(84);
    expect(report.fairness.symmetryFirstInningsDelta).toBeLessThan(2.0);
    expect(report.fairness.symmetryWinPctSwapError).toBeLessThan(1.5);

    // Every batting tactic & bowling placement must excel in at least one realistic context
    const topBatChoices = new Set([
      report.bestTacticsByContext.powerplayVsAttacking.bestBat,
      report.bestTacticsByContext.middleVsBalanced.bestBat,
      report.bestTacticsByContext.deathVsDefending.bestBat,
    ]);
    expect(topBatChoices.size).toBeGreaterThanOrEqual(3);
  });

  test('7 tactical player traits trigger strictly in their matching match contexts', () => {
    const batTeam = buildBalancedSyntheticXI('TRA', 80);
    const bowlTeam = buildBalancedSyntheticXI('TRB', 80);

    // Striker has POWERPLAY_EXPERT + CHASE_MASTER + ANCHOR; Bowler has DEATH_OVERS_EXPERT + PARTNERSHIP_BREAKER + CLUTCH_PERFORMER
    batTeam.xi[0].traits = ['POWERPLAY_EXPERT', 'CHASE_MASTER', 'ANCHOR'];
    bowlTeam.xi[7].traits = ['DEATH_OVERS_EXPERT', 'PARTNERSHIP_BREAKER', 'CLUTCH_PERFORMER'];

    // 1. Innings 1 Powerplay Over 1: POWERPLAY_EXPERT + ANCHOR trigger, CHASE_MASTER / DEATH / CLUTCH / BREAKER stay dormant
    const st1 = createMatchSimulation({
      matchId: 'trait-ctx-1',
      seed: 'trait-seed-1',
      teamA: batTeam,
      teamB: bowlTeam,
      battingFirstCode: 'TRA',
      isPlayoff: false,
    });
    const over1 = simulateOverSegment(st1, {
      tactic: 'Drive',
      bowlerId: bowlTeam.xi[7].id,
      placement: 'Balanced',
    });
    const activeBall1 = over1.balls[0];
    expect(activeBall1.triggeredTraits).toContain('POWERPLAY_EXPERT');
    expect(activeBall1.triggeredTraits).toContain('ANCHOR');
    expect(activeBall1.triggeredTraits).not.toContain('CHASE_MASTER');
    expect(activeBall1.triggeredTraits).not.toContain('DEATH_OVERS_EXPERT');
    expect(activeBall1.triggeredTraits).not.toContain('CLUTCH_PERFORMER');

    // 2. Death Over 19 in Playoff 2nd Innings Chase with 40 partnership -> DEATH_OVERS_EXPERT + CHASE_MASTER + CLUTCH + PARTNERSHIP_BREAKER fire
    const st2 = createMatchSimulation({
      matchId: 'trait-ctx-2',
      seed: 'trait-seed-2',
      teamA: batTeam,
      teamB: bowlTeam,
      battingFirstCode: 'TRB',
      isPlayoff: true,
    });
    const { createInningsState } = require('./engine');
    st2.innings2 = createInningsState({
      inningsNumber: 2,
      isSuperOver: false,
      battingTeam: batTeam,
      bowlingTeam: bowlTeam,
      target: 185,
    });
    st2.phase = 'SECOND_INNINGS';
    st2.innings2!.legalBalls = 108; // Over 19 (Death)
    st2.innings2!.partnershipRuns = 42;
    const over19 = simulateOverSegment(st2, {
      tactic: 'Drive',
      bowlerId: bowlTeam.xi[7].id,
      placement: 'Balanced',
    });
    const deathBall = over19.balls[0];
    expect(deathBall.triggeredTraits).toContain('CHASE_MASTER');
    expect(deathBall.triggeredTraits).toContain('DEATH_OVERS_EXPERT');
    expect(deathBall.triggeredTraits).toContain('CLUTCH_PERFORMER');
    expect(deathBall.triggeredTraits).toContain('PARTNERSHIP_BREAKER');
    expect(deathBall.triggeredTraits).not.toContain('POWERPLAY_EXPERT');
  });
});
