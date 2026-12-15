import http from 'http';
import { UserAccountType } from '@ipl-mock-auction/shared';
import { IUsersRepository } from '../db/usersRepository.js';
import { SessionService } from './sessionService.js';

export interface VerifiedSender {
  userId: string;
  username: string;
  accountType: UserAccountType;
  avatarUrl?: string;
  isVerified: true;
}

const MAX_USERNAME_LEN = 32;
const FORBIDDEN_URL_AUTH_PARAMS = ['token', 'access_token', 'jwt', 'auth', 'secret', 'password'];

export function sanitizeUsername(raw: unknown, fallback = 'Manager'): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, MAX_USERNAME_LEN);
}

export function sanitizeAvatarUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 256) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' && parsed.hostname === 'cdn.discordapp.com') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function getTrustProxyHops(): number {
  if (process.env.TRUST_PROXY_HOPS !== undefined) {
    const parsed = Number(process.env.TRUST_PROXY_HOPS);
    if (Number.isInteger(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  // Default to 1 proxy hop (Render / reverse proxy ingress) unless explicitly overridden
  return 1;
}

/**
 * Resolves the real client IP without trusting spoofable leftmost X-Forwarded-For values.
 * Walks backwards `trustHops` steps from the rightmost peer (socket + proxy chain).
 */
export function resolveClientIp(req: http.IncomingMessage, trustHops = getTrustProxyHops()): string {
  const remoteAddr = (req.socket?.remoteAddress || '').trim();
  if (!trustHops || trustHops <= 0) {
    return remoteAddr || 'unknown';
  }

  const xffHeader = req.headers['x-forwarded-for'];
  const forwarded = typeof xffHeader === 'string'
    ? xffHeader.split(',').map((part) => part.trim()).filter(Boolean)
    : Array.isArray(xffHeader)
    ? xffHeader.flatMap((h) => h.split(',').map((part) => part.trim()).filter(Boolean))
    : [];

  const chain = remoteAddr ? [...forwarded, remoteAddr] : [...forwarded];
  if (chain.length === 0) return 'unknown';

  const idx = Math.max(0, chain.length - 1 - trustHops);
  return chain[idx] || remoteAddr || 'unknown';
}

export function hasSensitiveAuthInUrl(req: http.IncomingMessage): boolean {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    for (const key of FORBIDDEN_URL_AUTH_PARAMS) {
      if (url.searchParams.has(key)) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export function extractBearerToken(req: http.IncomingMessage): string | null {
  const raw = req.headers.authorization;
  if (typeof raw !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(raw.trim());
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

/**
 * Centralized HTTP identity resolver (Phase 3).
 * Trusts ONLY signed Bearer JWT tokens verified against the database tokenVersion.
 */
export async function resolveHttpSender(
  req: http.IncomingMessage,
  sessionService: SessionService,
  usersRepo: IUsersRepository
): Promise<VerifiedSender | null> {
  if (hasSensitiveAuthInUrl(req)) {
    return null;
  }
  const token = extractBearerToken(req);
  if (!token) return null;

  const verified = await sessionService.verifyAgainstStore(token, usersRepo);
  if (!verified) return null;

  return {
    userId: verified.user._id,
    username: sanitizeUsername(verified.user.displayName, 'Manager'),
    accountType: verified.user.type,
    avatarUrl: sanitizeAvatarUrl(verified.user.avatarUrl ?? undefined),
    isVerified: true,
  };
}

/**
 * Centralized WebSocket identity resolver (Phase 3).
 * Tokens arrive exclusively inside the initial WebSocket `{ type: 'AUTH', token }` frame.
 */
export async function verifyWsAuthToken(
  token: string,
  sessionService: SessionService,
  usersRepo: IUsersRepository
): Promise<VerifiedSender | null> {
  const verified = await sessionService.verifyAgainstStore(token, usersRepo);
  if (!verified) return null;

  return {
    userId: verified.user._id,
    username: sanitizeUsername(verified.user.displayName, 'Manager'),
    accountType: verified.user.type,
    avatarUrl: sanitizeAvatarUrl(verified.user.avatarUrl ?? undefined),
    isVerified: true,
  };
}
