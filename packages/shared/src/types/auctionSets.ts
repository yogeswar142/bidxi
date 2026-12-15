import { Player } from './player';

export interface AuctionSetDefinition {
  code: string;
  name: string;
  description: string;
  tier: 'MARQUEE' | 'CAPPED' | 'UNCAPPED' | 'ACCELERATED';
  order: number;
}

export const AUCTION_SET_ORDER: AuctionSetDefinition[] = [
  { code: 'M1', name: 'Marquee 1', description: 'Premier superstar marquee lots', tier: 'MARQUEE', order: 1 },
  { code: 'M2', name: 'Marquee 2', description: 'Premier superstar marquee lots', tier: 'MARQUEE', order: 2 },
  { code: 'BAT1', name: 'Capped Batters 1', description: 'Top-tier capped batters', tier: 'CAPPED', order: 3 },
  { code: 'AR1', name: 'Capped All-Rounders 1', description: 'Top-tier capped all-rounders', tier: 'CAPPED', order: 4 },
  { code: 'WK1', name: 'Capped Wicketkeepers 1', description: 'Top-tier capped wicketkeepers', tier: 'CAPPED', order: 5 },
  { code: 'FAST1', name: 'Capped Fast Bowlers 1', description: 'Top-tier capped pace attack', tier: 'CAPPED', order: 6 },
  { code: 'SPIN1', name: 'Capped Spinners 1', description: 'Top-tier capped spin attack', tier: 'CAPPED', order: 7 },
  { code: 'BAT2', name: 'Capped Batters 2', description: 'Experienced capped batters', tier: 'CAPPED', order: 8 },
  { code: 'AR2', name: 'Capped All-Rounders 2', description: 'Experienced capped all-rounders', tier: 'CAPPED', order: 9 },
  { code: 'WK2', name: 'Capped Wicketkeepers 2', description: 'Experienced capped wicketkeepers', tier: 'CAPPED', order: 10 },
  { code: 'FAST2', name: 'Capped Fast Bowlers 2', description: 'Experienced capped pace bowlers', tier: 'CAPPED', order: 11 },
  { code: 'SPIN2', name: 'Capped Spinners 2', description: 'Experienced capped spinners', tier: 'CAPPED', order: 12 },
  { code: 'UBAT1', name: 'Uncapped Batters 1', description: 'Premier rising domestic batters', tier: 'UNCAPPED', order: 13 },
  { code: 'UAR1', name: 'Uncapped All-Rounders 1', description: 'Premier rising domestic all-rounders', tier: 'UNCAPPED', order: 14 },
  { code: 'UWK1', name: 'Uncapped Wicketkeepers 1', description: 'Premier rising domestic glovemen', tier: 'UNCAPPED', order: 15 },
  { code: 'UFAST1', name: 'Uncapped Fast Bowlers 1', description: 'Premier rising domestic pacers', tier: 'UNCAPPED', order: 16 },
  { code: 'USPIN1', name: 'Uncapped Spinners 1', description: 'Premier rising domestic spinners', tier: 'UNCAPPED', order: 17 },
  { code: 'UBAT2', name: 'Uncapped Batters 2', description: 'Domestic batting depth', tier: 'UNCAPPED', order: 18 },
  { code: 'UAR2', name: 'Uncapped All-Rounders 2', description: 'Domestic all-round depth', tier: 'UNCAPPED', order: 19 },
  { code: 'UFAST2', name: 'Uncapped Fast Bowlers 2', description: 'Domestic pace depth', tier: 'UNCAPPED', order: 20 },
  { code: 'ACCEL', name: 'Accelerated Auction', description: 'Fast-track reserve lots', tier: 'ACCELERATED', order: 21 },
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
 * M1 -> BAT1 -> AR1 -> WK1 -> FAST1 -> SPIN1 -> M2 -> BAT2 -> AR2 -> WK2...
 */
export const FAST_AUCTION_SET_ORDER: string[] = [
  'M1',
  'BAT1',
  'AR1',
  'WK1',
  'FAST1',
  'SPIN1',
  'M2',
  'BAT2',
  'AR2',
  'WK2',
  'FAST2',
  'SPIN2',
  'UBAT1',
  'UAR1',
  'UWK1',
  'UFAST1',
  'USPIN1',
  'UBAT2',
  'UAR2',
  'UFAST2',
  'ACCEL',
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
 * In Fast Mode (5-player blitz), sets alternate across all core disciplines (M1 -> BAT1 -> AR1 -> WK1 -> FAST1 -> SPIN1)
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
    const setCode = player.auctionSet || 'ACCEL';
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
