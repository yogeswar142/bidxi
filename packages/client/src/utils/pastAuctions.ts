import { AuctionConfig, Player, TeamRatingResult, TeamRoster } from '@ipl-mock-auction/shared';

export interface PastAuctionRecord {
  roomCode: string;
  timestamp: number;
  teamCode: string;
  teamName: string;
  startingPurseCr: number;
  purseRemainingLakhs: number;
  players: Array<{
    player: Player;
    priceLakhs: number;
  }>;
  config?: AuctionConfig;
  teamAssignments?: Record<string, string>;
  teamRosters?: Record<string, TeamRoster>;
  teamRatings?: TeamRatingResult[];
  hasTournament?: boolean;
}

const STORAGE_KEY_PREFIX = 'bidxi_past_auctions';

export function getPastAuctions(userId?: string): PastAuctionRecord[] {
  try {
    const key = userId ? `${STORAGE_KEY_PREFIX}_${userId}` : `${STORAGE_KEY_PREFIX}_guest`;
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed;
  } catch (e) {
    console.warn('Failed to load past auctions from localStorage:', e);
    return [];
  }
}

export function savePastAuction(record: PastAuctionRecord, userId?: string): void {
  try {
    const key = userId ? `${STORAGE_KEY_PREFIX}_${userId}` : `${STORAGE_KEY_PREFIX}_guest`;
    const existing = getPastAuctions(userId);
    // Deduplicate by roomCode and keep up to 30 past auctions
    const updated = [record, ...existing.filter((item) => item.roomCode !== record.roomCode)].slice(0, 30);
    localStorage.setItem(key, JSON.stringify(updated));
  } catch (e) {
    console.warn('Failed to save past auction to localStorage:', e);
  }
}
