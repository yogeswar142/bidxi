import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { AuthSessionResponse } from '@ipl-mock-auction/shared';
import { IUsersRepository, UserDocument, toPublicUserProfile } from '../db/usersRepository.js';

export interface VerifiedSessionPayload {
  sub: string;
  typ: 'guest' | 'account' | 'discord';
  usr: string | null;
  name: string;
  av: string | null;
  tv: number;
  iat: number;
  exp: number;
}

export interface SessionServiceOptions {
  jwtSecret?: string;
  expiresIn?: string | number;
}

let ephemeralDevSecret: string | null = null;
let warnedMissingSecret = false;

export function resolveJwtSecret(overrideSecret?: string): string {
  const candidate = (overrideSecret || process.env.JWT_SECRET || '').trim();
  if (candidate.length >= 16) {
    return candidate;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be configured with at least 16 characters in production.');
  }
  if (!ephemeralDevSecret) {
    ephemeralDevSecret = crypto.randomBytes(32).toString('hex');
  }
  if (!warnedMissingSecret && !overrideSecret) {
    warnedMissingSecret = true;
    console.warn('[AUTH] JWT_SECRET not set in env — using ephemeral local dev secret (tokens reset on restart).');
  }
  return ephemeralDevSecret;
}

export function validateProductionJwtSecret(): void {
  if (process.env.NODE_ENV === 'production') {
    resolveJwtSecret();
  }
}

export class SessionService {
  private readonly secret: string;
  private readonly expiresIn: string | number;
  private readonly knownTokenVersions = new Map<string, number>();

  constructor(options: SessionServiceOptions = {}) {
    this.secret = resolveJwtSecret(options.jwtSecret);
    this.expiresIn = options.expiresIn ?? (process.env.JWT_EXPIRES_IN?.trim() || '12h');
  }

  public recordTokenVersion(userId: string, tokenVersion: number): void {
    const prev = this.knownTokenVersions.get(userId) ?? 0;
    if (tokenVersion >= prev) {
      this.knownTokenVersions.set(userId, tokenVersion);
    }
  }

  public issueSession(user: UserDocument): AuthSessionResponse {
    this.recordTokenVersion(user._id, user.tokenVersion);

    const claims = {
      sub: user._id,
      typ: user.type,
      usr: user.username,
      name: user.displayName,
      av: user.avatarUrl ?? null,
      tv: user.tokenVersion,
    };

    const token = jwt.sign(claims, this.secret, {
      algorithm: 'HS256',
      expiresIn: this.expiresIn as any,
    });

    const decoded = jwt.decode(token) as { exp?: number } | null;
    const expiresAt = decoded?.exp ? decoded.exp * 1000 : Date.now() + 12 * 60 * 60 * 1000;

    return {
      token,
      expiresAt,
      user: toPublicUserProfile(user),
    };
  }

  public verifyRawJwt(token: string): VerifiedSessionPayload | null {
    if (typeof token !== 'string' || !token.trim() || token.length > 4096) {
      return null;
    }
    try {
      const verified = jwt.verify(token.trim(), this.secret, {
        algorithms: ['HS256'],
      }) as VerifiedSessionPayload;
      if (
        !verified ||
        typeof verified.sub !== 'string' ||
        typeof verified.tv !== 'number' ||
        (verified.typ !== 'guest' && verified.typ !== 'account' && verified.typ !== 'discord')
      ) {
        return null;
      }
      const cachedMinVersion = this.knownTokenVersions.get(verified.sub);
      if (cachedMinVersion !== undefined && verified.tv < cachedMinVersion) {
        return null;
      }
      return verified;
    } catch {
      return null;
    }
  }

  public async verifyAgainstStore(
    token: string,
    usersRepo: IUsersRepository
  ): Promise<{ payload: VerifiedSessionPayload; user: UserDocument } | null> {
    const payload = this.verifyRawJwt(token);
    if (!payload) return null;

    const user = await usersRepo.findById(payload.sub);
    if (!user) return null;

    this.recordTokenVersion(user._id, user.tokenVersion);
    if (user.tokenVersion !== payload.tv) {
      return null;
    }
    return { payload, user };
  }

  public async revokeSessions(userId: string, usersRepo: IUsersRepository): Promise<number> {
    const nextVersion = await usersRepo.bumpTokenVersion(userId);
    this.knownTokenVersions.set(userId, nextVersion);
    return nextVersion;
  }
}

export class AuthLockoutTracker {
  private readonly records = new Map<string, { failures: number[]; lockedUntil: number }>();
  private readonly maxFailures: number;
  private readonly windowMs: number;
  private readonly lockoutMs: number;

  constructor(maxFailures = 5, windowMs = 15 * 60_000, lockoutMs = 5 * 60_000) {
    this.maxFailures = maxFailures;
    this.windowMs = windowMs;
    this.lockoutMs = lockoutMs;
  }

  public checkLocked(key: string, now = Date.now()): { locked: boolean; retryAfterSec: number } {
    const entry = this.records.get(key);
    if (!entry) return { locked: false, retryAfterSec: 0 };
    if (entry.lockedUntil > now) {
      return {
        locked: true,
        retryAfterSec: Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000)),
      };
    }
    return { locked: false, retryAfterSec: 0 };
  }

  public recordFailure(key: string, now = Date.now()): { locked: boolean; retryAfterSec: number } {
    const cutoff = now - this.windowMs;
    const entry = this.records.get(key) || { failures: [], lockedUntil: 0 };
    entry.failures = entry.failures.filter((ts) => ts > cutoff);
    entry.failures.push(now);

    if (entry.failures.length >= this.maxFailures) {
      entry.lockedUntil = now + this.lockoutMs;
      entry.failures = [];
      this.records.set(key, entry);
      return { locked: true, retryAfterSec: Math.ceil(this.lockoutMs / 1000) };
    }

    this.records.set(key, entry);
    return { locked: false, retryAfterSec: 0 };
  }

  public clear(key: string): void {
    this.records.delete(key);
  }
}
