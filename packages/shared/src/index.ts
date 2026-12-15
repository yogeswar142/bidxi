export * from './types/player';
export * from './types/protocol';
export {
  type AuctionSetDefinition,
  type AuctionLotSequenceOptions,
  AUCTION_SET_ORDER,
  FAST_AUCTION_SET_ORDER,
  AUCTION_SET_MAP,
  buildAuctionLotSequence,
} from './types/auctionSets';

import rawPlayers from './data/players.json';
import { Player } from './types/player';

export const CANONICAL_PLAYERS: Player[] = rawPlayers as Player[];
