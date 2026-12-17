import { CANONICAL_PLAYERS } from '../index';
import { applyRoomServerEvent } from './roomEvents';
import { RoomState, ServerMessage } from './protocol';

describe('applyRoomServerEvent parity with snapshots', () => {
  test('event-only reducer matches full RoomState across lobby, bids, sold, unsold, set vote, and completion', () => {
    const p1 = CANONICAL_PLAYERS[0];
    const p2 = CANONICAL_PLAYERS[1];
    const p3 = CANONICAL_PLAYERS[2];

    const initial: RoomState = {
      roomId: 'room_1',
      roomCode: 'XI-EV01',
      phase: 'LOBBY',
      hostId: 'u1',
      config: {
        startingPurseCr: 100,
        bidTimerSeconds: 15,
        minSquadSize: 18,
        maxSquadSize: 25,
        maxOverseas: 8,
        bidIncrementLakhs: 20,
      },
      participants: {
        u1: {
          userId: 'u1',
          username: 'Host',
          role: 'HOST',
          teamCode: null,
          teamName: null,
          isHost: true,
          isReady: true,
          connected: true,
          joinedAt: 100,
        },
        u2: {
          userId: 'u2',
          username: 'Friend',
          role: 'PARTICIPANT',
          teamCode: null,
          teamName: null,
          isHost: false,
          isReady: false,
          connected: true,
          joinedAt: 200,
        },
      },
      teamAssignments: {},
      teamRosters: {
        CSK: { teamCode: 'CSK', purseRemainingLakhs: 10000, players: [] },
        MI: { teamCode: 'MI', purseRemainingLakhs: 10000, players: [] },
      },
      currentLotIndex: 0,
      isPaused: false,
      restoredPauseNotice: false,
      pausedRemainingMs: null,
      soldLog: [],
    };

    const events: ServerMessage[] = [
      { type: 'ROOM_STATE_SNAPSHOT', state: initial },
      { type: 'TEAM_CLAIMED', teamCode: 'CSK', userId: 'u1' },
      { type: 'TEAM_CLAIMED', teamCode: 'MI', userId: 'u2' },
      { type: 'AUCTION_STARTED' },
      {
        type: 'LOT_STARTED',
        lotIndex: 0,
        lotNumber: 1,
        totalLots: 182,
        lotIndexInSet: 1,
        totalLotsInSet: 16,
        playerId: p1.id,
        basePriceLakhs: p1.auction.basePriceLakhs,
        timerRemaining: 15,
        lotEndsAt: 1015000,
        upcomingSets: ['BAT', 'AR'],
        remainingSetCounts: { M: 15, BAT: 31 },
        queuedNextSet: null,
        isPaused: false,
        restoredPauseNotice: false,
        pausedRemainingMs: null,
      },
      {
        type: 'BID_UPDATE',
        lotNumber: 1,
        highestBidLakhs: 250,
        highestBidderId: 'u1',
        highestBidderTeam: 'CSK',
        highestBidderName: 'Host',
        timerRemaining: 15,
        lotEndsAt: 1020000,
        skipVotes: [],
      },
      {
        type: 'LOT_SOLD',
        lotNumber: 1,
        playerId: p1.id,
        winnerId: 'u1',
        winnerTeam: 'CSK',
        winnerName: 'Host',
        priceLakhs: 250,
        purseRemainingLakhs: 9750,
      },
      {
        type: 'LOT_STARTED',
        lotIndex: 1,
        lotNumber: 2,
        totalLots: 182,
        lotIndexInSet: 2,
        totalLotsInSet: 16,
        playerId: p2.id,
        basePriceLakhs: p2.auction.basePriceLakhs,
        timerRemaining: 15,
        lotEndsAt: 1038000,
        upcomingSets: ['BAT', 'AR'],
        remainingSetCounts: { M: 14, BAT: 31 },
        queuedNextSet: null,
        isPaused: false,
        restoredPauseNotice: false,
        pausedRemainingMs: null,
      },
      {
        type: 'BID_UPDATE',
        lotNumber: 2,
        highestBidLakhs: p2.auction.basePriceLakhs,
        highestBidderId: '',
        highestBidderTeam: null,
        highestBidderName: null,
        timerRemaining: 14,
        lotEndsAt: 1038000,
        skipVotes: ['u1'],
      },
      {
        type: 'LOT_UNSOLD',
        lotNumber: 2,
        playerId: p2.id,
        priceLakhs: p2.auction.basePriceLakhs,
      },
      {
        type: 'SET_VOTING_STATE',
        setVotingState: {
          currentSetFinished: 'M',
          timerRemaining: 10,
          votingEndsAt: 1050000,
          eligibleSets: ['BAT', 'AR'],
          votes: { u1: 'AR' },
          winningSet: null,
          hasMajority: false,
          status: 'VOTING',
        },
      },
      { type: 'NEXT_SET_QUEUED', setCode: 'BAT' },
      {
        type: 'LOT_STARTED',
        lotIndex: 2,
        lotNumber: 3,
        totalLots: 182,
        lotIndexInSet: 1,
        totalLotsInSet: 31,
        playerId: p3.id,
        basePriceLakhs: p3.auction.basePriceLakhs,
        timerRemaining: 15,
        lotEndsAt: 1065000,
        upcomingSets: ['AR'],
        remainingSetCounts: { BAT: 30, AR: 40 },
        queuedNextSet: null,
        isPaused: false,
        restoredPauseNotice: false,
        pausedRemainingMs: null,
      },
    ];

    let state: RoomState | null = null;
    for (const msg of events) {
      state = applyRoomServerEvent(state, msg);
    }

    expect(state?.teamRosters.CSK.purseRemainingLakhs).toBe(9750);
    expect(state?.teamRosters.CSK.players).toEqual([{ player: p1, priceLakhs: 250 }]);
    expect(state?.soldLog).toEqual([
      { player: p1, teamCode: 'CSK', priceLakhs: 250, status: 'SOLD' },
      { player: p2, teamCode: null, priceLakhs: p2.auction.basePriceLakhs, status: 'UNSOLD' },
    ]);
    expect(state?.currentLotIndex).toBe(2);
    expect(state?.currentLot?.player).toEqual(p3);
    expect(state?.setVotingState).toBeNull();
  });

  test('event-only reducer handles tournament lifecycle and slim MATCH_OVER_RESULT deltas', () => {
    const base: RoomState = {
      roomId: 'room_t',
      roomCode: 'XI-TRN1',
      phase: 'COMPLETED',
      hostId: 'u1',
      config: {
        startingPurseCr: 100,
        bidTimerSeconds: 15,
        minSquadSize: 11,
        maxSquadSize: 18,
        maxOverseas: 8,
        bidIncrementLakhs: 20,
      },
      participants: {},
      teamAssignments: { CSK: 'u1', MI: 'u2' },
      teamRosters: {
        CSK: { teamCode: 'CSK', purseRemainingLakhs: 1000, players: [] },
        MI: { teamCode: 'MI', purseRemainingLakhs: 1000, players: [] },
      },
      currentLotIndex: 11,
      soldLog: [],
    };

    const matchInit: any = {
      matchId: 't1-M1',
      roundNumber: 1,
      round: 'LEAGUE',
      label: 'Series Match 1',
      teamACode: 'CSK',
      teamBCode: 'MI',
      turnId: 0,
      turnState: 'XI_PREP',
      phase: 'XI_PREP',
      isPlayoff: false,
      pitch: null,
      dewSecondInnings: false,
      battingFirstCode: null,
      bowlingFirstCode: null,
      xiPrepEndsAt: 1060000,
      turnEndsAt: null,
      pausedRemainingMs: null,
      xiSubmitted: { teamA: false, teamB: false },
      submittedXIs: {},
      battingLocked: false,
      bowlingLocked: false,
      autoPlayVotes: [],
      innings1: null,
      innings2: null,
      superOverCount: 0,
      superOver1: null,
      superOver2: null,
      overSummaries: [],
      recentBalls: [],
      result: null,
    };

    let state = applyRoomServerEvent(base, { type: 'TEAM_XI_WARNING', teamCode: 'MI', blocked: false, messages: ['Need 1 WK'] });
    expect(state?.teamWarnings?.MI.messages).toEqual(['Need 1 WK']);

    state = applyRoomServerEvent(state, {
      type: 'TOURNAMENT_STARTED',
      tournament: {
        tournamentId: 't1',
        format: 'SERIES_BO3',
        phase: 'LEAGUE',
        teamCodes: ['CSK', 'MI'],
        fixtures: [
          {
            matchId: 't1-M1',
            matchNumber: 1,
            roundNumber: 1,
            round: 'LEAGUE',
            label: 'Series Match 1',
            teamACode: 'CSK',
            teamBCode: 'MI',
            status: 'IN_PROGRESS',
            result: null,
          },
        ],
        standings: [],
        championTeamCode: null,
        runnerUpTeamCode: null,
      },
      activeMatches: { 't1-M1': matchInit },
    });
    expect(state?.phase).toBe('TOURNAMENT');

    state = applyRoomServerEvent(state, {
      type: 'MATCH_XI_LOCKED',
      matchId: 't1-M1',
      turnId: 0,
      teamCode: 'CSK',
      xiSubmitted: { teamA: true, teamB: false },
    });
    expect(state?.activeMatches?.['t1-M1'].xiSubmitted).toEqual({ teamA: true, teamB: false });

    const inn1: any = {
      inningsNumber: 1,
      isSuperOver: false,
      battingTeamCode: 'CSK',
      bowlingTeamCode: 'MI',
      target: null,
      maxOvers: 20,
      maxWickets: 10,
      maxBowlerOvers: 4,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
      strikerId: 'p1',
      nonStrikerId: 'p2',
      activeBowlerId: null,
      lastOverBowlerId: null,
      currentOverLegalBalls: 0,
      currentOverRuns: 0,
      currentOverWickets: 0,
      currentOverExtras: 0,
      freeHitNextBall: false,
      consecutiveDots: 0,
      partnershipRuns: 0,
      partnershipBalls: 0,
      batters: { p1: { playerId: 'p1', name: 'P1', battingOrder: 1, runs: 0, balls: 0, fours: 0, sixes: 0, isOut: false } },
      bowlers: {},
      unusedBatterIds: ['p3'],
      completed: false,
    };

    state = applyRoomServerEvent(state, {
      type: 'MATCH_STARTED',
      matchId: 't1-M1',
      match: {
        ...matchInit,
        turnId: 1,
        turnState: 'OVER_LOCK',
        phase: 'FIRST_INNINGS',
        pitch: 'BALANCED',
        battingFirstCode: 'CSK',
        bowlingFirstCode: 'MI',
        xiPrepEndsAt: null,
        turnEndsAt: 1015000,
        xiSubmitted: { teamA: true, teamB: true },
        innings1: inn1,
      },
    });

    state = applyRoomServerEvent(state, {
      type: 'MATCH_OVER_RESULT',
      matchId: 't1-M1',
      resolvedTurnId: 1,
      nextTurnId: 2,
      turnState: 'OVER_LOCK',
      phase: 'FIRST_INNINGS',
      turnEndsAt: 1030000,
      revealEndsAt: 1006600,
      battingLocked: false,
      bowlingLocked: false,
      inningsDelta: {
        inningsKey: 'innings1',
        runs: 12,
        wickets: 0,
        legalBalls: 6,
        extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
        strikerId: 'p2',
        nonStrikerId: 'p1',
        activeBowlerId: null,
        lastOverBowlerId: 'b1',
        currentOverLegalBalls: 0,
        currentOverRuns: 0,
        currentOverWickets: 0,
        currentOverExtras: 0,
        freeHitNextBall: false,
        consecutiveDots: 1,
        partnershipRuns: 12,
        partnershipBalls: 6,
        updatedBatters: {
          p1: { playerId: 'p1', name: 'P1', battingOrder: 1, runs: 8, balls: 4, fours: 2, sixes: 0, isOut: false },
        },
        updatedBowlers: {
          b1: { playerId: 'b1', name: 'B1', bowlingKind: 'PACE', legalBalls: 6, runsConceded: 12, wickets: 0, maidens: 0, dots: 1, wides: 0, noBalls: 0, foursConceded: 2, sixesConceded: 0 },
        },
        unusedBatterIds: ['p3'],
        completed: false,
      },
      overSummary: null,
      balls: [],
    });

    const m = state?.activeMatches?.['t1-M1'];
    expect(m?.turnId).toBe(2);
    expect(m?.revealEndsAt).toBe(1006600);
    expect(m?.innings1?.runs).toBe(12);
    expect(m?.innings1?.batters.p1.runs).toBe(8);
    expect(m?.innings1?.bowlers.b1.runsConceded).toBe(12);

    state = applyRoomServerEvent(state, {
      type: 'TOURNAMENT_PAUSED',
      pausedRemainingByMatch: { 't1-M1': 19000 },
    });
    expect(state?.activeMatches?.['t1-M1'].revealEndsAt).toBeNull();

    state = applyRoomServerEvent(state, {
      type: 'TOURNAMENT_RESUMED',
      turnDeadlinesByMatch: { 't1-M1': { xiPrepEndsAt: null, turnEndsAt: 1035000, revealEndsAt: 1011000 } },
    });
    expect(state?.activeMatches?.['t1-M1'].revealEndsAt).toBe(1011000);
    expect(state?.activeMatches?.['t1-M1'].turnEndsAt).toBe(1035000);

    // Mid-over wicket preserves earlier balls of the same over across segments and updates revealBallCount
    state = applyRoomServerEvent(state, {
      type: 'MATCH_OVER_RESULT',
      matchId: 't1-M1',
      resolvedTurnId: 2,
      nextTurnId: 3,
      turnState: 'BATTER_LOCK',
      phase: 'FIRST_INNINGS',
      turnEndsAt: 1050000,
      revealEndsAt: 1042200,
      revealBallCount: 2,
      battingLocked: false,
      bowlingLocked: false,
      inningsDelta: {
        inningsKey: 'innings1',
        runs: 16,
        wickets: 1,
        legalBalls: 8,
        extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
        strikerId: null,
        nonStrikerId: 'p2',
        activeBowlerId: 'b2',
        lastOverBowlerId: 'b1',
        currentOverLegalBalls: 2,
        currentOverRuns: 4,
        currentOverWickets: 1,
        currentOverExtras: 0,
        freeHitNextBall: false,
        consecutiveDots: 1,
        partnershipRuns: 0,
        partnershipBalls: 0,
        updatedBatters: {},
        updatedBowlers: {},
        unusedBatterIds: ['p3'],
        completed: false,
      },
      overSummary: null,
      balls: [
        {
          seq: 7, innings: 1, isSuperOver: false, over: 2, ballInOver: 1,
          strikerId: 'p2', nonStrikerId: 'p1', bowlerId: 'b2',
          tactic: 'Drive', placement: 'Balanced', phase: 'POWERPLAY',
          runsBat: 4, runsExtra: 0, runsTotal: 4, extraType: 'NONE',
          isLegalDelivery: true, isFreeHit: false, isBoundary: true, isSix: false, isWicket: false,
          scoreAfter: 16, wicketsAfter: 0, legalBallsAfter: 7, eventKind: 'FOUR', commentary: 'Four',
        },
        {
          seq: 8, innings: 1, isSuperOver: false, over: 2, ballInOver: 2,
          strikerId: 'p2', nonStrikerId: 'p1', bowlerId: 'b2',
          tactic: 'Drive', placement: 'Balanced', phase: 'POWERPLAY',
          runsBat: 0, runsExtra: 0, runsTotal: 0, extraType: 'NONE',
          isLegalDelivery: true, isFreeHit: false, isBoundary: false, isSix: false, isWicket: true,
          dismissalType: 'BOWLED', dismissedBatterId: 'p2',
          scoreAfter: 16, wicketsAfter: 1, legalBallsAfter: 8, eventKind: 'WICKET_BOWLED', commentary: 'Bowled',
        },
      ],
    });
    state = applyRoomServerEvent(state, {
      type: 'MATCH_OVER_RESULT',
      matchId: 't1-M1',
      resolvedTurnId: 3,
      nextTurnId: 4,
      turnState: 'OVER_LOCK',
      phase: 'FIRST_INNINGS',
      turnEndsAt: 1065000,
      revealEndsAt: 1054400,
      revealBallCount: 1,
      battingLocked: false,
      bowlingLocked: false,
      inningsDelta: {
        inningsKey: 'innings1',
        runs: 17,
        wickets: 1,
        legalBalls: 9,
        extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
        strikerId: 'p1',
        nonStrikerId: 'p3',
        activeBowlerId: 'b2',
        lastOverBowlerId: 'b1',
        currentOverLegalBalls: 3,
        currentOverRuns: 5,
        currentOverWickets: 1,
        currentOverExtras: 0,
        freeHitNextBall: false,
        consecutiveDots: 0,
        partnershipRuns: 1,
        partnershipBalls: 1,
        updatedBatters: {},
        updatedBowlers: {},
        unusedBatterIds: [],
        completed: false,
      },
      overSummary: null,
      balls: [
        {
          seq: 9, innings: 1, isSuperOver: false, over: 2, ballInOver: 3,
          strikerId: 'p3', nonStrikerId: 'p1', bowlerId: 'b2',
          tactic: 'Drive', placement: 'Balanced', phase: 'POWERPLAY',
          runsBat: 1, runsExtra: 0, runsTotal: 1, extraType: 'NONE',
          isLegalDelivery: true, isFreeHit: false, isBoundary: false, isSix: false, isWicket: false,
          scoreAfter: 17, wicketsAfter: 1, legalBallsAfter: 9, eventKind: 'ONE', commentary: 'One',
        },
      ],
    });
    expect(state?.activeMatches?.['t1-M1'].recentBalls).toHaveLength(3);
    expect(state?.activeMatches?.['t1-M1'].recentBalls.map((b) => b.seq)).toEqual([7, 8, 9]);
    expect(state?.activeMatches?.['t1-M1'].revealBallCount).toBe(1);
  });

  test('applies UNSOLD_VOTING_STATE, MATCH_TOSS_READY, and preserves completed scorecard on fixture', () => {
    const base: RoomState = {
      roomId: 'room_2',
      roomCode: 'XI-EV02',
      phase: 'AUCTION',
      hostId: 'u1',
      config: {
        startingPurseCr: 100,
        bidTimerSeconds: 15,
        minSquadSize: 2,
        maxSquadSize: 3,
        maxOverseas: 2,
        bidIncrementLakhs: 20,
      },
      participants: {},
      teamAssignments: { CSK: 'u1', MI: 'u2' },
      teamRosters: {
        CSK: { teamCode: 'CSK', purseRemainingLakhs: 10000, players: [] },
        MI: { teamCode: 'MI', purseRemainingLakhs: 10000, players: [] },
      },
      currentLotIndex: 0,
      soldLog: [],
    };
    let state = applyRoomServerEvent(base, {
      type: 'UNSOLD_VOTING_STATE',
      unsoldVotingState: {
        timerRemaining: 10,
        votingEndsAt: 999999,
        unsoldCount: 4,
        underfilledTeams: [{ teamCode: 'CSK', count: 1, maxSquadSize: 3 }],
        votes: { u1: 'YES' },
        approved: false,
        hasMajority: false,
        status: 'VOTING',
      },
    });
    expect(state?.unsoldVotingState?.unsoldCount).toBe(4);
    expect(state?.unsoldVotingState?.votes.u1).toBe('YES');

    state = applyRoomServerEvent(state, {
      type: 'TOURNAMENT_STARTED',
      tournament: {
        tournamentId: 't2',
        format: 'SERIES_BO3',
        phase: 'LEAGUE',
        teamCodes: ['CSK', 'MI'],
        fixtures: [
          {
            matchId: 't2-M1',
            matchNumber: 1,
            roundNumber: 1,
            round: 'LEAGUE',
            label: 'Match 1',
            teamACode: 'CSK',
            teamBCode: 'MI',
            status: 'IN_PROGRESS',
            result: null,
          },
        ],
        standings: [],
        championTeamCode: null,
        runnerUpTeamCode: null,
      },
      activeMatches: {
        't2-M1': {
          matchId: 't2-M1',
          roundNumber: 1,
          round: 'LEAGUE',
          label: 'Match 1',
          teamACode: 'CSK',
          teamBCode: 'MI',
          turnId: 0,
          turnState: 'XI_PREP',
          phase: 'XI_PREP',
          isPlayoff: false,
          pitch: null,
          dewSecondInnings: false,
          tossWinnerCode: null,
          tossDecision: null,
          battingFirstCode: null,
          bowlingFirstCode: null,
          xiPrepEndsAt: 1000,
          turnEndsAt: null,
          pausedRemainingMs: null,
          xiSubmitted: { teamA: false, teamB: false },
          submittedXIs: {},
          battingLocked: false,
          bowlingLocked: false,
          autoPlayVotes: [],
          innings1: null,
          innings2: null,
          superOverCount: 0,
          superOver1: null,
          superOver2: null,
          overSummaries: [],
          recentBalls: [],
          result: null,
        },
      },
    });

    state = applyRoomServerEvent(state, {
      type: 'MATCH_TOSS_READY',
      matchId: 't2-M1',
      match: {
        ...state!.activeMatches!['t2-M1'],
        turnId: 1,
        turnState: 'TOSS',
        phase: 'TOSS',
        pitch: 'FLAT',
        dewSecondInnings: true,
        tossWinnerCode: 'MI',
        tossDecision: null,
        xiSubmitted: { teamA: true, teamB: true },
      },
    });
    expect(state?.activeMatches?.['t2-M1'].turnState).toBe('TOSS');
    expect(state?.activeMatches?.['t2-M1'].tossWinnerCode).toBe('MI');

    state = applyRoomServerEvent(state, {
      type: 'TOURNAMENT_MATCH_COMPLETED',
      matchId: 't2-M1',
      result: {
        winnerTeamCode: 'MI',
        loserTeamCode: 'CSK',
        isTie: false,
        isSuperOverTieBreaker: false,
        marginText: 'MI won by 5 wickets',
        playerOfMatchId: 'p1',
        playerOfMatchName: 'Player 1',
        teamAScore: { runs: 150, wickets: 7, legalBalls: 120, maxOvers: 20, maxWickets: 10, allOut: false },
        teamBScore: { runs: 151, wickets: 5, legalBalls: 112, maxOvers: 20, maxWickets: 10, allOut: false },
      },
      updatedFixtures: [
        {
          matchId: 't2-M1',
          matchNumber: 1,
          roundNumber: 1,
          round: 'LEAGUE',
          label: 'Match 1',
          teamACode: 'CSK',
          teamBCode: 'MI',
          status: 'COMPLETED',
          result: {
            winnerTeamCode: 'MI',
            loserTeamCode: 'CSK',
            isTie: false,
            isSuperOverTieBreaker: false,
            marginText: 'MI won by 5 wickets',
            playerOfMatchId: 'p1',
            playerOfMatchName: 'Player 1',
            teamAScore: { runs: 150, wickets: 7, legalBalls: 120, maxOvers: 20, maxWickets: 10, allOut: false },
            teamBScore: { runs: 151, wickets: 5, legalBalls: 112, maxOvers: 20, maxWickets: 10, allOut: false },
          },
          scorecard: {
            pitch: 'FLAT',
            dewSecondInnings: true,
            tossWinnerCode: 'MI',
            tossDecision: 'BOWL',
            battingFirstCode: 'CSK',
            bowlingFirstCode: 'MI',
            innings1: {
              inningsNumber: 1,
              isSuperOver: false,
              battingTeamCode: 'CSK',
              bowlingTeamCode: 'MI',
              target: null,
              maxOvers: 20,
              maxWickets: 10,
              maxBowlerOvers: 4,
              runs: 150,
              wickets: 7,
              legalBalls: 120,
              extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
              strikerId: null,
              nonStrikerId: null,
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
              batters: {},
              bowlers: {},
              unusedBatterIds: [],
              completed: true,
            },
            innings2: {
              inningsNumber: 2,
              isSuperOver: false,
              battingTeamCode: 'MI',
              bowlingTeamCode: 'CSK',
              target: 151,
              maxOvers: 20,
              maxWickets: 10,
              maxBowlerOvers: 4,
              runs: 151,
              wickets: 5,
              legalBalls: 112,
              extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
              strikerId: null,
              nonStrikerId: null,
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
              batters: {},
              bowlers: {},
              unusedBatterIds: [],
              completed: true,
            },
            superOverCount: 0,
            superOver1: null,
            superOver2: null,
            overSummaries: [],
          },
        },
      ],
      standings: [],
      phase: 'LEAGUE',
      championTeamCode: null,
      runnerUpTeamCode: null,
      autoPlayed: false,
    });

    expect(state?.activeMatches?.['t2-M1']).toBeUndefined();
    const completedFx = state?.tournament?.fixtures.find((f) => f.matchId === 't2-M1');
    expect(completedFx?.status).toBe('COMPLETED');
    expect(completedFx?.scorecard?.tossWinnerCode).toBe('MI');
    expect(completedFx?.scorecard?.innings2?.runs).toBe(151);
  });
});
