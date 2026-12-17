import type { InningsState, OverSummary, PitchType } from '../simulation/types';

export const TOURNAMENT_MIN_SQUAD_SIZE = 11;
export const TOURNAMENT_XI_SIZE = 11;
export const TOURNAMENT_MAX_OVERSEAS_XI = 4;
export const TOURNAMENT_MIN_WK_XI = 1;

export type TournamentFormat = 'SERIES_BO3' | 'LEAGUE_FINAL' | 'IPL_LEAGUE_PLAYOFFS';

export type TournamentFixtureRound =
  | 'LEAGUE'
  | 'QUALIFIER_1'
  | 'ELIMINATOR'
  | 'QUALIFIER_2'
  | 'FINAL';

export type TournamentFixtureStatus =
  | 'SCHEDULED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'SKIPPED';

export interface InningsScoreSummary {
  runs: number;
  wickets: number;
  legalBalls: number;
  maxOvers: number;
  maxWickets: number;
  allOut: boolean;
}

export interface TournamentFixtureResult {
  winnerTeamCode: string | null;
  loserTeamCode: string | null;
  isTie: boolean;
  isSuperOverTieBreaker: boolean;
  marginText: string;
  playerOfMatchId: string | null;
  playerOfMatchName: string | null;
  teamAScore: InningsScoreSummary;
  teamBScore: InningsScoreSummary;
}

export interface MatchScorecardSnapshot {
  pitch: PitchType | null;
  dewSecondInnings: boolean;
  tossWinnerCode: string | null;
  tossDecision: 'BAT' | 'BOWL' | null;
  battingFirstCode: string;
  bowlingFirstCode: string;
  innings1: InningsState;
  innings2: InningsState;
  superOverCount: number;
  superOver1: InningsState | null;
  superOver2: InningsState | null;
  overSummaries: OverSummary[];
}

export interface TournamentFixture {
  matchId: string;
  matchNumber: number;
  roundNumber: number;
  round: TournamentFixtureRound;
  label: string;
  teamACode: string | null;
  teamBCode: string | null;
  status: TournamentFixtureStatus;
  result: TournamentFixtureResult | null;
  scorecard?: MatchScorecardSnapshot | null;
}

export interface TournamentStanding {
  rank: number;
  teamCode: string;
  played: number;
  won: number;
  lost: number;
  tied: number;
  points: number;
  runsFor: number;
  nrrBallsFor: number;
  runsAgainst: number;
  nrrBallsAgainst: number;
  nrr: number;
  qualified: boolean;
}

export interface TournamentState {
  tournamentId: string;
  format: TournamentFormat;
  phase: 'LEAGUE' | 'PLAYOFFS' | 'COMPLETED';
  teamCodes: string[];
  fixtures: TournamentFixture[];
  standings: TournamentStanding[];
  championTeamCode: string | null;
  runnerUpTeamCode: string | null;
}
