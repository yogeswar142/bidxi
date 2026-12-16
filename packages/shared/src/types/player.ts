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
  /** IPL Auction Set grouping (M, BAT, AR, WK, BOWL, UBAT, UAR, UWK, UBOWL) */
  auctionSet?: string;
  /** International capped status */
  cappedStatus?: CappedStatus;
  /** Granular cricket role (BAT, WK, AR, FAST, SPIN) */
  subRole?: SubRole;
}

export type PlayerTrait =
  | 'POWERPLAY_EXPERT'
  | 'MIDDLE_OVERS_SPECIALIST'
  | 'DEATH_OVERS_EXPERT'
  | 'CHASE_MASTER'
  | 'ANCHOR'
  | 'CLUTCH_PERFORMER'
  | 'PARTNERSHIP_BREAKER';

export interface PlayerTraitMeta {
  id: PlayerTrait;
  label: string;
  shortLabel: string;
  appliesTo: 'BATTING' | 'BOWLING' | 'BOTH';
  triggerSummary: string;
  badgeTone: 'cyan' | 'gold' | 'emerald' | 'amber' | 'violet';
}

export const PLAYER_TRAIT_META: Record<PlayerTrait, PlayerTraitMeta> = {
  POWERPLAY_EXPERT: {
    id: 'POWERPLAY_EXPERT',
    label: 'Powerplay Expert',
    shortLabel: 'PP EXPERT',
    appliesTo: 'BOTH',
    triggerSummary: 'Overs 1–6 & Super Over: boosts boundary attack or new-ball strike bite.',
    badgeTone: 'cyan',
  },
  MIDDLE_OVERS_SPECIALIST: {
    id: 'MIDDLE_OVERS_SPECIALIST',
    label: 'Middle-Overs Specialist',
    shortLabel: 'MID SPEC',
    appliesTo: 'BOTH',
    triggerSummary: 'Overs 7–15: rotates strike cleanly against spin or strangles middle-over scoring.',
    badgeTone: 'emerald',
  },
  DEATH_OVERS_EXPERT: {
    id: 'DEATH_OVERS_EXPERT',
    label: 'Death-Overs Expert',
    shortLabel: 'DEATH',
    appliesTo: 'BOTH',
    triggerSummary: 'Overs 16–20 & Super Over: unlocks six-hitting power or death yorker control.',
    badgeTone: 'amber',
  },
  CHASE_MASTER: {
    id: 'CHASE_MASTER',
    label: 'Chase Master',
    shortLabel: 'CHASE',
    appliesTo: 'BATTING',
    triggerSummary: '2nd Innings & Super Over chase: stays calm under steep RRR pressure and finds gaps.',
    badgeTone: 'gold',
  },
  ANCHOR: {
    id: 'ANCHOR',
    label: 'Reliable Anchor',
    shortLabel: 'ANCHOR',
    appliesTo: 'BOTH',
    triggerSummary: 'High floor: reduces early-ball batting vulnerability or bowls tight dot-ball lines.',
    badgeTone: 'cyan',
  },
  CLUTCH_PERFORMER: {
    id: 'CLUTCH_PERFORMER',
    label: 'Clutch Performer',
    shortLabel: 'CLUTCH',
    appliesTo: 'BOTH',
    triggerSummary: 'Playoffs, 4+ wkts down, tight last 2 overs, or Super Over: elevates execution under pressure.',
    badgeTone: 'gold',
  },
  PARTNERSHIP_BREAKER: {
    id: 'PARTNERSHIP_BREAKER',
    label: 'Partnership Breaker',
    shortLabel: 'BREAKER',
    appliesTo: 'BOWLING',
    triggerSummary: 'Stands >= 35 runs or set batter >= 20 balls: heightened breakthrough wicket threat.',
    badgeTone: 'violet',
  },
};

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
  /** Up to 3 tactical match traits earned by genuinely skillful players (0–3) */
  traits?: PlayerTrait[];
  historicalSoldPrice?: string;
  dataSource: {
    dataset: string;
    sourceRow: number;
  };
}
