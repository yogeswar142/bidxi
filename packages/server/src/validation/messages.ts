import http from 'http';
import {
  AuctionConfig,
  BATTING_TACTICS,
  BOWLING_PLACEMENTS,
  ClientMessage,
  IPL_TEAM_CODES,
  AUCTION_SET_MAP,
  ROOM_CONFIG_LIMITS,
} from '@ipl-mock-auction/shared';
import { sanitizeAvatarUrl, sanitizeUsername } from '../auth/connectionIdentity.js';

export const MAX_WS_PAYLOAD_BYTES = 16 * 1024; // 16 KB
export const MAX_HTTP_BODY_BYTES = 16 * 1024; // 16 KB

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; error: string };

const VALID_TEAM_SET = new Set<string>(IPL_TEAM_CODES);
const VALID_BATTING_TACTICS = new Set<string>(BATTING_TACTICS);
const VALID_BOWLING_PLACEMENTS = new Set<string>(BOWLING_PLACEMENTS);
const VALID_TOSS_DECISIONS = new Set<string>(['BAT', 'BOWL']);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validatePartialConfig(raw: unknown): ValidationResult<Partial<AuctionConfig>> {
  if (!isPlainObject(raw)) {
    return { ok: false, code: 'INVALID_CONFIG', error: 'Config must be an object' };
  }

  const out: Partial<AuctionConfig> = {};

  if (raw.startingPurseCr !== undefined) {
    if (
      typeof raw.startingPurseCr !== 'number' ||
      !Number.isFinite(raw.startingPurseCr) ||
      raw.startingPurseCr < ROOM_CONFIG_LIMITS.MIN_PURSE_CR ||
      raw.startingPurseCr > ROOM_CONFIG_LIMITS.MAX_PURSE_CR
    ) {
      return {
        ok: false,
        code: 'INVALID_CONFIG',
        error: `startingPurseCr must be between ${ROOM_CONFIG_LIMITS.MIN_PURSE_CR} and ${ROOM_CONFIG_LIMITS.MAX_PURSE_CR}`,
      };
    }
    out.startingPurseCr = Math.round(raw.startingPurseCr);
  }

  if (raw.bidTimerSeconds !== undefined) {
    if (
      typeof raw.bidTimerSeconds !== 'number' ||
      !Number.isInteger(raw.bidTimerSeconds) ||
      raw.bidTimerSeconds < ROOM_CONFIG_LIMITS.MIN_TIMER_SEC ||
      raw.bidTimerSeconds > ROOM_CONFIG_LIMITS.MAX_TIMER_SEC
    ) {
      return {
        ok: false,
        code: 'INVALID_CONFIG',
        error: `bidTimerSeconds must be an integer between ${ROOM_CONFIG_LIMITS.MIN_TIMER_SEC} and ${ROOM_CONFIG_LIMITS.MAX_TIMER_SEC}`,
      };
    }
    out.bidTimerSeconds = raw.bidTimerSeconds;
  }

  if (raw.minSquadSize !== undefined) {
    if (
      typeof raw.minSquadSize !== 'number' ||
      !Number.isInteger(raw.minSquadSize) ||
      raw.minSquadSize < ROOM_CONFIG_LIMITS.MIN_SQUAD_SIZE ||
      raw.minSquadSize > ROOM_CONFIG_LIMITS.MAX_SQUAD_SIZE
    ) {
      return {
        ok: false,
        code: 'INVALID_CONFIG',
        error: `minSquadSize must be between ${ROOM_CONFIG_LIMITS.MIN_SQUAD_SIZE} and ${ROOM_CONFIG_LIMITS.MAX_SQUAD_SIZE}`,
      };
    }
    out.minSquadSize = raw.minSquadSize;
  }

  if (raw.maxSquadSize !== undefined) {
    if (
      typeof raw.maxSquadSize !== 'number' ||
      !Number.isInteger(raw.maxSquadSize) ||
      raw.maxSquadSize < ROOM_CONFIG_LIMITS.MIN_SQUAD_SIZE ||
      raw.maxSquadSize > ROOM_CONFIG_LIMITS.MAX_SQUAD_SIZE
    ) {
      return {
        ok: false,
        code: 'INVALID_CONFIG',
        error: `maxSquadSize must be between ${ROOM_CONFIG_LIMITS.MIN_SQUAD_SIZE} and ${ROOM_CONFIG_LIMITS.MAX_SQUAD_SIZE}`,
      };
    }
    out.maxSquadSize = raw.maxSquadSize;
  }

  if (out.minSquadSize !== undefined && out.maxSquadSize !== undefined && out.maxSquadSize < out.minSquadSize) {
    return {
      ok: false,
      code: 'INVALID_CONFIG',
      error: 'maxSquadSize cannot be smaller than minSquadSize',
    };
  }

  if (raw.maxOverseas !== undefined) {
    const cap = out.maxSquadSize ?? ROOM_CONFIG_LIMITS.MAX_OVERSEAS;
    if (
      typeof raw.maxOverseas !== 'number' ||
      !Number.isInteger(raw.maxOverseas) ||
      raw.maxOverseas < ROOM_CONFIG_LIMITS.MIN_OVERSEAS ||
      raw.maxOverseas > cap
    ) {
      return {
        ok: false,
        code: 'INVALID_CONFIG',
        error: `maxOverseas must be between 0 and ${cap}`,
      };
    }
    out.maxOverseas = raw.maxOverseas;
  }

  if (raw.bidIncrementLakhs !== undefined) {
    if (
      typeof raw.bidIncrementLakhs !== 'number' ||
      !Number.isInteger(raw.bidIncrementLakhs) ||
      raw.bidIncrementLakhs < 5 ||
      raw.bidIncrementLakhs > 100
    ) {
      return { ok: false, code: 'INVALID_CONFIG', error: 'bidIncrementLakhs must be between 5 and 100' };
    }
    out.bidIncrementLakhs = raw.bidIncrementLakhs;
  }

  return { ok: true, data: out };
}

