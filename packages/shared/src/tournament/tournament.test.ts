import {
  AuctionConfig,
  CANONICAL_PLAYERS,
  RoomState,
  TeamRoster,
  buildOptimalLegalXI,
  computeTournamentStandings,
  createTournamentState,
  evaluateTeamAuctionEligibilityWarning,
  evaluateTournamentRoomEligibility,
  extractMatchFixtureResult,
  generateRoundRobinPairs,
  getNextPlayableFixture,
  getNrrBalls,
  getRoundPlayableFixtures,
  isTournamentEligibleConfig,
  recordTournamentMatchResult,
  simulateFullMatch,
  validateMatchXI,
} from '../index';
import type { TournamentFixtureResult } from './types';

function makeConfig(overrides: Partial<AuctionConfig> = {}): AuctionConfig {
  return {
    startingPurseCr: 100,
    bidTimerSeconds: 15,
    minSquadSize: 18,
    maxSquadSize: 25,
    maxOverseas: 8,
    bidIncrementLakhs: 25,
    ...overrides,
  };
}

function makeFakeResult(
  winner: string,
  loser: string,
  runsWinner = 180,
  runsLoser = 160,
  ballsWinner = 120,
  ballsLoser = 120,
  loserAllOut = false
): TournamentFixtureResult {
  return {
    winnerTeamCode: winner,
    loserTeamCode: loser,
    isTie: false,
    isSuperOverTieBreaker: false,
    marginText: `${winner} won by ${runsWinner - runsLoser} runs`,
    playerOfMatchId: 'p1',
    playerOfMatchName: 'Player 1',
    teamAScore: {
      runs: runsWinner,
      wickets: 4,
      legalBalls: ballsWinner,
      maxOvers: 20,
      maxWickets: 10,
      allOut: false,
    },
    teamBScore: {
      runs: runsLoser,
      wickets: loserAllOut ? 10 : 7,
      legalBalls: ballsLoser,
      maxOvers: 20,
      maxWickets: 10,
      allOut: loserAllOut,
    },
  };
}

function makeFakeRoomState(params: {
  config?: Partial<AuctionConfig>;
  rosters: Record<string, typeof CANONICAL_PLAYERS>;
}): RoomState {
  const teamAssignments: Record<string, string> = {};
  const teamRosters: Record<string, TeamRoster> = {};
  let idx = 1;
  for (const [code, players] of Object.entries(params.rosters)) {
    teamAssignments[code] = `u${idx++}`;
    teamRosters[code] = {
      teamCode: code,
      purseRemainingLakhs: 1000,
      players: players.map((player) => ({ player, priceLakhs: 100 })),
    };
  }
  return {
    roomId: 'room-1',
    roomCode: 'XI-T001',
    phase: 'COMPLETED',
    hostId: 'u1',
    config: makeConfig(params.config),
    participants: {},
    teamAssignments,
    teamRosters,
    currentLotIndex: 0,
    soldLog: [],
  };
}

