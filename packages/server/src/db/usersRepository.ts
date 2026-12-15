import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Collection, Db } from 'mongodb';
import {
  AuthUserProfile,
  UserAccountType,
  validateDisplayNameInput,
  validatePasswordInput,
  validateUsernameInput,
  AUTH_VALIDATION,
} from '@ipl-mock-auction/shared';

export const BCRYPT_COST = 12;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function getGuestRetentionMs(): number {
  const days = Number(process.env.GUEST_RETENTION_DAYS || 30);
  const clamped = Number.isFinite(days) && days > 0 ? Math.min(365, days) : 30;
  return clamped * DAY_MS;
}

let dummyBcryptHashCache: string | null = null;
async function getDummyBcryptHash(): Promise<string> {
  if (!dummyBcryptHashCache) {
    dummyBcryptHashCache = await bcrypt.hash('bidxi-constant-time-dummy-password', BCRYPT_COST);
  }
  return dummyBcryptHashCache;
}

export class AuthRepositoryError extends Error {
  public readonly code: string;
  public readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export interface UserDocument {
  _id: string;
  type: UserAccountType;
  username: string | null;
  usernameLower: string | null;
  displayName: string;
  avatarUrl?: string | null;
  passwordHash?: string | null;
  guestSecretHash?: string | null;
  tokenVersion: number;
  createdAt: Date;
  lastSeenAt: Date;
  guestExpiresAt?: Date | null;
  activeRoomCode: string | null;
  discordId?: string | null;
  googleId?: string | null;
}

export function hashGuestSecret(secret: string): string {
  return crypto.createHash('sha256').update(secret, 'utf8').digest('hex');
}

function verifyGuestSecretConstantTime(rawSecret: string, expectedHexHash: string): boolean {
  const actualHex = hashGuestSecret(rawSecret);
  const actualBuf = Buffer.from(actualHex, 'hex');
  const expectedBuf = Buffer.from(expectedHexHash, 'hex');
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function toPublicUserProfile(doc: UserDocument): AuthUserProfile {
  return {
    userId: doc._id,
    type: doc.type,
    username: doc.username,
    displayName: doc.displayName,
    avatarUrl: doc.avatarUrl ?? null,
    guestExpiresAt: doc.type === 'guest' && doc.guestExpiresAt ? doc.guestExpiresAt.toISOString() : null,
  };
}

export interface IUsersRepository {
  findById(userId: string): Promise<UserDocument | null>;
  registerGuest(params: { guestId: string; guestSecret: string; displayName?: string }): Promise<UserDocument>;
  exchangeGuestSecret(params: { guestId: string; guestSecret: string; displayName?: string }): Promise<UserDocument>;
  registerAccount(params: { username: string; password: string; displayName?: string }): Promise<UserDocument>;
  authenticateAccount(params: { username: string; password: string }): Promise<UserDocument>;
  upgradeGuestToAccount(params: {
    userId: string;
    username: string;
    password: string;
    displayName?: string;
  }): Promise<UserDocument>;
  upsertDiscordUser(params: {
    discordId: string;
    username: string;
    displayName: string;
    avatarUrl?: string | null;
  }): Promise<UserDocument>;
  updateDisplayName(userId: string, displayName: string): Promise<UserDocument | null>;
  touchUserActivity(userId: string, activeRoomCode?: string | null): Promise<void>;
  bumpTokenVersion(userId: string): Promise<number>;
}

function validateGuestCredentials(guestIdRaw: unknown, guestSecretRaw: unknown, displayNameRaw?: unknown) {
  if (typeof guestIdRaw !== 'string' || !AUTH_VALIDATION.GUEST_ID_REGEX.test(guestIdRaw.trim())) {
    throw new AuthRepositoryError('INVALID_GUEST_ID', 'Invalid guest identifier format.', 400);
  }
  if (
    typeof guestSecretRaw !== 'string' ||
    guestSecretRaw.length < AUTH_VALIDATION.GUEST_SECRET_MIN_LENGTH ||
    guestSecretRaw.length > AUTH_VALIDATION.GUEST_SECRET_MAX_LENGTH
  ) {
    throw new AuthRepositoryError('INVALID_GUEST_SECRET', 'Invalid guest secret.', 401);
  }

  let displayName = `Manager ${guestIdRaw.slice(-4).toUpperCase()}`;
  if (displayNameRaw !== undefined) {
    const check = validateDisplayNameInput(displayNameRaw);
    if (!check.ok) {
      throw new AuthRepositoryError('INVALID_DISPLAY_NAME', check.error, 400);
    }
    displayName = check.displayName;
  }

  return {
    guestId: guestIdRaw.trim(),
    guestSecret: guestSecretRaw,
    displayName,
  };
}

export class MongoUsersRepository implements IUsersRepository {
  private readonly col: Collection<UserDocument>;

  constructor(db: Db) {
    this.col = db.collection<UserDocument>('users');
  }

  public async findById(userId: string): Promise<UserDocument | null> {
    return this.col.findOne({ _id: userId });
  }

  public async registerGuest(params: { guestId: string; guestSecret: string; displayName?: string }): Promise<UserDocument> {
    const { guestId, guestSecret, displayName } = validateGuestCredentials(
      params.guestId,
      params.guestSecret,
      params.displayName
    );
    const now = new Date();
    const doc: UserDocument = {
      _id: guestId,
      type: 'guest',
      username: null,
      usernameLower: null,
      displayName,
      avatarUrl: null,
      passwordHash: null,
      guestSecretHash: hashGuestSecret(guestSecret),
      tokenVersion: 1,
      createdAt: now,
      lastSeenAt: now,
      guestExpiresAt: new Date(now.getTime() + getGuestRetentionMs()),
      activeRoomCode: null,
      discordId: null,
      googleId: null,
    };

    try {
      await this.col.insertOne(doc);
      return doc;
    } catch (err: any) {
      if (err?.code === 11000) {
        throw new AuthRepositoryError('GUEST_ID_EXISTS', 'Guest identity already registered. Use session exchange instead.', 409);
      }
      throw err;
    }
  }

  public async exchangeGuestSecret(params: {
    guestId: string;
    guestSecret: string;
    displayName?: string;
  }): Promise<UserDocument> {
    const { guestId, guestSecret } = validateGuestCredentials(params.guestId, params.guestSecret);
    const existing = await this.col.findOne({ _id: guestId });
    if (!existing) {
      throw new AuthRepositoryError('GUEST_NOT_FOUND', 'Guest session not found. Please start a new session.', 401);
    }
    if (existing.type !== 'guest' || !existing.guestSecretHash) {
      throw new AuthRepositoryError(
        'GUEST_SECRET_INVALIDATED',
        'This guest profile was upgraded to an account. Please log in with your username and password.',
        401
      );
    }
    if (!verifyGuestSecretConstantTime(guestSecret, existing.guestSecretHash)) {
      throw new AuthRepositoryError('INVALID_GUEST_SECRET', 'Invalid guest credentials.', 401);
    }

    const now = new Date();
    const setFields: Partial<UserDocument> = {
      lastSeenAt: now,
    };
    if (params.displayName !== undefined) {
      const check = validateDisplayNameInput(params.displayName);
      if (check.ok) {
        setFields.displayName = check.displayName;
      }
    }
    // Extend guest TTL at most once per hour per user (and keep alive when active)
    if (!existing.guestExpiresAt || now.getTime() - existing.lastSeenAt.getTime() >= HOUR_MS) {
      setFields.guestExpiresAt = new Date(now.getTime() + getGuestRetentionMs());
    }

    const updated = await this.col.findOneAndUpdate(
      { _id: guestId, type: 'guest' },
      { $set: setFields },
      { returnDocument: 'after' }
    );
    if (!updated) {
      throw new AuthRepositoryError('INVALID_GUEST_SECRET', 'Invalid guest credentials.', 401);
    }
    return updated;
  }

  public async registerAccount(params: { username: string; password: string; displayName?: string }): Promise<UserDocument> {
    const uCheck = validateUsernameInput(params.username);
    if (!uCheck.ok) {
      throw new AuthRepositoryError('INVALID_USERNAME', uCheck.error, 400);
    }
    const pCheck = validatePasswordInput(params.password);
    if (!pCheck.ok) {
      throw new AuthRepositoryError('INVALID_PASSWORD', pCheck.error, 400);
    }

    let displayName = uCheck.username;
    if (params.displayName !== undefined && params.displayName.trim().length > 0) {
      const dCheck = validateDisplayNameInput(params.displayName);
      if (!dCheck.ok) {
        throw new AuthRepositoryError('INVALID_DISPLAY_NAME', dCheck.error, 400);
      }
      displayName = dCheck.displayName;
    }

    const passwordHash = await bcrypt.hash(pCheck.password, BCRYPT_COST);
    const now = new Date();
    const doc: UserDocument = {
      _id: `usr_${crypto.randomBytes(12).toString('hex')}`,
      type: 'account',
      username: uCheck.username,
      usernameLower: uCheck.usernameLower,
      displayName,
      avatarUrl: null,
      passwordHash,
      guestSecretHash: null,
      tokenVersion: 1,
      createdAt: now,
      lastSeenAt: now,
      activeRoomCode: null,
      discordId: null,
      googleId: null,
    };

    try {
      await this.col.insertOne(doc);
      return doc;
    } catch (err: any) {
      if (err?.code === 11000) {
        throw new AuthRepositoryError('USERNAME_TAKEN', 'That username is already taken.', 409);
      }
      throw err;
    }
  }

  public async authenticateAccount(params: { username: string; password: string }): Promise<UserDocument> {
    const rawUser = typeof params.username === 'string' ? params.username.trim() : '';
    const rawPass = typeof params.password === 'string' ? params.password : '';
    if (!rawUser || !rawPass) {
      throw new AuthRepositoryError('INVALID_CREDENTIALS', 'Wrong username or password.', 401);
    }

    const user = await this.col.findOne({
      type: 'account',
      usernameLower: rawUser.toLowerCase(),
    });

    if (!user || !user.passwordHash) {
      // Constant-time mitigation against username enumeration
      await bcrypt.compare(rawPass, await getDummyBcryptHash());
      throw new AuthRepositoryError('INVALID_CREDENTIALS', 'Wrong username or password.', 401);
    }

    const matches = await bcrypt.compare(rawPass, user.passwordHash);
    if (!matches) {
      throw new AuthRepositoryError('INVALID_CREDENTIALS', 'Wrong username or password.', 401);
    }

    const now = new Date();
    const updated = await this.col.findOneAndUpdate(
      { _id: user._id },
      { $set: { lastSeenAt: now } },
      { returnDocument: 'after' }
    );
    return updated ?? { ...user, lastSeenAt: now };
  }

  public async upgradeGuestToAccount(params: {
    userId: string;
    username: string;
    password: string;
    displayName?: string;
  }): Promise<UserDocument> {
    const uCheck = validateUsernameInput(params.username);
    if (!uCheck.ok) {
      throw new AuthRepositoryError('INVALID_USERNAME', uCheck.error, 400);
    }
    const pCheck = validatePasswordInput(params.password);
    if (!pCheck.ok) {
      throw new AuthRepositoryError('INVALID_PASSWORD', pCheck.error, 400);
    }

    const existing = await this.col.findOne({ _id: params.userId });
    if (!existing || existing.type !== 'guest') {
      throw new AuthRepositoryError('NOT_A_GUEST', 'Only guest profiles can be upgraded to a full account.', 400);
    }

    let displayName = existing.displayName || uCheck.username;
    if (params.displayName !== undefined && params.displayName.trim().length > 0) {
      const dCheck = validateDisplayNameInput(params.displayName);
      if (!dCheck.ok) {
        throw new AuthRepositoryError('INVALID_DISPLAY_NAME', dCheck.error, 400);
      }
      displayName = dCheck.displayName;
    }

    const passwordHash = await bcrypt.hash(pCheck.password, BCRYPT_COST);
    const now = new Date();

    try {
      const updated = await this.col.findOneAndUpdate(
        { _id: params.userId, type: 'guest' },
        {
          $set: {
            type: 'account',
            username: uCheck.username,
            usernameLower: uCheck.usernameLower,
            displayName,
            passwordHash,
            guestSecretHash: null,
            lastSeenAt: now,
          },
          $unset: { guestExpiresAt: '' },
          $inc: { tokenVersion: 1 },
        },
        { returnDocument: 'after' }
      );
      if (!updated) {
        throw new AuthRepositoryError('NOT_A_GUEST', 'Guest profile no longer eligible for upgrade.', 409);
      }
      return updated;
    } catch (err: any) {
      if (err?.code === 11000) {
        throw new AuthRepositoryError('USERNAME_TAKEN', 'That username is already taken.', 409);
      }
      throw err;
    }
  }

  public async upsertDiscordUser(params: {
    discordId: string;
    username: string;
    displayName: string;
    avatarUrl?: string | null;
  }): Promise<UserDocument> {
    const cleanId = params.discordId.trim();
    if (!cleanId) {
      throw new AuthRepositoryError('INVALID_DISCORD_USER', 'Discord identity missing id.', 400);
    }
    const now = new Date();
    const docId = `dsc_${cleanId}`;

    const updated = await this.col.findOneAndUpdate(
      { _id: docId },
      {
        $set: {
          displayName: params.displayName,
          avatarUrl: params.avatarUrl ?? null,
          lastSeenAt: now,
          discordId: cleanId,
        },
        $setOnInsert: {
          _id: docId,
          type: 'discord',
          username: params.username,
          usernameLower: null,
          passwordHash: null,
          guestSecretHash: null,
          tokenVersion: 1,
          createdAt: now,
          activeRoomCode: null,
          googleId: null,
        },
      },
      { upsert: true, returnDocument: 'after' }
    );
    return updated!;
  }

  public async updateDisplayName(userId: string, displayName: string): Promise<UserDocument | null> {
    const check = validateDisplayNameInput(displayName);
    if (!check.ok) {
      throw new AuthRepositoryError('INVALID_DISPLAY_NAME', check.error, 400);
    }
    return this.col.findOneAndUpdate(
      { _id: userId },
      { $set: { displayName: check.displayName, lastSeenAt: new Date() } },
      { returnDocument: 'after' }
    );
  }

  public async touchUserActivity(userId: string, activeRoomCode?: string | null): Promise<void> {
    const doc = await this.col.findOne({ _id: userId }, { projection: { type: 1, lastSeenAt: 1, guestExpiresAt: 1 } });
    if (!doc) return;
    const now = new Date();
    const setFields: Partial<UserDocument> = {
      lastSeenAt: now,
    };
    if (activeRoomCode !== undefined) {
      setFields.activeRoomCode = activeRoomCode;
    }
    if (doc.type === 'guest' && (!doc.guestExpiresAt || now.getTime() - doc.lastSeenAt.getTime() >= HOUR_MS)) {
      setFields.guestExpiresAt = new Date(now.getTime() + getGuestRetentionMs());
    }
    await this.col.updateOne({ _id: userId }, { $set: setFields });
  }

  public async bumpTokenVersion(userId: string): Promise<number> {
    const updated = await this.col.findOneAndUpdate(
      { _id: userId },
      { $inc: { tokenVersion: 1 }, $set: { lastSeenAt: new Date() } },
      { returnDocument: 'after', projection: { tokenVersion: 1 } }
    );
    return updated?.tokenVersion ?? 1;
  }
}

/**
 * In-memory mirror implementing the exact same validation, hashing, uniqueness,
 * and upgrade semantics for offline unit tests when no MongoDB URI is supplied.
 */
export class MemoryUsersRepository implements IUsersRepository {
  private users = new Map<string, UserDocument>();
  private usernameIndex = new Map<string, string>(); // usernameLower -> _id

  public async findById(userId: string): Promise<UserDocument | null> {
    return this.users.get(userId) ?? null;
  }

  public async registerGuest(params: { guestId: string; guestSecret: string; displayName?: string }): Promise<UserDocument> {
    const { guestId, guestSecret, displayName } = validateGuestCredentials(
      params.guestId,
      params.guestSecret,
      params.displayName
    );
    if (this.users.has(guestId)) {
      throw new AuthRepositoryError('GUEST_ID_EXISTS', 'Guest identity already registered. Use session exchange instead.', 409);
    }
    const now = new Date();
    const doc: UserDocument = {
      _id: guestId,
      type: 'guest',
      username: null,
      usernameLower: null,
      displayName,
      avatarUrl: null,
      passwordHash: null,
      guestSecretHash: hashGuestSecret(guestSecret),
      tokenVersion: 1,
      createdAt: now,
      lastSeenAt: now,
      guestExpiresAt: new Date(now.getTime() + getGuestRetentionMs()),
      activeRoomCode: null,
      discordId: null,
      googleId: null,
    };
    this.users.set(guestId, doc);
    return doc;
  }

  public async exchangeGuestSecret(params: {
    guestId: string;
    guestSecret: string;
    displayName?: string;
  }): Promise<UserDocument> {
    const { guestId, guestSecret } = validateGuestCredentials(params.guestId, params.guestSecret);
    const existing = this.users.get(guestId);
    if (!existing) {
      throw new AuthRepositoryError('GUEST_NOT_FOUND', 'Guest session not found. Please start a new session.', 401);
    }
    if (existing.type !== 'guest' || !existing.guestSecretHash) {
      throw new AuthRepositoryError(
        'GUEST_SECRET_INVALIDATED',
        'This guest profile was upgraded to an account. Please log in with your username and password.',
        401
      );
    }
    if (!verifyGuestSecretConstantTime(guestSecret, existing.guestSecretHash)) {
      throw new AuthRepositoryError('INVALID_GUEST_SECRET', 'Invalid guest credentials.', 401);
    }
    const now = new Date();
    if (params.displayName !== undefined) {
      const check = validateDisplayNameInput(params.displayName);
      if (check.ok) existing.displayName = check.displayName;
    }
    if (!existing.guestExpiresAt || now.getTime() - existing.lastSeenAt.getTime() >= HOUR_MS) {
      existing.guestExpiresAt = new Date(now.getTime() + getGuestRetentionMs());
    }
    existing.lastSeenAt = now;
    return existing;
  }

  public async registerAccount(params: { username: string; password: string; displayName?: string }): Promise<UserDocument> {
    const uCheck = validateUsernameInput(params.username);
    if (!uCheck.ok) {
      throw new AuthRepositoryError('INVALID_USERNAME', uCheck.error, 400);
    }
    const pCheck = validatePasswordInput(params.password);
    if (!pCheck.ok) {
      throw new AuthRepositoryError('INVALID_PASSWORD', pCheck.error, 400);
    }
    let displayName = uCheck.username;
    if (params.displayName !== undefined && params.displayName.trim().length > 0) {
      const dCheck = validateDisplayNameInput(params.displayName);
      if (!dCheck.ok) {
        throw new AuthRepositoryError('INVALID_DISPLAY_NAME', dCheck.error, 400);
      }
      displayName = dCheck.displayName;
    }

    const passwordHash = await bcrypt.hash(pCheck.password, BCRYPT_COST);
    // Atomic check right after async hash (simulates Mongo unique index race!)
    if (this.usernameIndex.has(uCheck.usernameLower)) {
      throw new AuthRepositoryError('USERNAME_TAKEN', 'That username is already taken.', 409);
    }

    const now = new Date();
    const doc: UserDocument = {
      _id: `usr_${crypto.randomBytes(12).toString('hex')}`,
      type: 'account',
      username: uCheck.username,
      usernameLower: uCheck.usernameLower,
      displayName,
      avatarUrl: null,
      passwordHash,
      guestSecretHash: null,
      tokenVersion: 1,
      createdAt: now,
      lastSeenAt: now,
      activeRoomCode: null,
      discordId: null,
      googleId: null,
    };
    this.usernameIndex.set(uCheck.usernameLower, doc._id);
    this.users.set(doc._id, doc);
    return doc;
  }

  public async authenticateAccount(params: { username: string; password: string }): Promise<UserDocument> {
    const rawUser = typeof params.username === 'string' ? params.username.trim() : '';
    const rawPass = typeof params.password === 'string' ? params.password : '';
    if (!rawUser || !rawPass) {
      throw new AuthRepositoryError('INVALID_CREDENTIALS', 'Wrong username or password.', 401);
    }
    const uid = this.usernameIndex.get(rawUser.toLowerCase());
    const user = uid ? this.users.get(uid) : undefined;
    if (!user || !user.passwordHash) {
      await bcrypt.compare(rawPass, await getDummyBcryptHash());
      throw new AuthRepositoryError('INVALID_CREDENTIALS', 'Wrong username or password.', 401);
    }
    const matches = await bcrypt.compare(rawPass, user.passwordHash);
    if (!matches) {
      throw new AuthRepositoryError('INVALID_CREDENTIALS', 'Wrong username or password.', 401);
    }
    user.lastSeenAt = new Date();
    return user;
  }

  public async upgradeGuestToAccount(params: {
    userId: string;
    username: string;
    password: string;
    displayName?: string;
  }): Promise<UserDocument> {
    const uCheck = validateUsernameInput(params.username);
    if (!uCheck.ok) {
      throw new AuthRepositoryError('INVALID_USERNAME', uCheck.error, 400);
    }
    const pCheck = validatePasswordInput(params.password);
    if (!pCheck.ok) {
      throw new AuthRepositoryError('INVALID_PASSWORD', pCheck.error, 400);
    }
    const existing = this.users.get(params.userId);
    if (!existing || existing.type !== 'guest') {
      throw new AuthRepositoryError('NOT_A_GUEST', 'Only guest profiles can be upgraded to a full account.', 400);
    }
    let displayName = existing.displayName || uCheck.username;
    if (params.displayName !== undefined && params.displayName.trim().length > 0) {
      const dCheck = validateDisplayNameInput(params.displayName);
      if (!dCheck.ok) {
        throw new AuthRepositoryError('INVALID_DISPLAY_NAME', dCheck.error, 400);
      }
      displayName = dCheck.displayName;
    }

    const passwordHash = await bcrypt.hash(pCheck.password, BCRYPT_COST);
    if (this.usernameIndex.has(uCheck.usernameLower)) {
      throw new AuthRepositoryError('USERNAME_TAKEN', 'That username is already taken.', 409);
    }

    existing.type = 'account';
    existing.username = uCheck.username;
    existing.usernameLower = uCheck.usernameLower;
    existing.displayName = displayName;
    existing.passwordHash = passwordHash;
    existing.guestSecretHash = null;
    existing.guestExpiresAt = null;
    existing.lastSeenAt = new Date();
    existing.tokenVersion += 1;
    this.usernameIndex.set(uCheck.usernameLower, existing._id);
    return existing;
  }

  public async upsertDiscordUser(params: {
    discordId: string;
    username: string;
    displayName: string;
    avatarUrl?: string | null;
  }): Promise<UserDocument> {
    const cleanId = params.discordId.trim();
    if (!cleanId) {
      throw new AuthRepositoryError('INVALID_DISCORD_USER', 'Discord identity missing id.', 400);
    }
    const docId = `dsc_${cleanId}`;
    const existing = this.users.get(docId);
    const now = new Date();
    if (existing) {
      existing.displayName = params.displayName;
      existing.avatarUrl = params.avatarUrl ?? null;
      existing.lastSeenAt = now;
      return existing;
    }
    const doc: UserDocument = {
      _id: docId,
      type: 'discord',
      username: params.username,
      usernameLower: null,
      displayName: params.displayName,
      avatarUrl: params.avatarUrl ?? null,
      passwordHash: null,
      guestSecretHash: null,
      tokenVersion: 1,
      createdAt: now,
      lastSeenAt: now,
      activeRoomCode: null,
      discordId: cleanId,
      googleId: null,
    };
    this.users.set(docId, doc);
    return doc;
  }

  public async updateDisplayName(userId: string, displayName: string): Promise<UserDocument | null> {
    const check = validateDisplayNameInput(displayName);
    if (!check.ok) {
      throw new AuthRepositoryError('INVALID_DISPLAY_NAME', check.error, 400);
    }
    const doc = this.users.get(userId);
    if (!doc) return null;
    doc.displayName = check.displayName;
    doc.lastSeenAt = new Date();
    return doc;
  }

  public async touchUserActivity(userId: string, activeRoomCode?: string | null): Promise<void> {
    const doc = this.users.get(userId);
    if (!doc) return;
    const now = new Date();
    if (activeRoomCode !== undefined) {
      doc.activeRoomCode = activeRoomCode;
    }
    if (doc.type === 'guest' && (!doc.guestExpiresAt || now.getTime() - doc.lastSeenAt.getTime() >= HOUR_MS)) {
      doc.guestExpiresAt = new Date(now.getTime() + getGuestRetentionMs());
    }
    doc.lastSeenAt = now;
  }

  public async bumpTokenVersion(userId: string): Promise<number> {
    const doc = this.users.get(userId);
    if (!doc) return 1;
    doc.tokenVersion += 1;
    doc.lastSeenAt = new Date();
    return doc.tokenVersion;
  }
}
