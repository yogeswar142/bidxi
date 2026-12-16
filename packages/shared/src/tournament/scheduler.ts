import { computeTournamentStandings } from './standings';
import {
  TournamentFixture,
  TournamentFixtureResult,
  TournamentFormat,
  TournamentState,
} from './types';

function resolveFormat(teamCount: number): TournamentFormat {
  if (teamCount === 2) return 'SERIES_BO3';
  if (teamCount === 3) return 'LEAGUE_FINAL';
  return 'IPL_LEAGUE_PLAYOFFS';
}

function getPlayoffQualifyCount(format: TournamentFormat): number {
  if (format === 'SERIES_BO3') return 1;
  if (format === 'LEAGUE_FINAL') return 2;
  return 4;
}

/**
 * Generates a balanced single round-robin match pairing using the circle method
 * so consecutive fixtures rotate teams cleanly.
 */
export function generateRoundRobinPairs(teamCodes: ReadonlyArray<string>): Array<[string, string]> {
  const list: Array<string | null> = [...teamCodes];
  if (list.length % 2 === 1) list.push(null);

  const n = list.length;
  const pairs: Array<[string, string]> = [];
  const fixed = list[0];
  let rotating = list.slice(1);

  for (let round = 0; round < n - 1; round++) {
    const circle = [fixed, ...rotating];
    for (let i = 0; i < n / 2; i++) {
      const a = circle[i];
      const b = circle[n - 1 - i];
      if (a !== null && b !== null) {
        pairs.push(round % 2 === 0 ? [a, b] : [b, a]);
      }
    }
    rotating = [rotating[rotating.length - 1], ...rotating.slice(0, rotating.length - 1)];
  }

  return pairs;
}

export function createTournamentState(params: {
  tournamentId: string;
  teamCodes: ReadonlyArray<string>;
}): TournamentState {
  const uniqueTeams = Array.from(new Set(params.teamCodes));
  if (uniqueTeams.length < 2) {
    throw new Error(`Tournament requires at least 2 teams (got ${uniqueTeams.length}).`);
  }

  const format = resolveFormat(uniqueTeams.length);
  const fixtures: TournamentFixture[] = [];
  let matchNum = 1;

  if (format === 'SERIES_BO3') {
    const [a, b] = uniqueTeams;
    for (let game = 1; game <= 3; game++) {
      fixtures.push({
        matchId: `${params.tournamentId}-M${matchNum}`,
        matchNumber: matchNum,
        round: 'LEAGUE',
        label: `Series Match ${game}`,
        teamACode: game % 2 === 1 ? a : b,
        teamBCode: game % 2 === 1 ? b : a,
        status: 'SCHEDULED',
        result: null,
      });
      matchNum++;
    }
  } else {
    const pairs = generateRoundRobinPairs(uniqueTeams);
    for (const [teamACode, teamBCode] of pairs) {
      fixtures.push({
        matchId: `${params.tournamentId}-M${matchNum}`,
        matchNumber: matchNum,
        round: 'LEAGUE',
        label: `Match ${matchNum}`,
        teamACode,
        teamBCode,
        status: 'SCHEDULED',
        result: null,
      });
      matchNum++;
    }

    if (format === 'LEAGUE_FINAL') {
      fixtures.push({
        matchId: `${params.tournamentId}-FINAL`,
        matchNumber: matchNum,
        round: 'FINAL',
        label: 'Final',
        teamACode: null,
        teamBCode: null,
        status: 'SCHEDULED',
        result: null,
      });
    } else {
      fixtures.push(
        {
          matchId: `${params.tournamentId}-Q1`,
          matchNumber: matchNum++,
          round: 'QUALIFIER_1',
          label: 'Qualifier 1',
          teamACode: null,
          teamBCode: null,
          status: 'SCHEDULED',
          result: null,
        },
        {
          matchId: `${params.tournamentId}-ELIM`,
          matchNumber: matchNum++,
          round: 'ELIMINATOR',
          label: 'Eliminator',
          teamACode: null,
          teamBCode: null,
          status: 'SCHEDULED',
          result: null,
        },
        {
          matchId: `${params.tournamentId}-Q2`,
          matchNumber: matchNum++,
          round: 'QUALIFIER_2',
          label: 'Qualifier 2',
          teamACode: null,
          teamBCode: null,
          status: 'SCHEDULED',
          result: null,
        },
        {
          matchId: `${params.tournamentId}-FINAL`,
          matchNumber: matchNum,
          round: 'FINAL',
          label: 'Final',
          teamACode: null,
          teamBCode: null,
          status: 'SCHEDULED',
          result: null,
        }
      );
    }
  }

  return {
    tournamentId: params.tournamentId,
    format,
    phase: 'LEAGUE',
    teamCodes: uniqueTeams,
    fixtures,
    standings: computeTournamentStandings(uniqueTeams, fixtures, getPlayoffQualifyCount(format)),
    championTeamCode: null,
    runnerUpTeamCode: null,
  };
}

