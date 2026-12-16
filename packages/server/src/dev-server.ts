import http from 'http';
import dotenv from 'dotenv';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';
import { RoomManager, RoomConnection } from './rooms/RoomManager.js';
import { ServerMessage, AuthUserProfile, compactRoomStateForWire } from '@ipl-mock-auction/shared';
import {
  VerifiedSender,
  hasSensitiveAuthInUrl,
  resolveClientIp,
  resolveHttpSender,
  verifyWsAuthToken,
} from './auth/connectionIdentity.js';
import { AuthLockoutTracker, SessionService, validateProductionJwtSecret } from './auth/sessionService.js';
import {
  AuthRepositoryError,
  IUsersRepository,
  MemoryUsersRepository,
  MongoUsersRepository,
  toPublicUserProfile,
} from './db/usersRepository.js';
import {
  IRoomsRepository,
  MemoryRoomsRepository,
  MongoRoomsRepository,
  deserializeDocumentToRoomState,
} from './db/roomsRepository.js';
import { RoomPersistenceQueue } from './db/roomPersistence.js';
import { closeMongoPool, getMongoDb, isMongoConfigured } from './db/mongo.js';
import {
  MAX_WS_PAYLOAD_BYTES,
  MAX_HTTP_BODY_BYTES,
  parseAndValidateClientMessage,
  readHttpJsonBody,
  validatePartialConfig,
  SlidingWindowRateLimiter,
} from './validation/messages.js';

// Load .env from project root when present locally
dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

const PORT = Number(process.env.PORT) || 8787;
const HOST = process.env.HOST || '0.0.0.0';
const DEFAULT_CLIENT_ID = process.env.DISCORD_CLIENT_ID || process.env.VITE_DISCORD_CLIENT_ID || '1559598149952217168';

export interface CreateServerOptions {
  roomManager?: RoomManager;
  usersRepo?: IUsersRepository;
  roomsRepo?: IRoomsRepository;
  roomPersistence?: RoomPersistenceQueue;
  sessionService?: SessionService;
  authLockout?: AuthLockoutTracker;
  discordFetch?: typeof fetch;
  discordClientId?: string;
  discordClientSecret?: string;
  wsAuthTimeoutMs?: number;
  trustProxyHops?: number;
}

