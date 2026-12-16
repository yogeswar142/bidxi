import { Player } from './player';

export interface AuctionSetDefinition {
  code: string;
  name: string;
  description: string;
  tier: 'MARQUEE' | 'CAPPED' | 'UNCAPPED';
  order: number;
}

export const AUCTION_SET_ORDER: AuctionSetDefinition[] = [
  { code: 'M', name: 'Marquee', description: 'Premier superstar marquee lots across all roles', tier: 'MARQUEE', order: 1 },
  { code: 'BAT', name: 'Capped Batters', description: 'All capped specialist batters', tier: 'CAPPED', order: 2 },
  { code: 'AR', name: 'Capped All-Rounders', description: 'All capped all-rounders', tier: 'CAPPED', order: 3 },
  { code: 'WK', name: 'Capped Wicketkeepers', description: 'All capped wicketkeepers', tier: 'CAPPED', order: 4 },
  { code: 'BOWL', name: 'Capped Bowlers', description: 'All capped pace and spin bowlers', tier: 'CAPPED', order: 5 },
  { code: 'UBAT', name: 'Uncapped Batters', description: 'All uncapped domestic batters', tier: 'UNCAPPED', order: 6 },
  { code: 'UAR', name: 'Uncapped All-Rounders', description: 'All uncapped domestic all-rounders', tier: 'UNCAPPED', order: 7 },
  { code: 'UWK', name: 'Uncapped Wicketkeepers', description: 'All uncapped domestic wicketkeepers', tier: 'UNCAPPED', order: 8 },
  { code: 'UBOWL', name: 'Uncapped Bowlers', description: 'All uncapped domestic pace and spin bowlers', tier: 'UNCAPPED', order: 9 },
];

export const AUCTION_SET_MAP: Record<string, AuctionSetDefinition> = AUCTION_SET_ORDER.reduce(
  (acc, def) => {
    acc[def.code] = def;
    return acc;
  },
  {} as Record<string, AuctionSetDefinition>
);

/**
 * Fast Blitz Set Order: Alternates role-based sets immediately after Marquee lots
 * so managers building 5-player squads can draft from every key role:
 * M -> BAT -> AR -> WK -> BOWL -> UBAT -> UAR -> UWK -> UBOWL
 */
export const FAST_AUCTION_SET_ORDER: string[] = [
  'M',
  'BAT',
  'AR',
  'WK',
  'BOWL',
  'UBAT',
  'UAR',
  'UWK',
  'UBOWL',
];

export interface AuctionLotSequenceOptions {
  seed?: string | number;
  isFastMode?: boolean;
  maxPerSet?: number;
}

/**
 * Deterministic pseudo-random number generator for reproducible set shuffling.
 */
function createSeededRandom(seed: string | number) {
  let h = 0x811c9dc5;
  const str = String(seed);
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return function () {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/**
 * Builds the canonical auction lot sequence according to official IPL set order.
 * Players within the SAME set are shuffled randomly, while the sets themselves
 * follow the strict IPL order.
 *
 * In Fast Mode (5-player blitz), sets alternate across all core disciplines (M -> BAT -> AR -> WK -> BOWL...)
 * with a compact 2-lot window per set so managers experience the full set lifecycle within 10-12 lots.
 */
export function buildAuctionLotSequence(
  players: Player[],
  seedOrOptions: string | number | AuctionLotSequenceOptions = 'ipl-auction-seed-2026'
): Player[] {
  const options: AuctionLotSequenceOptions =
    typeof seedOrOptions === 'object' && seedOrOptions !== null
      ? seedOrOptions
      : { seed: seedOrOptions };

  const seed = options.seed ?? 'ipl-auction-seed-2026';
  const isFastMode = Boolean(options.isFastMode);
  const maxPerSet = options.maxPerSet ?? 2;
  const rng = createSeededRandom(seed);

  // Group players by set code
  const groups: Record<string, Player[]> = {};
  for (const def of AUCTION_SET_ORDER) {
    groups[def.code] = [];
  }

  for (const player of players) {
    const setCode = player.auctionSet || 'UBOWL';
    if (!groups[setCode]) {
      groups[setCode] = [];
    }
    groups[setCode].push(player);
  }

  // Shuffle within each group (Fisher-Yates)
  const shuffledGroups: Record<string, Player[]> = {};
  for (const def of AUCTION_SET_ORDER) {
    const list = groups[def.code] || [];
    const shuffled = [...list];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    shuffledGroups[def.code] = shuffled;
  }

  const sequence: Player[] = [];

  if (isFastMode) {
    // Round 1 of Fast Blitz: First `maxPerSet` from each set in FAST_AUCTION_SET_ORDER
    for (const code of FAST_AUCTION_SET_ORDER) {
      const list = shuffledGroups[code];
      if (list && list.length > 0) {
        const slice = list.splice(0, maxPerSet);
        sequence.push(...slice);
      }
    }
    // Round 2 of Fast Blitz: Next slice from each set
    for (const code of FAST_AUCTION_SET_ORDER) {
      const list = shuffledGroups[code];
      if (list && list.length > 0) {
        const slice = list.splice(0, maxPerSet);
        sequence.push(...slice);
      }
    }
    // Round 3+: Any remaining players in standard set order
    for (const def of AUCTION_SET_ORDER) {
      const list = shuffledGroups[def.code];
      if (list && list.length > 0) {
        sequence.push(...list);
      }
    }
  } else {
    // Standard IPL Auction: Full set exhaustion in canonical order
    for (const def of AUCTION_SET_ORDER) {
      const list = shuffledGroups[def.code];
      if (list && list.length > 0) {
        sequence.push(...list);
      }
    }
  }

  // Any remaining unassigned players (safety fallback)
  const assignedIds = new Set(sequence.map((p) => p.id));
  for (const player of players) {
    if (!assignedIds.has(player.id)) {
      sequence.push(player);
    }
  }

  return sequence;
}
