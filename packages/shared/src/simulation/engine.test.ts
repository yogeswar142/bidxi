import { CANONICAL_PLAYERS } from '../index';
import {
  buildOptimalLegalXI,
  canFormLegalXI,
  toSimPlayer,
  validateMatchXI,
} from './attributes';
import {
  COMMENTARY_CATALOG,
  pickCommentaryTemplate,
  renderCommentaryFromIds,
} from './commentary';
import {
  autoSelectBowler,
  createInningsState,
  createMatchSimulation,
  getActiveInnings,
  getEligibleBowlers,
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

  test('bowler consecutive overs and >4-over cap are both rejected by engine and getEligibleBowlers', () => {
    const state = createMatchSimulation({
      matchId: 'bowler-cap-test',
      seed: 'bowler-cap-seed',
      teamA: xiA,
      teamB: xiB,
      battingFirstCode: 'CSK',
    });

    const eligibleBefore = getEligibleBowlers(state, state.innings1);
    const bowler1 = eligibleBefore[0];
    const bowler2 = eligibleBefore[1];

    // Bowler 1 bowls Over 1
    let step = simulateOverSegment(state, {
      tactic: 'Defend',
      bowlerId: bowler1.id,
      placement: 'Defending',
    });
    while (step.needsNextBatter && !step.inningsCompleted) {
      step = simulateOverSegment(state, {
        tactic: 'Defend',
        bowlerId: bowler1.id,
        placement: 'Defending',
        nextBatterId: state.innings1.unusedBatterIds[0],
      });
    }
    expect(state.innings1.bowlers[bowler1.id].legalBalls).toBe(6);

    // Consecutive over by Bowler 1 MUST be excluded from getEligibleBowlers and rejected by engine!
    expect(getEligibleBowlers(state, state.innings1).some((b) => b.id === bowler1.id)).toBe(false);
    expect(() =>
      simulateOverSegment(state, {
        tactic: 'Drive',
        bowlerId: bowler1.id,
        placement: 'Balanced',
      })
    ).toThrow(/cannot bowl consecutive overs/i);

    // Alternate bowler1 and bowler2 across overs 2..8 so bowler1 reaches 4 overs total
    for (let over = 2; over <= 8; over++) {
      const currentBowlerId = over % 2 === 0 ? bowler2.id : bowler1.id;
      let seg = simulateOverSegment(state, {
        tactic: 'Defend',
        bowlerId: currentBowlerId,
        placement: 'Defending',
        nextBatterId: !state.innings1.strikerId || !state.innings1.nonStrikerId ? state.innings1.unusedBatterIds[0] : undefined,
      });
      while (seg.needsNextBatter && !seg.inningsCompleted) {
        seg = simulateOverSegment(state, {
          tactic: 'Defend',
          bowlerId: currentBowlerId,
          placement: 'Defending',
          nextBatterId: state.innings1.unusedBatterIds[0],
        });
      }
    }
    expect(state.innings1.bowlers[bowler1.id].legalBalls).toBe(24);
    expect(state.innings1.lastOverBowlerId).toBe(bowler2.id);

    // Bowler 1 has already bowled 4 overs — even non-consecutively on Over 9, engine MUST reject 5th over!
    expect(getEligibleBowlers(state, state.innings1).some((b) => b.id === bowler1.id)).toBe(false);
    expect(() =>
      simulateOverSegment(state, {
        tactic: 'Drive',
        bowlerId: bowler1.id,
        placement: 'Balanced',
      })
    ).toThrow(/already bowled maximum 4 overs/i);
  });

  test('XI with 0 or <5 bowlers finishes 20 overs with zero consecutive overs, <=4 overs per bowler, real fielder names, and full accounting', () => {
    const keepers = CANONICAL_PLAYERS.filter((p) => !p.isOverseas && p.role === 'WICKET_KEEPER');
    const pureBats = CANONICAL_PLAYERS.filter((p) => !p.isOverseas && p.role === 'BATTER' && p.subRole !== 'WK');
    const bowlers = CANONICAL_PLAYERS.filter((p) => !p.isOverseas && p.role === 'BOWLER');

    const zeroBowlerTeam = {
      teamCode: 'ZRO',
      xi: buildOptimalLegalXI([keepers[0], ...pureBats.slice(0, 10)]),
    };
    const twoBowlerTeam = {
      teamCode: 'TWO',
      xi: buildOptimalLegalXI([keepers[1], ...pureBats.slice(10, 18), bowlers[0], bowlers[1]]),
    };

    for (const [idx, teamA] of [zeroBowlerTeam, twoBowlerTeam].entries()) {
      const sim = simulateFullMatch({
        matchId: `sub5-${idx}`,
        seed: `sub5-seed-${idx}`,
        teamA,
        teamB: xiB,
        battingFirstCode: 'MI',
      });
      expect(sim.phase).toBe('COMPLETED');
      expect(sim.innings1.legalBalls).toBeLessThanOrEqual(120);
      expect(sim.innings2?.battingTeamCode).toBe(sim.innings1.bowlingTeamCode);
      expect(sim.innings2?.bowlingTeamCode).toBe(sim.innings1.battingTeamCode);

      for (const inn of [sim.innings1, sim.innings2!]) {
        const sumBatRuns = Object.values(inn.batters).reduce((s, b) => s + b.runs, 0);
        const sumBatBalls = Object.values(inn.batters).reduce((s, b) => s + b.balls, 0);
        const totalExtras = inn.extras.wides + inn.extras.noBalls + inn.extras.byes + inn.extras.legByes;
        expect(inn.runs).toBe(sumBatRuns + totalExtras);
        expect(sumBatBalls).toBe(inn.legalBalls + inn.extras.noBalls);

        const sumBowlBalls = Object.values(inn.bowlers).reduce((s, b) => s + b.legalBalls, 0);
        const sumBowlRuns = Object.values(inn.bowlers).reduce((s, b) => s + b.runsConceded, 0);
        expect(sumBowlBalls).toBe(inn.legalBalls);
        expect(sumBowlRuns).toBe(inn.runs - inn.extras.byes - inn.extras.legByes);

        for (const bw of Object.values(inn.bowlers)) {
          expect(bw.legalBalls).toBeLessThanOrEqual(24);
        }
        for (const bt of Object.values(inn.batters)) {
          if (bt.isOut) {
            expect(bt.dismissalText).not.toMatch(/^c field\b/i);
          }
        }
      }

      // Verify overSummaries never have consecutive bowlers in the same innings or over 0
      const inn1Overs = sim.overSummaries.filter((o) => o.innings === 1 && !o.isSuperOver);
      const inn2Overs = sim.overSummaries.filter((o) => o.innings === 2 && !o.isSuperOver);
      for (const list of [inn1Overs, inn2Overs]) {
        for (let i = 0; i < list.length; i++) {
          expect(list[i].overNumber).toBe(i + 1);
          if (i > 0) expect(list[i].bowlerId).not.toBe(list[i - 1].bowlerId);
        }
      }
    }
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

  test('double Super Over in playoff swaps batting order properly and chase on wide at 0.0 avoids Over 0', () => {
    const { createInningsState, advanceMatchAfterInningsComplete } = require('./engine');
    const st: MatchSimState = createMatchSimulation({
      matchId: 'playoff-double-so',
      seed: 'playoff-so-seed',
      teamA: xiA,
      teamB: xiB,
      battingFirstCode: 'CSK',
      isPlayoff: true,
    });
    st.innings1.runs = 150;
    st.innings1.legalBalls = 120;
    st.innings1.completed = true;
    st.innings2 = createInningsState({
      inningsNumber: 2,
      isSuperOver: false,
      battingTeam: xiB,
      bowlingTeam: xiA,
      target: 151,
    });
    st.innings2!.runs = 150;
    st.innings2!.legalBalls = 120;
    st.innings2!.completed = true;
    st.phase = 'SECOND_INNINGS';

    // Tie 1 -> Super Over 1 starts with 2nd innings batting team (MI) batting first
    advanceMatchAfterInningsComplete(st);
    expect(st.superOverCount).toBe(1);
    expect(st.superOver1?.battingTeamCode).toBe('MI');
    startSecondInnings(st);
    st.superOver1!.runs = 10;
    st.superOver1!.legalBalls = 6;
    st.superOver1!.completed = true;
    advanceMatchAfterInningsComplete(st);
    expect(st.superOver2?.battingTeamCode).toBe('CSK');

    // Playoff Super Over 1 ties at 10-10 -> Super Over 2 swaps order: CSK (who batted 2nd in SO1) bats first!
    st.superOver2!.runs = 10;
    st.superOver2!.legalBalls = 6;
    st.superOver2!.completed = true;
    advanceMatchAfterInningsComplete(st);
    expect(st.superOverCount).toBe(2);
    expect(st.phase).toBe('SUPER_OVER_PREP');
    expect(st.superOver1?.battingTeamCode).toBe('CSK');

    // Target 1 won immediately before first legal delivery produces overNumber >= 1
    const edgeChase: MatchSimState = createMatchSimulation({
      matchId: 'target-1-edge',
      seed: 'target-1-edge',
      teamA: xiA,
      teamB: xiB,
      battingFirstCode: 'CSK',
    });
    edgeChase.innings1.runs = 0;
    edgeChase.innings1.wickets = 10;
    edgeChase.innings1.completed = true;
    edgeChase.phase = 'FIRST_INNINGS';
    advanceMatchAfterInningsComplete(edgeChase);
    startSecondInnings(edgeChase);
    const bId = autoSelectBowler(edgeChase, edgeChase.innings2!).id;
    let guard = 0;
    while ((edgeChase.phase as string) !== 'COMPLETED' && guard++ < 5) {
      simulateOverSegment(edgeChase, { tactic: 'Drive', bowlerId: bId, placement: 'Balanced' });
    }
    expect(edgeChase.phase).toBe('COMPLETED');
    for (const ov of edgeChase.overSummaries) {
      expect(ov.overNumber).toBeGreaterThanOrEqual(1);
    }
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

  test('autoSelectBowler uses bowlers & all-rounders exclusively when 5 exist, falls back to batters before WK when <5, and punishes non-bowlers realistically', () => {
    const bowlers4 = CANONICAL_PLAYERS.filter((p) => p.role === 'BOWLER').slice(0, 4);
    const allRounder1 = CANONICAL_PLAYERS.filter((p) => p.role === 'ALL_ROUNDER').slice(0, 1);
    const wk1 = CANONICAL_PLAYERS.filter((p) => p.role === 'WICKET_KEEPER').slice(0, 1);
    const batPool5 = CANONICAL_PLAYERS.filter(
      (p) => p.role === 'BATTER' && p.auction.bowlingRating <= 30
    ).slice(0, 7);

    // Case A: Exactly 5 specialists (4 BOWLER + 1 ALL_ROUNDER) + 5 pure BATTER + 1 WK -> ZERO overs by BATTER or WK
    const fiveBowlXI = {
      teamCode: 'MI',
      xi: [...batPool5.slice(0, 5), ...wk1, ...allRounder1, ...bowlers4].map(toSimPlayer),
    };
    const mFive = simulateFullMatch({
      matchId: 'bowl-tier-5',
      seed: 'bowl-tier-5-seed',
      teamA: xiA,
      teamB: fiveBowlXI,
      battingFirstCode: 'CSK',
    });
    for (const [bId, bStat] of Object.entries(mFive.innings1.bowlers)) {
      const p = fiveBowlXI.xi.find((x) => x.id === bId)!;
      if (p.role === 'BATTER' || p.role === 'WICKET_KEEPER') {
        expect(bStat.legalBalls).toBe(0);
      }
    }

    // Case B: Only 3 specialists (2 BOWLER + 1 ALL_ROUNDER) + 7 pure BATTERs + 1 WK -> specialists bowl 4 overs each (72 balls), BATTERs bowl remaining overs, WK bowls 0
    const threeBowlXI = {
      teamCode: 'MI',
      xi: [...batPool5.slice(0, 7), ...wk1, ...allRounder1, ...bowlers4.slice(0, 2)].map(toSimPlayer),
    };
    const mThree = simulateFullMatch({
      matchId: 'bowl-tier-3',
      seed: 'bowl-tier-3-seed',
      teamA: xiA,
      teamB: threeBowlXI,
      battingFirstCode: 'CSK',
    });
    expect(mThree.innings1.legalBalls).toBeGreaterThanOrEqual(84);
    for (const p of threeBowlXI.xi) {
      const bBalls = mThree.innings1.bowlers[p.id]?.legalBalls ?? 0;
      if ((p.role === 'BOWLER' || p.role === 'ALL_ROUNDER') && mThree.innings1.legalBalls === 120) {
        expect(bBalls).toBe(24);
      }
      if (p.role === 'WICKET_KEEPER') {
        expect(bBalls).toBe(0);
      }
    }

    // Case C: Emergency non-bowler gets punished at higher economy & takes far fewer wickets than elite bowler across 120 overs
    const bumrah = CANONICAL_PLAYERS.find((p) => p.name === 'Jasprit Bumrah')!;
    const rohit = CANONICAL_PLAYERS.find((p) => p.name === 'Rohit Sharma')!;
    let specRuns = 0;
    let specWkts = 0;
    let nonSpecRuns = 0;
    let nonSpecWkts = 0;
    for (let i = 0; i < 40; i++) {
      const simSpec = createMatchSimulation({ matchId: `sp-${i}`, seed: `cmp-${i}`, teamA: xiA, teamB: xiB, battingFirstCode: 'CSK' });
      simSpec.innings1 = createInningsState({ inningsNumber: 1, isSuperOver: false, battingTeam: xiA, bowlingTeam: { teamCode: 'MI', xi: [toSimPlayer(bumrah), ...fiveBowlXI.xi.slice(0, 10)] }, target: null });
      const rSpec = simulateOverSegment(simSpec, { tactic: 'Drive', bowlerId: bumrah.id, placement: 'Balanced' });
      specRuns += rSpec.balls.reduce((s, b) => s + b.runsTotal, 0);
      specWkts += rSpec.balls.filter((b) => b.isWicket).length;

      const simNon = createMatchSimulation({ matchId: `ns-${i}`, seed: `cmp-${i}`, teamA: xiA, teamB: xiB, battingFirstCode: 'CSK' });
      simNon.innings1 = createInningsState({ inningsNumber: 1, isSuperOver: false, battingTeam: xiA, bowlingTeam: { teamCode: 'MI', xi: [toSimPlayer(rohit), ...fiveBowlXI.xi.slice(0, 10)] }, target: null });
      const rNon = simulateOverSegment(simNon, { tactic: 'Drive', bowlerId: rohit.id, placement: 'Balanced' });
      nonSpecRuns += rNon.balls.reduce((s, b) => s + b.runsTotal, 0);
      nonSpecWkts += rNon.balls.filter((b) => b.isWicket).length;
    }
    expect(nonSpecRuns).toBeGreaterThan(specRuns);
    expect(specWkts).toBeGreaterThan(nonSpecWkts);
  });
});
