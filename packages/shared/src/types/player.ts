/**
 * Canonical Player and Game-Data Types
 *
 * Designed for the IPL Mock Auction and tactical match simulation.
 * Preserves separation between factual source statistics and derived balancing metrics.
 */

export type PlayerRole = 'BATTER' | 'BOWLER' | 'ALL_ROUNDER' | 'WICKET_KEEPER';

export type SubRole = 'BAT' | 'WK' | 'AR' | 'FAST' | 'SPIN';

export type CappedStatus = 'CAPPED' | 'UNCAPPED';

export type BattingStyle = 'RIGHT_HAND' | 'LEFT_HAND';

export type BowlingStyle =
  | 'RIGHT_ARM_FAST'
  | 'LEFT_ARM_FAST'
  | 'RIGHT_ARM_MEDIUM'
  | 'LEFT_ARM_MEDIUM'
  | 'RIGHT_ARM_SPIN'
  | 'LEFT_ARM_SPIN'
  | 'UNKNOWN';

export interface BattingStats {
  matches: number;
  innings: number;
  runs: number;
  ballsFaced: number;
  highestScore: number;
  average: number | null;
  strikeRate: number | null;
  notOuts: number;
  fours: number;
  sixes: number;
  ducks: number;
  fifties: number;
  hundreds: number;
}

export interface BowlingStats {
  innings: number;
  balls: number;
  runsConceded: number;
  maidens: number;
  wickets: number;
  average: number | null;
  economy: number | null;
  strikeRate: number | null;
  fourWickets: number;
  fiveWickets: number;
}

export interface PlayerStats {
  iplBatting?: BattingStats;
  iplBowling?: BowlingStats;
  t20iBatting?: BattingStats;
  t20iBowling?: BowlingStats;
}

export interface AuctionBalancing {
  /** Base auction price in Lakhs (INR), e.g., 20, 50, 100, 200 */
  basePriceLakhs: number;
  /** Normalized rating (0-100) calculated deterministically from performance metrics */
  overallRating: number;
  /** Role-specific ratings (0-100) */
  battingRating: number;
  bowlingRating: number;
  fieldingRating: number;
  /** Derivation method note */
  ratingMethod: 'DETERMINISTIC_STATISTICAL_V1';
  /** IPL Auction Set grouping (M1, M2, BAT1, AR1, etc.) */
  auctionSet?: string;
  /** International capped status */
  cappedStatus?: CappedStatus;
  /** Granular cricket role (BAT, WK, AR, FAST, SPIN) */
  subRole?: SubRole;
}

export interface Player {
  /** Stable unique identifier (slugified name + country) */
  id: string;
  name: string;
  country: string;
  isOverseas: boolean;
  age: number;
  role: PlayerRole;
  subRole?: SubRole;
  cappedStatus?: CappedStatus;
  auctionSet?: string;
  captaincyExperience: number;
  iplTeams: string[];
  stats: PlayerStats;
  auction: AuctionBalancing;
  historicalSoldPrice?: string;
  dataSource: {
    dataset: string;
    sourceRow: number;
  };
}