describe('Phase 5/6: Shared Tournament Rules, NRR Standings & Scheduler', () => {
  test('eligibility rejects Fast Blitz (<11 minSquadSize) and enforces >=1 WK without min batters/bowlers', () => {
    // 5-player Fast Blitz config is never eligible
    expect(isTournamentEligibleConfig(makeConfig({ minSquadSize: 5, maxSquadSize: 5 })).eligible).toBe(false);
    expect(isTournamentEligibleConfig(makeConfig({ minSquadSize: 10, maxSquadSize: 15 })).eligible).toBe(false);
    expect(isTournamentEligibleConfig(makeConfig({ minSquadSize: 11, maxSquadSize: 11 })).eligible).toBe(true);

    const keepers = CANONICAL_PLAYERS.filter((p) => !p.isOverseas && p.role === 'WICKET_KEEPER');
    const batters = CANONICAL_PLAYERS.filter((p) => !p.isOverseas && p.role === 'BATTER' && p.subRole !== 'WK');

    // Valid squads: 1 WK + 10 Batters (0 bowlers!) is legal when config minSquadSize >= 11
    const cskSquad = [keepers[0], ...batters.slice(0, 10)];
    const miSquad = [keepers[1], ...batters.slice(10, 20)];
    expect(validateMatchXI(cskSquad.map((p) => p.id), cskSquad).valid).toBe(true);

    // Room with Fast Blitz config rejected even if squads somehow had 11 players
    const blitzRoom = makeFakeRoomState({
      config: { minSquadSize: 5, maxSquadSize: 5, maxOverseas: 2 },
      rosters: { CSK: cskSquad, MI: miSquad },
    });
    expect(evaluateTournamentRoomEligibility(blitzRoom).eligible).toBe(false);

    // Room missing WK in one team rejects that team -> leaves only 1 eligible team -> tournament blocked
    const noWkSquad = batters.slice(0, 11);
    const missingWkRoom = makeFakeRoomState({
      config: { minSquadSize: 11, maxSquadSize: 18 },
      rosters: { CSK: cskSquad, MI: noWkSquad },
    });
    const eligMissingWk = evaluateTournamentRoomEligibility(missingWkRoom);
    expect(eligMissingWk.eligible).toBe(false);
    expect(eligMissingWk.eligibleTeams).toEqual(['CSK']);
    expect(eligMissingWk.ineligibleTeams[0].teamCode).toBe('MI');

    // Valid room with >= 11 squad config and >= 2 squads having >= 1 WK passes cleanly
    const validRoom = makeFakeRoomState({
      config: { minSquadSize: 11, maxSquadSize: 18 },
      rosters: { CSK: cskSquad, MI: miSquad },
    });
    const eligValid = evaluateTournamentRoomEligibility(validRoom);
    expect(eligValid.eligible).toBe(true);
    expect(eligValid.eligibleTeams).toEqual(['CSK', 'MI']);
  });

  test('generateRoundRobinPairs produces complete N*(N-1)/2 unique pairings', () => {
    for (const teams of [
      ['CSK', 'MI'],
      ['CSK', 'MI', 'RCB'],
      ['CSK', 'MI', 'RCB', 'KKR'],
      ['CSK', 'MI', 'RCB', 'KKR', 'RR', 'SRH', 'GT', 'LSG'],
    ]) {
      const pairs = generateRoundRobinPairs(teams);
      const expectedCount = (teams.length * (teams.length - 1)) / 2;
      expect(pairs).toHaveLength(expectedCount);
      const seen = new Set<string>();
      for (const [a, b] of pairs) {
        expect(a).not.toBe(b);
        const key = [a, b].sort().join(':');
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
    }
  });

  test('official NRR calculation uses 20.0 overs (120 balls) when a team is bowled out early', () => {
    const scoreAllOutIn15 = { runs: 120, wickets: 10, legalBalls: 90, maxOvers: 20, maxWickets: 10, allOut: true };
    const scoreChasedIn15 = { runs: 124, wickets: 2, legalBalls: 90, maxOvers: 20, maxWickets: 10, allOut: false };
    expect(getNrrBalls(scoreAllOutIn15)).toBe(120);
    expect(getNrrBalls(scoreChasedIn15)).toBe(90);

    const standings = computeTournamentStandings(
      ['CSK', 'MI'],
      [
        {
          matchId: 'm1',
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
            marginText: 'MI won by 8 wickets',
            playerOfMatchId: 'p1',
            playerOfMatchName: 'P1',
            teamAScore: scoreAllOutIn15,
            teamBScore: scoreChasedIn15,
          },
        },
      ],
      1
    );

    const mi = standings.find((s) => s.teamCode === 'MI')!;
    const csk = standings.find((s) => s.teamCode === 'CSK')!;
    // MI rateFor = 124/15 = 8.2667, rateAgainst = 120/20 = 6.0 -> NRR = +2.267
    expect(mi.nrr).toBeCloseTo(2.267, 3);
    expect(csk.nrr).toBeCloseTo(-2.267, 3);
  });

  test('SERIES_BO3 clinches 2-0 and marks game 3 SKIPPED', () => {
    let state = createTournamentState({ tournamentId: 't-bo3', teamCodes: ['CSK', 'MI'] });
    expect(state.format).toBe('SERIES_BO3');
    expect(state.fixtures).toHaveLength(3);

    const m1 = getNextPlayableFixture(state)!;
    state = recordTournamentMatchResult(state, m1.matchId, makeFakeResult('CSK', 'MI'));
    expect(state.phase).toBe('LEAGUE');

    const m2 = getNextPlayableFixture(state)!;
    state = recordTournamentMatchResult(state, m2.matchId, makeFakeResult('CSK', 'MI'));
    expect(state.phase).toBe('COMPLETED');
    expect(state.championTeamCode).toBe('CSK');
    expect(state.runnerUpTeamCode).toBe('MI');
    expect(state.fixtures[2].status).toBe('SKIPPED');
  });

  test('IPL_LEAGUE_PLAYOFFS schedules league -> Q1 & ELIM -> Q2 -> FINAL cleanly with real simulated matches', () => {
    const teams = ['CSK', 'MI', 'RCB', 'KKR'];
    let state = createTournamentState({ tournamentId: 't-ipl', teamCodes: teams });
    expect(state.format).toBe('IPL_LEAGUE_PLAYOFFS');
    // 6 league + 4 playoffs = 10 fixtures
    expect(state.fixtures).toHaveLength(10);

    const keepers = CANONICAL_PLAYERS.filter((p) => !p.isOverseas && p.role === 'WICKET_KEEPER');
    const pool = CANONICAL_PLAYERS.filter((p) => !p.isOverseas);
    const xiByTeam: Record<string, ReturnType<typeof buildOptimalLegalXI>> = {
      CSK: buildOptimalLegalXI([keepers[0], ...pool.slice(0, 15)]),
      MI: buildOptimalLegalXI([keepers[1], ...pool.slice(15, 30)]),
      RCB: buildOptimalLegalXI([keepers[2], ...pool.slice(30, 45)]),
      KKR: buildOptimalLegalXI([keepers[3], ...pool.slice(45, 60)]),
    };

    let guard = 0;
    while (state.phase !== 'COMPLETED') {
      guard++;
      if (guard > 20) throw new Error('Infinite tournament loop guard triggered');
      const next = getNextPlayableFixture(state);
      expect(next).not.toBeNull();
      const sim = simulateFullMatch({
        matchId: next!.matchId,
        seed: next!.matchId,
        isPlayoff: next!.round !== 'LEAGUE',
        teamA: { teamCode: next!.teamACode!, xi: xiByTeam[next!.teamACode!] },
        teamB: { teamCode: next!.teamBCode!, xi: xiByTeam[next!.teamBCode!] },
      });
      state = recordTournamentMatchResult(state, next!.matchId, extractMatchFixtureResult(sim));
    }

    expect(state.phase).toBe('COMPLETED');
    expect(state.championTeamCode).toBeTruthy();
    expect(state.runnerUpTeamCode).toBeTruthy();
    expect(state.championTeamCode).not.toBe(state.runnerUpTeamCode);
    expect(state.fixtures.every((f) => f.status === 'COMPLETED')).toBe(true);
    expect(state.standings.filter((s) => s.qualified)).toHaveLength(4);
  });

  test('parallel Berger rounds expose team-disjoint round matches and auction warnings flag missing WK / <7 domestic', () => {
    const tenTeams = ['CSK', 'MI', 'RCB', 'KKR', 'RR', 'SRH', 'GT', 'LSG', 'DC', 'PK'];
    const tState = createTournamentState({ tournamentId: 't-10', teamCodes: tenTeams });
    // 10 teams -> 9 league rounds x 5 parallel matches = 45 league + 4 playoffs = 49 fixtures
    expect(tState.fixtures).toHaveLength(49);

    const round1 = getRoundPlayableFixtures(tState);
    expect(round1).toHaveLength(5);
    const teamsInRound1 = new Set<string>();
    for (const fx of round1) {
      expect(fx.roundNumber).toBe(1);
      teamsInRound1.add(fx.teamACode!);
      teamsInRound1.add(fx.teamBCode!);
    }
    expect(teamsInRound1.size).toBe(10);

    // Auction warnings
    const stdCfg = makeConfig({ minSquadSize: 11, maxSquadSize: 12, maxOverseas: 8 });
    const pureBats = CANONICAL_PLAYERS.filter((p) => !p.isOverseas && p.role === 'BATTER' && p.subRole !== 'WK');
    const warnAlmostFull = evaluateTeamAuctionEligibilityWarning(pureBats.slice(0, 10), stdCfg);
    expect(warnAlmostFull.blocked).toBe(false);
    expect(warnAlmostFull.messages.length).toBeGreaterThan(0);

    const warnFullNoWk = evaluateTeamAuctionEligibilityWarning(pureBats.slice(0, 12), stdCfg);
    expect(warnFullNoWk.blocked).toBe(true);
    expect(warnFullNoWk.messages[0]).toContain('0 wicketkeepers');

    // Blitz config produces zero tournament warnings
    const blitzCfg = makeConfig({ minSquadSize: 5, maxSquadSize: 5, maxOverseas: 2 });
    expect(evaluateTeamAuctionEligibilityWarning(pureBats.slice(0, 5), blitzCfg)).toEqual({
      blocked: false,
      messages: [],
    });
  });
});