function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function asString(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function asOptionalString(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

export function createAuctionHttpServer(options: CreateServerOptions = {}) {
  const roomManager = options.roomManager ?? RoomManager.getInstance();
  const usersRepo = options.usersRepo ?? new MemoryUsersRepository();
  const roomsRepo = options.roomsRepo ?? (roomManager.getPersistence()?.getRepository() || new MemoryRoomsRepository());
  const roomPersistence =
    options.roomPersistence ??
    roomManager.getPersistence() ??
    new RoomPersistenceQueue(roomsRepo);
  roomManager.setPersistence(roomPersistence);

  const sessionService = options.sessionService ?? new SessionService();
  const authLockout = options.authLockout ?? new AuthLockoutTracker();
  const discordFetch = options.discordFetch ?? fetch;
  const discordClientId = options.discordClientId ?? DEFAULT_CLIENT_ID;
  const discordClientSecret = options.discordClientSecret ?? process.env.DISCORD_CLIENT_SECRET;
  const wsAuthTimeoutMs = options.wsAuthTimeoutMs ?? 5000;

  const httpRateLimiter = new SlidingWindowRateLimiter();
  const wsRateLimiter = new SlidingWindowRateLimiter();
  const bidRateLimiter = new SlidingWindowRateLimiter();

  const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (hasSensitiveAuthInUrl(req)) {
      sendJson(res, 400, {
        code: 'URL_TOKEN_FORBIDDEN',
        error: 'Session tokens and secrets must never be placed in URLs or query strings.',
      });
      return;
    }

    const clientIp = resolveClientIp(req, options.trustProxyHops);
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

    if (url.pathname === '/' || url.pathname === '/api/health') {
      sendJson(res, 200, { status: 'ok', service: 'bidxi-auction-server' });
      return;
    }

    // -------------------------------------------------------------------------
    // Auth Routes (Website Guest, Register, Login, Refresh, Logout, Upgrade)
    // -------------------------------------------------------------------------
    if (url.pathname === '/api/auth/guest' && req.method === 'POST') {
      if (!httpRateLimiter.allow(`auth-guest:${clientIp}`, 30, 60_000)) {
        sendJson(res, 429, { code: 'RATE_LIMITED', error: 'Too many guest registrations. Wait a moment.' });
        return;
      }
      const bodyRes = await readHttpJsonBody(req, MAX_HTTP_BODY_BYTES);
      if (!bodyRes.ok) {
        sendJson(res, bodyRes.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { code: bodyRes.code, error: bodyRes.error });
        return;
      }
      try {
        const user = await usersRepo.registerGuest({
          guestId: asString(bodyRes.data.guestId),
          guestSecret: asString(bodyRes.data.guestSecret),
          displayName: asOptionalString(bodyRes.data.displayName),
        });
        const session = sessionService.issueSession(user);
        sendJson(res, 201, session);
      } catch (err: any) {
        if (err instanceof AuthRepositoryError) {
          sendJson(res, err.status, { code: err.code, error: err.message });
          return;
        }
        sendJson(res, 500, { code: 'AUTH_ERROR', error: 'Unable to create guest profile.' });
      }
      return;
    }

    if (url.pathname === '/api/auth/guest/session' && req.method === 'POST') {
      if (!httpRateLimiter.allow(`auth-guest-ex:${clientIp}`, 40, 60_000)) {
        sendJson(res, 429, { code: 'RATE_LIMITED', error: 'Too many requests. Please wait a moment.' });
        return;
      }
      const bodyRes = await readHttpJsonBody(req, MAX_HTTP_BODY_BYTES);
      if (!bodyRes.ok) {
        sendJson(res, bodyRes.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { code: bodyRes.code, error: bodyRes.error });
        return;
      }
      try {
        const user = await usersRepo.exchangeGuestSecret({
          guestId: asString(bodyRes.data.guestId),
          guestSecret: asString(bodyRes.data.guestSecret),
          displayName: asOptionalString(bodyRes.data.displayName),
        });
        const session = sessionService.issueSession(user);
        sendJson(res, 200, session);
      } catch (err: any) {
        if (err instanceof AuthRepositoryError) {
          sendJson(res, err.status, { code: err.code, error: err.message });
          return;
        }
        sendJson(res, 500, { code: 'AUTH_ERROR', error: 'Unable to restore guest session.' });
      }
      return;
    }

    if (url.pathname === '/api/auth/register' && req.method === 'POST') {
      if (!httpRateLimiter.allow(`auth-reg:${clientIp}`, 15, 60_000)) {
        sendJson(res, 429, { code: 'RATE_LIMITED', error: 'Too many registration attempts. Wait a minute.' });
        return;
      }
      const bodyRes = await readHttpJsonBody(req, MAX_HTTP_BODY_BYTES);
      if (!bodyRes.ok) {
        sendJson(res, bodyRes.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { code: bodyRes.code, error: bodyRes.error });
        return;
      }
      try {
        const user = await usersRepo.registerAccount({
          username: asString(bodyRes.data.username),
          password: asString(bodyRes.data.password),
          displayName: asOptionalString(bodyRes.data.displayName),
        });
        const session = sessionService.issueSession(user);
        sendJson(res, 201, session);
      } catch (err: any) {
        if (err instanceof AuthRepositoryError) {
          sendJson(res, err.status, { code: err.code, error: err.message });
          return;
        }
        sendJson(res, 500, { code: 'AUTH_ERROR', error: 'Unable to register account.' });
      }
      return;
    }

    if (url.pathname === '/api/auth/login' && req.method === 'POST') {
      const bodyRes = await readHttpJsonBody(req, MAX_HTTP_BODY_BYTES);
      if (!bodyRes.ok) {
        if (!httpRateLimiter.allow(`auth-login-ip:${clientIp}`, 20, 60_000)) {
          sendJson(res, 429, { code: 'RATE_LIMITED', error: 'Too many login attempts from this network.' });
          return;
        }
        sendJson(res, bodyRes.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { code: bodyRes.code, error: bodyRes.error });
        return;
      }

      // Primary limit & lockout keyed strictly on lowercased username (spoofed XFF cannot bypass; isolated per user)
      const usernameLower = typeof bodyRes.data.username === 'string' ? bodyRes.data.username.trim().toLowerCase() : '';
      if (usernameLower) {
        const lock = authLockout.checkLocked(usernameLower);
        if (lock.locked) {
          sendJson(res, 429, {
            code: 'ACCOUNT_LOCKED',
            retryAfterSec: lock.retryAfterSec,
            error: `Too many failed attempts. Account temporarily locked for ${Math.ceil(lock.retryAfterSec / 60)} min.`,
          });
          return;
        }
        if (!httpRateLimiter.allow(`auth-login-user:${usernameLower}`, 10, 60_000)) {
          sendJson(res, 429, {
            code: 'RATE_LIMITED',
            error: 'Too many login attempts for this username. Wait a moment.',
          });
          return;
        }
      }

      // Secondary limit keyed on resolved client IP (guards against credential stuffing across many usernames)
      if (!httpRateLimiter.allow(`auth-login-ip:${clientIp}`, 20, 60_000)) {
        sendJson(res, 429, { code: 'RATE_LIMITED', error: 'Too many login attempts from this network.' });
        return;
      }

      try {
        const user = await usersRepo.authenticateAccount({
          username: asString(bodyRes.data.username),
          password: asString(bodyRes.data.password),
        });
        if (usernameLower) {
          authLockout.clear(usernameLower);
        }
        const session = sessionService.issueSession(user);
        sendJson(res, 200, session);
      } catch (err: any) {
        if (usernameLower) {
          const lockState = authLockout.recordFailure(usernameLower);
          if (lockState.locked) {
            sendJson(res, 429, {
              code: 'ACCOUNT_LOCKED',
              retryAfterSec: lockState.retryAfterSec,
              error: 'Too many failed login attempts. Please wait 5 minutes before trying again.',
            });
            return;
          }
        }
        if (err instanceof AuthRepositoryError) {
          sendJson(res, err.status, { code: err.code, error: err.message });
          return;
        }
        sendJson(res, 401, { code: 'INVALID_CREDENTIALS', error: 'Wrong username or password.' });
      }
      return;
    }

    if (url.pathname === '/api/auth/refresh' && req.method === 'POST') {
      const sender = await resolveHttpSender(req, sessionService, usersRepo);
      if (!sender) {
        sendJson(res, 401, { code: 'UNAUTHORIZED', error: 'Invalid or expired session token.' });
        return;
      }
      await usersRepo.touchUserActivity(sender.userId);
      const user = await usersRepo.findById(sender.userId);
      if (!user) {
        sendJson(res, 401, { code: 'UNAUTHORIZED', error: 'Account not found.' });
        return;
      }
      sendJson(res, 200, sessionService.issueSession(user));
      return;
    }

    if (url.pathname === '/api/auth/logout' && req.method === 'POST') {
      const sender = await resolveHttpSender(req, sessionService, usersRepo);
      if (!sender) {
        sendJson(res, 401, { code: 'UNAUTHORIZED', error: 'Invalid or missing session token.' });
        return;
      }
      await sessionService.revokeSessions(sender.userId, usersRepo);
      sendJson(res, 200, { success: true });
      return;
    }

    if (url.pathname === '/api/auth/upgrade' && req.method === 'POST') {
      if (!httpRateLimiter.allow(`auth-upgrade:${clientIp}`, 15, 60_000)) {
        sendJson(res, 429, { code: 'RATE_LIMITED', error: 'Too many upgrade requests. Wait a moment.' });
        return;
      }
      const sender = await resolveHttpSender(req, sessionService, usersRepo);
      if (!sender) {
        sendJson(res, 401, { code: 'UNAUTHORIZED', error: 'Valid guest session token is required.' });
        return;
      }
      const bodyRes = await readHttpJsonBody(req, MAX_HTTP_BODY_BYTES);
      if (!bodyRes.ok) {
        sendJson(res, bodyRes.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { code: bodyRes.code, error: bodyRes.error });
        return;
      }
      try {
        const upgraded = await usersRepo.upgradeGuestToAccount({
          userId: sender.userId,
          username: asString(bodyRes.data.username),
          password: asString(bodyRes.data.password),
          displayName: asOptionalString(bodyRes.data.displayName),
        });
        const session = sessionService.issueSession(upgraded);
        sendJson(res, 200, session);
      } catch (err: any) {
        if (err instanceof AuthRepositoryError) {
          sendJson(res, err.status, { code: err.code, error: err.message });
          return;
        }
        sendJson(res, 500, { code: 'UPGRADE_ERROR', error: 'Unable to upgrade guest profile.' });
      }
      return;
    }

    if (url.pathname === '/api/auth/profile' && req.method === 'PATCH') {
      const sender = await resolveHttpSender(req, sessionService, usersRepo);
      if (!sender) {
        sendJson(res, 401, { code: 'UNAUTHORIZED', error: 'Authentication required.' });
        return;
      }
      const bodyRes = await readHttpJsonBody(req, MAX_HTTP_BODY_BYTES);
      if (!bodyRes.ok) {
        sendJson(res, bodyRes.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { code: bodyRes.code, error: bodyRes.error });
        return;
      }
      try {
        const updated = await usersRepo.updateDisplayName(sender.userId, asString(bodyRes.data.displayName));
        if (!updated) {
          sendJson(res, 404, { code: 'USER_NOT_FOUND', error: 'Profile not found.' });
          return;
        }
        sendJson(res, 200, sessionService.issueSession(updated));
      } catch (err: any) {
        if (err instanceof AuthRepositoryError) {
          sendJson(res, err.status, { code: err.code, error: err.message });
          return;
        }
        sendJson(res, 500, { code: 'PROFILE_ERROR', error: 'Unable to update display name.' });
      }
      return;
    }

    // -------------------------------------------------------------------------
    // Authenticated Room & Active Match Routes (Verified Identity Only)
    // -------------------------------------------------------------------------
    if (url.pathname === '/api/rooms' && req.method === 'POST') {
      const sender = await resolveHttpSender(req, sessionService, usersRepo);
      if (!sender) {
        sendJson(res, 401, { code: 'UNAUTHORIZED', error: 'Authentication required to create a room.' });
        return;
      }
      if (!httpRateLimiter.allow(`create:${sender.userId}`, 15, 60_000)) {
        sendJson(res, 429, { code: 'RATE_LIMITED', error: 'Too many room creation requests. Wait a moment.' });
        return;
      }

      const bodyRes = await readHttpJsonBody(req, MAX_HTTP_BODY_BYTES);
      if (!bodyRes.ok) {
        sendJson(res, bodyRes.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { code: bodyRes.code, error: bodyRes.error });
        return;
      }

      let configPatch: ReturnType<typeof validatePartialConfig> | null = null;
      if (bodyRes.data.config !== undefined) {
        configPatch = validatePartialConfig(bodyRes.data.config);
        if (!configPatch.ok) {
          sendJson(res, 400, { code: configPatch.code, error: configPatch.error });
          return;
        }
      }

      const requestedCode = typeof bodyRes.data.roomCode === 'string' && bodyRes.data.roomCode.trim()
        ? bodyRes.data.roomCode.trim().toUpperCase()
        : undefined;

      try {
        // Authoritative hostId ALWAYS comes from verified JWT sender, never body.hostId
        const room = roomManager.createRoom(
          sender.userId,
          requestedCode,
          configPatch?.ok ? configPatch.data : undefined,
          undefined,
          sender.username
        );
        usersRepo.touchUserActivity(sender.userId, room.state.roomCode).catch(() => {});
        sendJson(res, 200, {
          success: true,
          roomId: room.state.roomId,
          roomCode: room.state.roomCode,
          state: compactRoomStateForWire(room.state),
        });
      } catch (err: any) {
        sendJson(res, 409, { code: 'ROOM_CREATE_FAILED', error: err.message });
      }
      return;
    }

    if (url.pathname === '/api/user/active-match' && req.method === 'GET') {
      const sender = await resolveHttpSender(req, sessionService, usersRepo);
      if (!sender) {
        sendJson(res, 401, { code: 'UNAUTHORIZED', error: 'Authentication required.' });
        return;
      }

      // Indexed DB lookup on `participants.userId` + `status` first, paired with live authoritative memory room
      const indexedDoc = await roomsRepo.findActiveRoomForUser(sender.userId).catch(() => null);
      if (indexedDoc) {
        const liveRoom = roomManager.getRoomByCode(indexedDoc.code);
        if (liveRoom) {
          sendJson(res, 200, {
            hasActiveMatch: true,
            roomCode: liveRoom.state.roomCode,
            phase: liveRoom.state.phase,
            state: compactRoomStateForWire(liveRoom.state),
          });
          return;
        }
      }

      const ongoingRoom = roomManager.findOngoingRoomForUser(sender.userId);
      if (ongoingRoom) {
        sendJson(res, 200, {
          hasActiveMatch: true,
          roomCode: ongoingRoom.state.roomCode,
          phase: ongoingRoom.state.phase,
          state: compactRoomStateForWire(ongoingRoom.state),
        });
        return;
      }
      sendJson(res, 200, { hasActiveMatch: false });
      return;
    }

    if (url.pathname === '/api/user/past-rooms' && req.method === 'GET') {
      const sender = await resolveHttpSender(req, sessionService, usersRepo);
      if (!sender) {
        sendJson(res, 401, { code: 'UNAUTHORIZED', error: 'Authentication required.' });
        return;
      }
      const rooms = await roomsRepo.findPastRoomsForUser(sender.userId).catch(() => []);
      sendJson(res, 200, { rooms });
      return;
    }

    if (url.pathname.startsWith('/api/rooms/') && req.method === 'GET') {
      const sender = await resolveHttpSender(req, sessionService, usersRepo);
      if (!sender) {
        sendJson(res, 401, { code: 'UNAUTHORIZED', error: 'Authentication required.' });
        return;
      }
      const code = url.pathname.replace('/api/rooms/', '').trim().toUpperCase();
      if (!code || code.length > 16) {
        sendJson(res, 400, { code: 'INVALID_ROOM_CODE', error: 'Invalid room code' });
        return;
      }
      const room = roomManager.getRoomByCode(code);
      if (room) {
        sendJson(res, 200, { success: true, state: compactRoomStateForWire(room.state) });
        return;
      }

      const persistedDoc = await roomsRepo.findByCode(code).catch(() => null);
      if (!persistedDoc) {
        sendJson(res, 404, { code: 'ROOM_NOT_FOUND', error: 'Room not found' });
        return;
      }

      const restoredState = deserializeDocumentToRoomState(persistedDoc);
      sendJson(res, 200, {
        success: true,
        archived: persistedDoc.status === 'COMPLETED',
        state: compactRoomStateForWire(restoredState),
      });
      return;
    }

    // -------------------------------------------------------------------------
    // Discord Activity Token Exchange + Server-Side /users/@me Verification
    // -------------------------------------------------------------------------
    if (url.pathname === '/api/token' && req.method === 'POST') {
      if (!httpRateLimiter.allow(`token:${clientIp}`, 20, 60_000)) {
        sendJson(res, 429, { code: 'RATE_LIMITED', error: 'Too many authentication attempts.' });
        return;
      }

      const bodyRes = await readHttpJsonBody(req, MAX_HTTP_BODY_BYTES);
      if (!bodyRes.ok) {
        sendJson(res, bodyRes.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { code: bodyRes.code, error: bodyRes.error });
        return;
      }

      const code = bodyRes.data.code;
      if (typeof code !== 'string' || !code.trim()) {
        sendJson(res, 400, { code: 'MISSING_CODE', error: 'Missing authorization code.' });
        return;
      }

      if (!discordClientSecret) {
        sendJson(res, 500, { code: 'SERVER_CONFIG_ERROR', error: 'Discord authentication is not configured on the server.' });
        return;
      }

      try {
        const tokenResponse = await discordFetch('https://discord.com/api/oauth2/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: discordClientId,
            client_secret: discordClientSecret,
            grant_type: 'authorization_code',
            code: code.trim(),
          }),
        });

        const tokenData: any = await tokenResponse.json().catch(() => null);
        if (!tokenResponse.ok || !tokenData?.access_token) {
          // Never forward raw Discord error details to client
          sendJson(res, 401, { code: 'DISCORD_AUTH_FAILED', error: 'Discord authorization failed.' });
          return;
        }

        const profileResponse = await discordFetch('https://discord.com/api/users/@me', {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${tokenData.access_token}`,
          },
        });

        const discordProfile: any = await profileResponse.json().catch(() => null);
        if (!profileResponse.ok || !discordProfile?.id) {
          sendJson(res, 401, { code: 'DISCORD_PROFILE_FAILED', error: 'Unable to verify Discord profile.' });
          return;
        }

        const discordId = String(discordProfile.id);
        const rawUsername = String(discordProfile.username || `discord_${discordId.slice(-4)}`);
        const displayName = String(discordProfile.global_name || discordProfile.username || 'Discord Manager');
        const avatarHash = typeof discordProfile.avatar === 'string' ? discordProfile.avatar : null;
        const avatarUrl = avatarHash
          ? `https://cdn.discordapp.com/avatars/${encodeURIComponent(discordId)}/${encodeURIComponent(avatarHash)}.png?size=64`
          : null;

        const discordUser = await usersRepo.upsertDiscordUser({
          discordId,
          username: rawUsername,
          displayName,
          avatarUrl,
        });
        const session = sessionService.issueSession(discordUser);

        sendJson(res, 200, {
          access_token: tokenData.access_token,
          sessionToken: session.token,
          expiresAt: session.expiresAt,
          user: session.user,
        });
      } catch {
        sendJson(res, 502, { code: 'DISCORD_UPSTREAM_ERROR', error: 'Authentication service temporarily unavailable.' });
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  });

  // ---------------------------------------------------------------------------
  // WebSocket Server (First-Message AUTH Protocol, Zero URL Tokens/UserIDs)
  // ---------------------------------------------------------------------------
  const wss = new WebSocketServer({
    server,
    maxPayload: MAX_WS_PAYLOAD_BYTES,
  });

  wss.on('connection', (ws: WebSocket, req) => {
    const sendError = (code: string, message: string) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ERROR', code, message } satisfies ServerMessage));
      }
    };

    if (hasSensitiveAuthInUrl(req)) {
      sendError('URL_TOKEN_FORBIDDEN', 'Session tokens must not be sent in URL or query parameters.');
      ws.close(4001, 'Token forbidden in URL');
      return;
    }

    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const roomCode = (url.searchParams.get('roomCode') || '').trim().toUpperCase();

    if (!roomCode || roomCode.length > 16) {
      sendError('INVALID_ROOM_CODE', 'Missing or invalid room code.');
      ws.close(4004, 'Invalid room code');
      return;
    }

    const initialRoom = roomManager.getRoomByCode(roomCode);
    if (!initialRoom) {
      sendError('ROOM_NOT_FOUND', `Room ${roomCode} was not found or has ended.`);
      ws.close(4004, 'Room not found');
      return;
    }

    let authenticatedSender: VerifiedSender | null = null;
    let activeConnection: RoomConnection | null = null;
    let authInFlight = false;
    const socketRateKey = `${roomCode}:${Math.random().toString(36).slice(2, 9)}`;

    const authTimeout = setTimeout(() => {
      if (!authenticatedSender) {
        sendError('AUTH_TIMEOUT', 'Authentication timeout: send AUTH message first.');
        ws.close(4001, 'Auth timeout');
      }
    }, wsAuthTimeoutMs);
    authTimeout.unref?.();

    const connection: RoomConnection = {
      userId: '',
      send: (msg: ServerMessage) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(msg));
        }
      },
      sendRaw: (rawJson: string) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(rawJson);
        }
      },
      close: (code = 4000, reason = 'Closed') => {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close(code, reason);
        }
      },
    };

    ws.on('message', async (raw: Buffer | string) => {
      if (!wsRateLimiter.allow(socketRateKey, 30, 2_000)) {
        sendError('RATE_LIMITED', 'Message rate limit exceeded. Slow down.');
        return;
      }

      const validated = parseAndValidateClientMessage(raw);
      if (!validated.ok) {
        sendError(validated.code, validated.error);
        return;
      }

      const msg = validated.data;

      if (!authenticatedSender) {
        if (msg.type !== 'AUTH') {
          sendError('AUTH_REQUIRED', 'First WebSocket message must be AUTH with a valid session token.');
          ws.close(4001, 'Auth required');
          return;
        }
        if (authInFlight) {
          return;
        }
        authInFlight = true;

        try {
          const verified = await verifyWsAuthToken(msg.token, sessionService, usersRepo);
          if (!verified) {
            sendError('INVALID_TOKEN', 'Invalid, expired, or revoked session token.');
            ws.close(4001, 'Invalid token');
            return;
          }

          if (ws.readyState !== WebSocket.OPEN) {
            return;
          }

          const room = roomManager.getRoomByCode(roomCode);
          if (!room) {
            sendError('ROOM_NOT_FOUND', `Room ${roomCode} was not found or has ended.`);
            ws.close(4004, 'Room not found');
            return;
          }

          clearTimeout(authTimeout);
          authenticatedSender = verified;
          connection.userId = verified.userId;
          activeConnection = connection;

          const admitted = room.addConnection(verified.userId, connection);
          if (!admitted) {
            return;
          }

          const userDoc = await usersRepo.findById(verified.userId);
          const profile: AuthUserProfile = userDoc
            ? toPublicUserProfile(userDoc)
            : {
                userId: verified.userId,
                type: verified.accountType,
                username: null,
                displayName: verified.username,
                avatarUrl: verified.avatarUrl ?? null,
              };

          connection.send({ type: 'AUTH_OK', user: profile });
          usersRepo.touchUserActivity(verified.userId, roomCode).catch(() => {});
        } catch {
          sendError('AUTH_ERROR', 'Authentication verification failed.');
          ws.close(4001, 'Auth error');
        }
        return;
      }

      if (msg.type === 'AUTH') {
        // Ignore duplicate AUTH once socket is verified
        return;
      }

      const room = roomManager.getRoomByCode(roomCode);
      if (!room) {
        sendError('ROOM_NOT_FOUND', `Room ${roomCode} has ended.`);
        ws.close(4004, 'Room not found');
        return;
      }

      if (msg.type === 'PLACE_BID' && !bidRateLimiter.allow(`${roomCode}:${authenticatedSender.userId}`, 8, 1_500)) {
        connection.send({ type: 'BID_REJECTED', code: 'RATE_LIMITED', reason: 'Too many bids submitted too quickly.' });
        return;
      }

      if (msg.type === 'JOIN_ROOM' && msg.roomCode !== roomCode) {
        sendError('ROOM_MISMATCH', 'Joined room code does not match WebSocket room.');
        return;
      }

      room.handleMessage(authenticatedSender, msg);
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      wsRateLimiter.clear(socketRateKey);
      if (authenticatedSender && activeConnection) {
        bidRateLimiter.clear(`${roomCode}:${authenticatedSender.userId}`);
        const room = roomManager.getRoomByCode(roomCode);
        room?.handleSocketDisconnect(authenticatedSender.userId, activeConnection);
      }
    });
  });

  return { server, wss, usersRepo, roomsRepo, roomPersistence, sessionService };
}