export function parseAndValidateClientMessage(raw: string | Buffer): ValidationResult<ClientMessage> {
  const str = typeof raw === 'string' ? raw : raw.toString('utf8');
  if (Buffer.byteLength(str, 'utf8') > MAX_WS_PAYLOAD_BYTES) {
    return { ok: false, code: 'PAYLOAD_TOO_LARGE', error: 'Message exceeds 16 KB limit' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(str);
  } catch {
    return { ok: false, code: 'MALFORMED_JSON', error: 'Invalid JSON payload' };
  }

  if (!isPlainObject(parsed) || typeof parsed.type !== 'string') {
    return { ok: false, code: 'INVALID_MESSAGE', error: 'Message must be an object with a string type' };
  }

  switch (parsed.type) {
    case 'HEARTBEAT': {
      const clientSentAt =
        typeof parsed.clientSentAt === 'number' && Number.isFinite(parsed.clientSentAt)
          ? parsed.clientSentAt
          : undefined;
      return { ok: true, data: clientSentAt !== undefined ? { type: 'HEARTBEAT', clientSentAt } : { type: 'HEARTBEAT' } };
    }

    case 'LEAVE_ROOM':
    case 'REQUEST_RESYNC':
    case 'UNCLAIM_TEAM':
    case 'TOGGLE_READY':
    case 'START_AUCTION':
    case 'VOTE_SKIP':
    case 'FORCE_SKIP_LOT':
    case 'PAUSE_AUCTION':
    case 'RESUME_AUCTION':
    case 'ADVANCE_LOT':
    case 'RESET_AUCTION':
    case 'END_AUCTION':
    case 'START_TOURNAMENT':
    case 'PAUSE_TOURNAMENT':
    case 'RESUME_TOURNAMENT':
      return { ok: true, data: { type: parsed.type } as ClientMessage };

    case 'AUTH': {
      if (typeof parsed.token !== 'string' || !parsed.token.trim() || parsed.token.length > 4096) {
        return { ok: false, code: 'INVALID_AUTH_TOKEN', error: 'AUTH requires a valid session token' };
      }
      return { ok: true, data: { type: 'AUTH', token: parsed.token.trim() } };
    }

    case 'JOIN_ROOM': {
      if (typeof parsed.roomCode !== 'string' || !parsed.roomCode.trim() || parsed.roomCode.trim().length > 16) {
        return { ok: false, code: 'INVALID_ROOM_CODE', error: 'Invalid roomCode' };
      }
      if (!isPlainObject(parsed.user) || typeof parsed.user.username !== 'string') {
        return { ok: false, code: 'INVALID_JOIN_PAYLOAD', error: 'JOIN_ROOM requires user profile' };
      }
      let initialConfig: Partial<AuctionConfig> | undefined;
      if (parsed.initialConfig !== undefined) {
        const cfg = validatePartialConfig(parsed.initialConfig);
        if (!cfg.ok) return cfg;
        initialConfig = cfg.data;
      }
      return {
        ok: true,
        data: {
          type: 'JOIN_ROOM',
          roomCode: parsed.roomCode.trim().toUpperCase(),
          user: {
            id: typeof parsed.user.id === 'string' ? parsed.user.id.slice(0, 64) : '',
            username: sanitizeUsername(parsed.user.username, 'Manager'),
            avatarUrl: sanitizeAvatarUrl(parsed.user.avatarUrl),
          },
          initialConfig,
        },
      };
    }

    case 'CLAIM_TEAM': {
      if (typeof parsed.teamCode !== 'string' || !VALID_TEAM_SET.has(parsed.teamCode)) {
        return { ok: false, code: 'INVALID_TEAM', error: 'Invalid team code' };
      }
      return { ok: true, data: { type: 'CLAIM_TEAM', teamCode: parsed.teamCode } };
    }

    case 'PLACE_BID': {
      if (typeof parsed.amountLakhs !== 'number' || !Number.isSafeInteger(parsed.amountLakhs) || parsed.amountLakhs <= 0) {
        return { ok: false, code: 'INVALID_BID_AMOUNT', error: 'amountLakhs must be a positive integer' };
      }
      if (parsed.lotNumber !== undefined && (typeof parsed.lotNumber !== 'number' || !Number.isInteger(parsed.lotNumber))) {
        return { ok: false, code: 'INVALID_LOT_NUMBER', error: 'lotNumber must be an integer' };
      }
      return {
        ok: true,
        data: {
          type: 'PLACE_BID',
          amountLakhs: parsed.amountLakhs,
          lotNumber: parsed.lotNumber as number | undefined,
        },
      };
    }

    case 'VOTE_NEXT_SET':
    case 'SELECT_NEXT_SET': {
      if (typeof parsed.setCode !== 'string' || !AUCTION_SET_MAP[parsed.setCode]) {
        return { ok: false, code: 'INVALID_SET_CODE', error: 'Unknown auction set code' };
      }
      return { ok: true, data: { type: parsed.type, setCode: parsed.setCode } };
    }

    case 'VOTE_UNSOLD_REDO': {
      if (parsed.choice !== 'YES' && parsed.choice !== 'NO') {
        return { ok: false, code: 'INVALID_VOTE_CHOICE', error: 'choice must be YES or NO' };
      }
      return { ok: true, data: { type: 'VOTE_UNSOLD_REDO', choice: parsed.choice } };
    }

    case 'TRIGGER_UNSOLD_VOTING': {
      return { ok: true, data: { type: 'TRIGGER_UNSOLD_VOTING' } };
    }

    case 'UPDATE_CONFIG': {
      const cfg = validatePartialConfig(parsed.config);
      if (!cfg.ok) return cfg;
      return { ok: true, data: { type: 'UPDATE_CONFIG', config: cfg.data } };
    }

    case 'SUBMIT_MATCH_XI': {
      if (typeof parsed.matchId !== 'string' || !parsed.matchId.trim() || parsed.matchId.length > 128) {
        return { ok: false, code: 'INVALID_MATCH_ID', error: 'Invalid matchId' };
      }
      if (typeof parsed.turnId !== 'number' || !Number.isSafeInteger(parsed.turnId) || parsed.turnId < 0) {
        return { ok: false, code: 'INVALID_TURN_ID', error: 'turnId must be a non-negative integer' };
      }
      if (
        !Array.isArray(parsed.playerIds) ||
        parsed.playerIds.length > 25 ||
        parsed.playerIds.some((id) => typeof id !== 'string' || !id.trim() || id.length > 128)
      ) {
        return { ok: false, code: 'INVALID_XI_PAYLOAD', error: 'playerIds must be an array of player ID strings' };
      }
      return {
        ok: true,
        data: {
          type: 'SUBMIT_MATCH_XI',
          matchId: parsed.matchId.trim(),
          turnId: parsed.turnId,
          playerIds: parsed.playerIds.map((id) => id.trim()),
        },
      };
    }

    case 'SUBMIT_TOSS_DECISION': {
      if (typeof parsed.matchId !== 'string' || !parsed.matchId.trim() || parsed.matchId.length > 128) {
        return { ok: false, code: 'INVALID_MATCH_ID', error: 'Invalid matchId' };
      }
      if (typeof parsed.turnId !== 'number' || !Number.isSafeInteger(parsed.turnId) || parsed.turnId < 0) {
        return { ok: false, code: 'INVALID_TURN_ID', error: 'turnId must be a non-negative integer' };
      }
      if (typeof parsed.decision !== 'string' || !VALID_TOSS_DECISIONS.has(parsed.decision)) {
        return { ok: false, code: 'INVALID_TOSS_DECISION', error: 'decision must be BAT or BOWL' };
      }
      return {
        ok: true,
        data: {
          type: 'SUBMIT_TOSS_DECISION',
          matchId: parsed.matchId.trim(),
          turnId: parsed.turnId,
          decision: parsed.decision as 'BAT' | 'BOWL',
        },
      };
    }

    case 'SUBMIT_BATTING_TACTIC': {
      if (typeof parsed.matchId !== 'string' || !parsed.matchId.trim() || parsed.matchId.length > 128) {
        return { ok: false, code: 'INVALID_MATCH_ID', error: 'Invalid matchId' };
      }
      if (typeof parsed.turnId !== 'number' || !Number.isSafeInteger(parsed.turnId) || parsed.turnId < 0) {
        return { ok: false, code: 'INVALID_TURN_ID', error: 'turnId must be a non-negative integer' };
      }
      if (typeof parsed.tactic !== 'string' || !VALID_BATTING_TACTICS.has(parsed.tactic)) {
        return { ok: false, code: 'INVALID_BATTING_TACTIC', error: 'Invalid batting tactic' };
      }
      if (
        parsed.nextBatterId !== undefined &&
        (typeof parsed.nextBatterId !== 'string' || !parsed.nextBatterId.trim() || parsed.nextBatterId.length > 128)
      ) {
        return { ok: false, code: 'INVALID_BATTER_ID', error: 'Invalid nextBatterId' };
      }
      return {
        ok: true,
        data: {
          type: 'SUBMIT_BATTING_TACTIC',
          matchId: parsed.matchId.trim(),
          turnId: parsed.turnId,
          tactic: parsed.tactic as any,
          ...(parsed.nextBatterId !== undefined ? { nextBatterId: (parsed.nextBatterId as string).trim() } : {}),
        },
      };
    }

    case 'SUBMIT_BOWLING_PLAN': {
      if (typeof parsed.matchId !== 'string' || !parsed.matchId.trim() || parsed.matchId.length > 128) {
        return { ok: false, code: 'INVALID_MATCH_ID', error: 'Invalid matchId' };
      }
      if (typeof parsed.turnId !== 'number' || !Number.isSafeInteger(parsed.turnId) || parsed.turnId < 0) {
        return { ok: false, code: 'INVALID_TURN_ID', error: 'turnId must be a non-negative integer' };
      }
      if (typeof parsed.bowlerId !== 'string' || !parsed.bowlerId.trim() || parsed.bowlerId.length > 128) {
        return { ok: false, code: 'INVALID_BOWLER_ID', error: 'Invalid bowlerId' };
      }
      if (typeof parsed.placement !== 'string' || !VALID_BOWLING_PLACEMENTS.has(parsed.placement)) {
        return { ok: false, code: 'INVALID_BOWLING_PLACEMENT', error: 'Invalid bowling placement' };
      }
      return {
        ok: true,
        data: {
          type: 'SUBMIT_BOWLING_PLAN',
          matchId: parsed.matchId.trim(),
          turnId: parsed.turnId,
          bowlerId: parsed.bowlerId.trim(),
          placement: parsed.placement as any,
        },
      };
    }

    case 'SUBMIT_NEXT_BATTER': {
      if (typeof parsed.matchId !== 'string' || !parsed.matchId.trim() || parsed.matchId.length > 128) {
        return { ok: false, code: 'INVALID_MATCH_ID', error: 'Invalid matchId' };
      }
      if (typeof parsed.turnId !== 'number' || !Number.isSafeInteger(parsed.turnId) || parsed.turnId < 0) {
        return { ok: false, code: 'INVALID_TURN_ID', error: 'turnId must be a non-negative integer' };
      }
      if (typeof parsed.playerId !== 'string' || !parsed.playerId.trim() || parsed.playerId.length > 128) {
        return { ok: false, code: 'INVALID_BATTER_ID', error: 'Invalid playerId' };
      }
      return {
        ok: true,
        data: {
          type: 'SUBMIT_NEXT_BATTER',
          matchId: parsed.matchId.trim(),
          turnId: parsed.turnId,
          playerId: parsed.playerId.trim(),
        },
      };
    }

    case 'AUTO_PLAY_MATCH': {
      if (typeof parsed.matchId !== 'string' || !parsed.matchId.trim() || parsed.matchId.length > 128) {
        return { ok: false, code: 'INVALID_MATCH_ID', error: 'AUTO_PLAY_MATCH requires a specific matchId' };
      }
      if (parsed.decline !== undefined && typeof parsed.decline !== 'boolean') {
        return { ok: false, code: 'INVALID_AUTO_PLAY_PAYLOAD', error: 'decline must be boolean' };
      }
      return {
        ok: true,
        data: {
          type: 'AUTO_PLAY_MATCH',
          matchId: parsed.matchId.trim(),
          ...(parsed.decline !== undefined ? { decline: parsed.decline } : {}),
        },
      };
    }

    default:
      return { ok: false, code: 'UNKNOWN_MESSAGE_TYPE', error: `Unsupported message type: ${parsed.type}` };
  }
}

/**
 * Simple in-memory sliding window rate limiter per key (socket, IP, etc.).
 */
export class SlidingWindowRateLimiter {
  private buckets: Map<string, number[]> = new Map();

  public allow(key: string, maxRequests: number, windowMs: number, now = Date.now()): boolean {
    const prev = this.buckets.get(key);
    if (!prev) {
      this.buckets.set(key, [now]);
      return true;
    }

    const cutoff = now - windowMs;
    const recent = prev.filter((t) => t > cutoff);
    if (recent.length >= maxRequests) {
      this.buckets.set(key, recent);
      return false;
    }

    recent.push(now);
    this.buckets.set(key, recent);
    return true;
  }

  public clear(key: string) {
    this.buckets.delete(key);
  }
}

export function readHttpJsonBody(
  req: http.IncomingMessage,
  maxBytes = MAX_HTTP_BODY_BYTES
): Promise<ValidationResult<Record<string, unknown>>> {
  return new Promise((resolve) => {
    let total = 0;
    const chunks: Buffer[] = [];
    let settled = false;

    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
      total += buf.length;
      if (total > maxBytes) {
        settled = true;
        req.destroy();
        resolve({ ok: false, code: 'PAYLOAD_TOO_LARGE', error: 'Request body exceeds 16 KB limit' });
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({ ok: true, data: {} });
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!isPlainObject(parsed)) {
          resolve({ ok: false, code: 'INVALID_BODY', error: 'Request body must be a JSON object' });
          return;
        }
        resolve({ ok: true, data: parsed });
      } catch {
        resolve({ ok: false, code: 'MALFORMED_JSON', error: 'Invalid JSON request body' });
      }
    });

    req.on('error', () => {
      if (settled) return;
      settled = true;
      resolve({ ok: false, code: 'READ_ERROR', error: 'Failed to read request body' });
    });
  });
}
