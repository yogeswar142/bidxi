export * from './types/player';
export * from './types/auth';
export * from './types/protocol';
export * from './types/wireState';
export * from './types/roomEvents';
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
import { getLowestBasePriceLakhs } from './rules/bidding';

export const CANONICAL_PLAYERS: Player[] = rawPlayers as Player[];
export const MIN_PLAYER_BASE_PRICE_LAKHS: number = getLowestBasePriceLakhs(CANONICAL_PLAYERS);

export * from './rules/bidding';
export * from './rules/clockSync';
export * from './rules/reconnect';
export * from './rules/seqTracker';
export * from './rules/teamRating';
export * from './simulation';
export * from './tournament';
