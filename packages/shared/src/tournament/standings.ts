import { InningsState, MatchSimState } from '../simulation/types';
import {
  InningsScoreSummary,
  MatchScorecardSnapshot,
  TournamentFixture,
  TournamentFixtureResult,
  TournamentStanding,
} from './types';

function summarizeInnings(innings: InningsState): InningsScoreSummary {
  const allOut = innings.wickets >= innings.maxWickets;
  return {
    runs: innings.runs,
    wickets: innings.wickets,
    legalBalls: innings.legalBalls,
    maxOvers: innings.maxOvers,
    maxWickets: innings.maxWickets,
    allOut,
  };
}

/**
 * Official T20 NRR rule: if a side is bowled out, its innings consumes its full quota (e.g. 20 overs = 120 balls).
 */
export function getNrrBalls(score: InningsScoreSummary): number {
  return score.allOut ? score.maxOvers * 6 : score.legalBalls;
}

/**
 * Extracts a compact fixture summary from a finished MatchSimState.
 * Only regular-time innings1/innings2 count toward league NRR (Super Overs decide points only).
 */
export function extractMatchFixtureResult(sim: MatchSimState): TournamentFixtureResult {
  if (sim.phase !== 'COMPLETED' || !sim.result || !sim.innings2) {
    throw new Error(`Match ${sim.matchId} is not completed cleanly.`);
  }

  const teamABattedFirst = sim.battingFirstCode === sim.teamA.teamCode;
  const innA = teamABattedFirst ? sim.innings1 : sim.innings2;
  const innB = teamABattedFirst ? sim.innings2 : sim.innings1;

  return {
    winnerTeamCode: sim.result.winnerTeamCode,
    loserTeamCode: sim.result.loserTeamCode,
    isTie: sim.result.isTie,
    isSuperOverTieBreaker: sim.result.isSuperOverTieBreaker,
    marginText: sim.result.marginText,
    playerOfMatchId: sim.result.playerOfMatchId,
    playerOfMatchName: sim.result.playerOfMatchName,
    teamAScore: summarizeInnings(innA),
    teamBScore: summarizeInnings(innB),
  };
}

export function extractMatchScorecardSnapshot(
  sim: MatchSimState,
  toss?: { tossWinnerCode?: string | null; tossDecision?: 'BAT' | 'BOWL' | null }
): MatchScorecardSnapshot {
  if (sim.phase !== 'COMPLETED' || !sim.innings2) {
    throw new Error(`Match ${sim.matchId} is not completed cleanly.`);
  }
  const cloneInnings = (inn: InningsState): InningsState => ({
    ...inn,
    extras: { ...inn.extras },
    batters: { ...inn.batters },
    bowlers: { ...inn.bowlers },
    unusedBatterIds: [...inn.unusedBatterIds],
  });

  return {
    pitch: sim.pitch,
    dewSecondInnings: sim.dewSecondInnings,
    tossWinnerCode: toss?.tossWinnerCode ?? null,
    tossDecision: toss?.tossDecision ?? null,
    battingFirstCode: sim.battingFirstCode,
    bowlingFirstCode: sim.bowlingFirstCode,
    innings1: cloneInnings(sim.innings1),
    innings2: cloneInnings(sim.innings2),
    superOverCount: sim.superOverCount,
    superOver1: sim.superOver1 ? cloneInnings(sim.superOver1) : null,
    superOver2: sim.superOver2 ? cloneInnings(sim.superOver2) : null,
    overSummaries: [...sim.overSummaries],
  };
}

export function computeTournamentStandings(
  teamCodes: ReadonlyArray<string>,
  fixtures: ReadonlyArray<TournamentFixture>,
  playoffSlots = 4
): TournamentStanding[] {
  const table = new Map<string, TournamentStanding>();
  for (const code of teamCodes) {
    table.set(code, {
      rank: 0,
      teamCode: code,
      played: 0,
      won: 0,
      lost: 0,
      tied: 0,
      points: 0,
      runsFor: 0,
      nrrBallsFor: 0,
      runsAgainst: 0,
      nrrBallsAgainst: 0,
      nrr: 0,
      qualified: false,
    });
  }

  for (const fx of fixtures) {
    if (fx.round !== 'LEAGUE' || fx.status !== 'COMPLETED' || !fx.result || !fx.teamACode || !fx.teamBCode) {
      continue;
    }
    const rowA = table.get(fx.teamACode);
    const rowB = table.get(fx.teamBCode);
    if (!rowA || !rowB) continue;

    rowA.played += 1;
    rowB.played += 1;

    const aBallsFor = getNrrBalls(fx.result.teamAScore);
    const bBallsFor = getNrrBalls(fx.result.teamBScore);
    rowA.runsFor += fx.result.teamAScore.runs;
    rowA.nrrBallsFor += aBallsFor;
    rowA.runsAgainst += fx.result.teamBScore.runs;
    rowA.nrrBallsAgainst += bBallsFor;

    rowB.runsFor += fx.result.teamBScore.runs;
    rowB.nrrBallsFor += bBallsFor;
    rowB.runsAgainst += fx.result.teamAScore.runs;
    rowB.nrrBallsAgainst += aBallsFor;

    if (fx.result.winnerTeamCode === fx.teamACode) {
      rowA.won += 1;
      rowA.points += 2;
      rowB.lost += 1;
    } else if (fx.result.winnerTeamCode === fx.teamBCode) {
      rowB.won += 1;
      rowB.points += 2;
      rowA.lost += 1;
    } else {
      rowA.tied += 1;
      rowB.tied += 1;
      rowA.points += 1;
      rowB.points += 1;
    }
  }

  const list = Array.from(table.values()).map((row) => {
    const oversFor = row.nrrBallsFor / 6;
    const oversAgainst = row.nrrBallsAgainst / 6;
    const rateFor = oversFor > 0 ? row.runsFor / oversFor : 0;
    const rateAgainst = oversAgainst > 0 ? row.runsAgainst / oversAgainst : 0;
    return {
      ...row,
      nrr: Number((rateFor - rateAgainst).toFixed(3)),
    };
  });

  list.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.won !== a.won) return b.won - a.won;
    if (b.nrr !== a.nrr) return b.nrr - a.nrr;
    return a.teamCode.localeCompare(b.teamCode);
  });

  return list.map((row, idx) => ({
    ...row,
    rank: idx + 1,
    qualified: idx < playoffSlots,
  }));
}