function getOtherTeam(fx: TournamentFixture, teamCode: string | null): string | null {
  if (!teamCode) return null;
  if (fx.teamACode === teamCode) return fx.teamBCode;
  if (fx.teamBCode === teamCode) return fx.teamACode;
  return null;
}

export function getNextPlayableFixture(state: TournamentState): TournamentFixture | null {
  return (
    state.fixtures.find(
      (f) => (f.status === 'IN_PROGRESS' || f.status === 'SCHEDULED') && f.teamACode !== null && f.teamBCode !== null
    ) ?? null
  );
}

/**
 * Records a completed fixture result, updates standings/NRR, and advances playoff/series progression.
 */
export function recordTournamentMatchResult(
  state: TournamentState,
  matchId: string,
  result: TournamentFixtureResult
): TournamentState {
  const target = state.fixtures.find((f) => f.matchId === matchId);
  if (!target) {
    throw new Error(`Unknown tournament fixture: ${matchId}`);
  }
  if (target.status === 'COMPLETED' || target.status === 'SKIPPED') {
    throw new Error(`Fixture ${matchId} is already finalized (${target.status}).`);
  }

  let fixtures: TournamentFixture[] = state.fixtures.map((f) =>
    f.matchId === matchId ? { ...f, status: 'COMPLETED', result } : { ...f }
  );

  const standings = computeTournamentStandings(
    state.teamCodes,
    fixtures,
    getPlayoffQualifyCount(state.format)
  );

  let phase: TournamentState['phase'] = state.phase;
  let championTeamCode = state.championTeamCode;
  let runnerUpTeamCode = state.runnerUpTeamCode;

  if (state.format === 'SERIES_BO3') {
    const leader = standings[0];
    const allDone = fixtures.every((f) => f.status === 'COMPLETED');
    if (leader.won >= 2) {
      fixtures = fixtures.map((f) =>
        f.status === 'SCHEDULED' ? { ...f, status: 'SKIPPED' } : f
      );
      phase = 'COMPLETED';
      championTeamCode = leader.teamCode;
      runnerUpTeamCode = standings[1]?.teamCode ?? null;
    } else if (allDone) {
      phase = 'COMPLETED';
      championTeamCode = leader.teamCode;
      runnerUpTeamCode = standings[1]?.teamCode ?? null;
    }
  } else {
    const leagueDone = fixtures.filter((f) => f.round === 'LEAGUE').every((f) => f.status === 'COMPLETED');

    if (leagueDone && phase === 'LEAGUE') {
      phase = 'PLAYOFFS';
      if (state.format === 'LEAGUE_FINAL') {
        const finalFx = fixtures.find((f) => f.round === 'FINAL');
        if (finalFx) {
          finalFx.teamACode = standings[0]?.teamCode ?? null;
          finalFx.teamBCode = standings[1]?.teamCode ?? null;
        }
      } else {
        const q1 = fixtures.find((f) => f.round === 'QUALIFIER_1');
        const elim = fixtures.find((f) => f.round === 'ELIMINATOR');
        if (q1) {
          q1.teamACode = standings[0]?.teamCode ?? null;
          q1.teamBCode = standings[1]?.teamCode ?? null;
        }
        if (elim) {
          elim.teamACode = standings[2]?.teamCode ?? null;
          elim.teamBCode = standings[3]?.teamCode ?? null;
        }
      }
    }

    if (state.format === 'IPL_LEAGUE_PLAYOFFS') {
      const q1 = fixtures.find((f) => f.round === 'QUALIFIER_1');
      const elim = fixtures.find((f) => f.round === 'ELIMINATOR');
      const q2 = fixtures.find((f) => f.round === 'QUALIFIER_2');
      const finalFx = fixtures.find((f) => f.round === 'FINAL');

      if (q1?.status === 'COMPLETED' && q1.result) {
        const q1Winner = q1.result.winnerTeamCode ?? q1.teamACode;
        const q1Loser = q1.result.loserTeamCode ?? getOtherTeam(q1, q1Winner);
        if (finalFx && !finalFx.teamACode) finalFx.teamACode = q1Winner;
        if (q2 && !q2.teamACode) q2.teamACode = q1Loser;
      }

      if (elim?.status === 'COMPLETED' && elim.result) {
        const elimWinner = elim.result.winnerTeamCode ?? elim.teamACode;
        if (q2 && !q2.teamBCode) q2.teamBCode = elimWinner;
      }

      if (q2?.status === 'COMPLETED' && q2.result) {
        const q2Winner = q2.result.winnerTeamCode ?? q2.teamACode;
        if (finalFx && !finalFx.teamBCode) finalFx.teamBCode = q2Winner;
      }
    }

    const finalFx = fixtures.find((f) => f.round === 'FINAL');
    if (finalFx?.status === 'COMPLETED' && finalFx.result) {
      phase = 'COMPLETED';
      championTeamCode = finalFx.result.winnerTeamCode ?? finalFx.teamACode;
      runnerUpTeamCode = finalFx.result.loserTeamCode ?? getOtherTeam(finalFx, championTeamCode);
    }
  }

  return {
    ...state,
    phase,
    fixtures,
    standings,
    championTeamCode,
    runnerUpTeamCode,
  };
}