export async function bootServer() {
  // Validate production signing secret before opening MongoDB connections or restoring rooms
  validateProductionJwtSecret();

  let usersRepo: IUsersRepository;
  let roomsRepo: IRoomsRepository;
  const roomManager = RoomManager.getInstance();

  if (isMongoConfigured()) {
    const db = await getMongoDb();
    usersRepo = new MongoUsersRepository(db);
    roomsRepo = new MongoRoomsRepository(db);
  } else {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('MONGODB_URI must be configured in production.');
    }
    console.warn('[MONGODB] MONGODB_URI not configured — using ephemeral in-memory users/rooms store for local dev.');
    usersRepo = new MemoryUsersRepository();
    roomsRepo = new MemoryRoomsRepository();
  }

  const roomPersistence = new RoomPersistenceQueue(roomsRepo);
  roomManager.setPersistence(roomPersistence);

  const staleThresholdMs = Number(process.env.ROOM_RESTORE_STALE_MS ?? 30_000);
  await roomManager.restoreUnfinishedRooms(
    Number.isFinite(staleThresholdMs) && staleThresholdMs >= 0 ? staleThresholdMs : 30_000
  );

  const { server, wss } = createAuctionHttpServer({
    roomManager,
    usersRepo,
    roomsRepo,
    roomPersistence,
  });

  let shuttingDown = false;
  const handleShutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[SHUTDOWN] Received ${signal}. Flushing room snapshots...`);
    try {
      await roomManager.flushPersistence(5000);
    } catch (err: any) {
      console.error('[SHUTDOWN] Persistence flush error:', err?.message || err);
    }
    wss.close();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeMongoPool().catch(() => {});
    process.exit(0);
  };

  process.on('SIGINT', () => void handleShutdown('SIGINT'));
  process.on('SIGTERM', () => void handleShutdown('SIGTERM'));

  server.listen(PORT, HOST, () => {
    console.log(`[AUTH SERVER & WS] Running on http://${HOST}:${PORT}`);
    if (!process.env.DISCORD_CLIENT_SECRET) {
      console.warn('[WARNING] DISCORD_CLIENT_SECRET is not set! Discord Activity token exchange will fail until configured.');
    } else {
      console.log(`[AUTH SERVER] Client ID: ${DEFAULT_CLIENT_ID} | Secret: configured`);
    }
  });
}

// Boot server when executed directly (avoid starting listener inside unit tests)
const isDirectRun = Boolean(
  process.argv[1] &&
  (process.argv[1].endsWith('dev-server.ts') || process.argv[1].endsWith('dev-server.js'))
);

if (isDirectRun) {
  bootServer().catch((err) => {
    console.error('[BOOT ERROR] Failed to start server:', err?.message || err);
    process.exit(1);
  });
}
