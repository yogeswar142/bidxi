import test, { describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import { WebSocket } from 'ws';
import { ServerMessage } from '@ipl-mock-auction/shared';
import { bootServer, createAuctionHttpServer } from '../src/dev-server.js';
import { RoomManager } from '../src/rooms/RoomManager.js';
import { MemoryUsersRepository, MongoUsersRepository, hashGuestSecret } from '../src/db/usersRepository.js';
import { SessionService } from '../src/auth/sessionService.js';
import { getTrustProxyHops, resolveClientIp } from '../src/auth/connectionIdentity.js';
import {
  USER_INDEX_DEFINITIONS,
  assertSafeTestDatabase,
  closeMongoPool,
  getConfiguredMongoDbName,
  getMongoDb,
  isMongoConfigured,
} from '../src/db/mongo.js';

const TEST_MONGO_DB = process.env.MONGODB_TEST_DB?.trim() || 'bidxi_test';
process.env.MONGODB_DB = TEST_MONGO_DB;

const TEST_JWT_SECRET = 'bidxi-phase3-unit-test-secret-0123456789';

function httpRequest(
  server: http.Server,
  method: string,
  reqPath: string,
  body?: unknown,
  bearerToken?: string
): Promise<{ status: number; data: any }> {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      reject(new Error('Server not bound'));
      return;
    }
    const payload = body !== undefined ? JSON.stringify(body) : undefined;
    const headers: Record<string, string | number> = {};
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    if (bearerToken) {
      headers['Authorization'] = `Bearer ${bearerToken}`;
    }

    const req = http.request(
      {
        agent: false,
        hostname: '127.0.0.1',
        port: addr.port,
        path: reqPath,
        method,
        headers: Object.keys(headers).length > 0 ? headers : undefined,
      },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => (raw += chunk));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode || 500, data: raw ? JSON.parse(raw) : {} });
          } catch {
            resolve({ status: res.statusCode || 500, data: raw });
          }
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

class WsClientHelper {
  public ws: WebSocket;
  public queue: ServerMessage[] = [];
  private waiters: Array<(msg: ServerMessage) => void> = [];

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.on('message', (raw) => {
      const parsed = JSON.parse(raw.toString()) as ServerMessage;
      const waiter = this.waiters.shift();
      if (waiter) waiter(parsed);
      else this.queue.push(parsed);
    });
  }

  public waitForOpen(): Promise<void> {
    if (this.ws.readyState === WebSocket.OPEN) return Promise.resolve();
    return new Promise((resolve, reject) => {
      this.ws.once('open', () => resolve());
      this.ws.once('error', reject);
    });
  }

  public nextMessage(predicate?: (m: ServerMessage) => boolean, timeoutMs = 2500): Promise<ServerMessage> {
    if (predicate) {
      const idx = this.queue.findIndex(predicate);
      if (idx !== -1) {
        const [found] = this.queue.splice(idx, 1);
        return Promise.resolve(found);
      }
    } else if (this.queue.length > 0) {
      return Promise.resolve(this.queue.shift()!);
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WS message timeout')), timeoutMs);
      const waitFn = (msg: ServerMessage) => {
        if (!predicate || predicate(msg)) {
          clearTimeout(timer);
          resolve(msg);
        } else {
          this.queue.push(msg);
          this.waiters.push(waitFn);
        }
      };
      this.waiters.push(waitFn);
    });
  }

  public waitForClose(timeoutMs = 2500): Promise<{ code: number; reason: string }> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WS close timeout')), timeoutMs);
      this.ws.once('close', (code, reason) => {
        clearTimeout(timer);
        resolve({ code, reason: reason.toString() });
      });
    });
  }

  public send(msg: unknown) {
    this.ws.send(JSON.stringify(msg));
  }

  public close() {
    if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
      this.ws.close();
    }
  }
}

describe('Phase 3: Authentication, Session Tokens, Discord Verification & DB Safety', () => {
  const manager = RoomManager.getInstance();

  beforeEach(() => {
    manager.clearAllForTest();
  });

  afterEach(() => {
    manager.clearAllForTest();
  });

  test('database safety guard refuses production database name bidxio and defaults locally to bidxi_dev', () => {
    const prev = process.env.MONGODB_DB;
    try {
      delete process.env.MONGODB_DB;
      assert.equal(getConfiguredMongoDbName(), 'bidxi_dev');
      assert.doesNotThrow(() => assertSafeTestDatabase('bidxi_dev'));
      assert.throws(() => assertSafeTestDatabase('bidxio'), /Refusing to run automated tests/);
      assert.throws(() => assertSafeTestDatabase('BIDXIO'), /Refusing to run automated tests/);
    } finally {
      if (prev === undefined) delete process.env.MONGODB_DB;
      else process.env.MONGODB_DB = prev;
    }
  });

  test('rejects missing, forged, tampered, expired, and logged-out tokens across HTTP and WebSocket', async () => {
    const usersRepo = new MemoryUsersRepository();
    const sessionService = new SessionService({ jwtSecret: TEST_JWT_SECRET, expiresIn: '1h' });
    const { server, wss } = createAuctionHttpServer({
      usersRepo,
      sessionService,
      wsAuthTimeoutMs: 120,
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const wsBase = `ws://127.0.0.1:${addr.port}`;

    try {
      // 1. Missing token rejected on protected REST routes
      assert.equal((await httpRequest(server, 'POST', '/api/rooms', { hostId: 'forged' })).status, 401);
      assert.equal((await httpRequest(server, 'GET', '/api/user/active-match?userId=forged')).status, 401);
      assert.equal((await httpRequest(server, 'GET', '/api/rooms/XI-1000')).status, 401);
      assert.equal((await httpRequest(server, 'POST', '/api/auth/refresh')).status, 401);
      assert.equal((await httpRequest(server, 'POST', '/api/auth/logout')).status, 401);
      assert.equal((await httpRequest(server, 'POST', '/api/auth/upgrade', { username: 'x', password: 'password123' })).status, 401);

      // 2. Register legitimate guest & create room
      const guestA = await httpRequest(server, 'POST', '/api/auth/guest', {
        guestId: 'gst_legitaa0001',
        guestSecret: 's'.repeat(40),
        displayName: 'LegitHost',
      });
      assert.equal(guestA.status, 201);
      const tokenA = guestA.data.token as string;
      const userAId = guestA.data.user.userId as string;

      // Forged hostId in body MUST be ignored in favor of verified JWT identity
      const roomRes = await httpRequest(
        server,
        'POST',
        '/api/rooms',
        { hostId: 'victim-host-999' },
        tokenA
      );
      assert.equal(roomRes.status, 200);
      assert.equal(roomRes.data.state.hostId, userAId);
      const roomCode = roomRes.data.roomCode as string;

      // Forged userId query param on active-match MUST be ignored (another user gets hasActiveMatch: false)
      const guestB = await httpRequest(server, 'POST', '/api/auth/guest', {
        guestId: 'gst_otherbb0002',
        guestSecret: 't'.repeat(40),
        displayName: 'OtherPlayer',
      });
      const tokenB = guestB.data.token as string;
      const forgedMatchRes = await httpRequest(
        server,
        'GET',
        `/api/user/active-match?userId=${encodeURIComponent(userAId)}`,
        undefined,
        tokenB
      );
      assert.equal(forgedMatchRes.status, 200);
      assert.equal(forgedMatchRes.data.hasActiveMatch, false);

      // 3. Wrong/tampered token & expired token rejected on REST and WS
      const wrongSecretToken = jwt.sign(
        { sub: userAId, typ: 'guest', usr: null, name: 'X', av: null, tv: 1 },
        'wrong-signing-secret-99999999999',
        { algorithm: 'HS256', expiresIn: '1h' }
      );
      const expiredToken = jwt.sign(
        { sub: userAId, typ: 'guest', usr: null, name: 'X', av: null, tv: 1 },
        TEST_JWT_SECRET,
        { algorithm: 'HS256', expiresIn: -30 }
      );

      assert.equal((await httpRequest(server, 'GET', `/api/rooms/${roomCode}`, undefined, wrongSecretToken)).status, 401);
      assert.equal((await httpRequest(server, 'GET', `/api/rooms/${roomCode}`, undefined, expiredToken)).status, 401);

      // WS: Sending JOIN_ROOM before AUTH is rejected (AUTH_REQUIRED, 4001)
      const noAuthWs = new WsClientHelper(`${wsBase}/api/ws?roomCode=${roomCode}`);
      await noAuthWs.waitForOpen();
      noAuthWs.send({ type: 'JOIN_ROOM', roomCode, user: { id: userAId, username: 'Spoof' } });
      const errNoAuth = await noAuthWs.nextMessage((m) => m.type === 'ERROR');
      assert.equal((errNoAuth as any).code, 'AUTH_REQUIRED');
      assert.equal((await noAuthWs.waitForClose()).code, 4001);

      // WS: Silent connection hits short auth timeout (AUTH_TIMEOUT, 4001)
      const silentWs = new WsClientHelper(`${wsBase}/api/ws?roomCode=${roomCode}`);
      await silentWs.waitForOpen();
      const timeoutErr = await silentWs.nextMessage((m) => m.type === 'ERROR');
      assert.equal((timeoutErr as any).code, 'AUTH_TIMEOUT');
      assert.equal((await silentWs.waitForClose()).code, 4001);

      // WS: Wrong token & expired token rejected
      for (const badToken of [wrongSecretToken, expiredToken]) {
        const badWs = new WsClientHelper(`${wsBase}/api/ws?roomCode=${roomCode}`);
        await badWs.waitForOpen();
        badWs.send({ type: 'AUTH', token: badToken });
        const err = await badWs.nextMessage((m) => m.type === 'ERROR');
        assert.equal((err as any).code, 'INVALID_TOKEN');
        assert.equal((await badWs.waitForClose()).code, 4001);
      }

      // 4. Logout invalidates token server-side immediately
      const logoutRes = await httpRequest(server, 'POST', '/api/auth/logout', undefined, tokenA);
      assert.equal(logoutRes.status, 200);
      assert.equal((await httpRequest(server, 'POST', '/api/auth/refresh', undefined, tokenA)).status, 401);
      assert.equal((await httpRequest(server, 'GET', `/api/rooms/${roomCode}`, undefined, tokenA)).status, 401);

      const revokedWs = new WsClientHelper(`${wsBase}/api/ws?roomCode=${roomCode}`);
      await revokedWs.waitForOpen();
      revokedWs.send({ type: 'AUTH', token: tokenA });
      const revErr = await revokedWs.nextMessage((m) => m.type === 'ERROR');
      assert.equal((revErr as any).code, 'INVALID_TOKEN');
      assert.equal((await revokedWs.waitForClose()).code, 4001);
    } finally {
      wss.close();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('tokens are never accepted in URLs and RoomClient never embeds tokens or userIds in WebSocket URLs', async () => {
    const usersRepo = new MemoryUsersRepository();
    const sessionService = new SessionService({ jwtSecret: TEST_JWT_SECRET });
    const { server, wss } = createAuctionHttpServer({ usersRepo, sessionService });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const wsBase = `ws://127.0.0.1:${addr.port}`;

    try {
      const httpUrlRes = await httpRequest(server, 'GET', '/api/health?token=secret-leak');
      assert.equal(httpUrlRes.status, 400);
      assert.equal(httpUrlRes.data.code, 'URL_TOKEN_FORBIDDEN');

      const wsLeak = new WsClientHelper(`${wsBase}/api/ws?roomCode=XI-1000&token=secret-leak`);
      const err = await wsLeak.nextMessage((m) => m.type === 'ERROR');
      assert.equal((err as any).code, 'URL_TOKEN_FORBIDDEN');
      assert.equal((await wsLeak.waitForClose()).code, 4001);

      // Static check: client WS transport never serializes token or userId into the WS URL
      const roomClientSrc = fs.readFileSync(
        path.resolve(process.cwd(), '../client/src/ws/roomClient.ts'),
        'utf8'
      );
      assert.equal(roomClientSrc.includes('userId='), false);
      assert.equal(roomClientSrc.includes('token='), false);
      assert.match(roomClientSrc, /type:\s*'AUTH'/);
    } finally {
      wss.close();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('guest secret hashing, exchange, replayed guest secret rejection, and guest-to-account upgrade', async () => {
    const usersRepo = new MemoryUsersRepository();
    const sessionService = new SessionService({ jwtSecret: TEST_JWT_SECRET });
    const { server, wss } = createAuctionHttpServer({ usersRepo, sessionService });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');

    try {
      const guestId = 'gst_replaytest01';
      const guestSecret = 'g'.repeat(48);

      const regRes = await httpRequest(server, 'POST', '/api/auth/guest', {
        guestId,
        guestSecret,
        displayName: 'GuestOne',
      });
      assert.equal(regRes.status, 201);
      const storedDoc = await usersRepo.findById(guestId);
      assert.ok(storedDoc);
      assert.equal(storedDoc.guestSecretHash, hashGuestSecret(guestSecret));
      assert.notEqual(storedDoc.guestSecretHash, guestSecret);

      // Replay attempt to overwrite an existing guestId rejected
      const replayReg = await httpRequest(server, 'POST', '/api/auth/guest', {
        guestId,
        guestSecret: 'z'.repeat(48),
      });
      assert.equal(replayReg.status, 409);
      assert.equal(replayReg.data.code, 'GUEST_ID_EXISTS');

      // Wrong secret exchange rejected
      const badExchange = await httpRequest(server, 'POST', '/api/auth/guest/session', {
        guestId,
        guestSecret: 'x'.repeat(48),
      });
      assert.equal(badExchange.status, 401);

      // Valid exchange succeeds
      const goodExchange = await httpRequest(server, 'POST', '/api/auth/guest/session', {
        guestId,
        guestSecret,
      });
      assert.equal(goodExchange.status, 200);
      const guestToken = goodExchange.data.token as string;

      // Guest creates a room so we can verify upgrade preserves room ownership
      const roomRes = await httpRequest(server, 'POST', '/api/rooms', {}, guestToken);
      assert.equal(roomRes.status, 200);
      const roomCode = roomRes.data.roomCode as string;
      const room = RoomManager.getInstance().getRoomByCode(roomCode)!;
      room.handleMessage(
        { userId: guestId, username: 'GuestOne', accountType: 'guest', isVerified: true },
        { type: 'JOIN_ROOM', roomCode, user: { id: guestId, username: 'GuestOne' } }
      );

      // Upgrade guest -> full account
      const upgradeRes = await httpRequest(
        server,
        'POST',
        '/api/auth/upgrade',
        { username: 'Upgraded_Ace', password: 'StrongPassword99!', displayName: 'Ace Owner' },
        guestToken
      );
      assert.equal(upgradeRes.status, 200);
      assert.equal(upgradeRes.data.user.userId, guestId);
      assert.equal(upgradeRes.data.user.type, 'account');
      assert.equal(upgradeRes.data.user.username, 'Upgraded_Ace');

      // Active match remains intact under exact same userId!
      const upgradedToken = upgradeRes.data.token as string;
      const matchRes = await httpRequest(server, 'GET', '/api/user/active-match', undefined, upgradedToken);
      assert.equal(matchRes.status, 200);
      assert.equal(matchRes.data.hasActiveMatch, true);
      assert.equal(matchRes.data.roomCode, roomCode);

      // Old guest token & replaying old guest secret MUST fail permanently after upgrade!
      assert.equal((await httpRequest(server, 'POST', '/api/auth/refresh', undefined, guestToken)).status, 401);
      const replaySecretAfterUpgrade = await httpRequest(server, 'POST', '/api/auth/guest/session', {
        guestId,
        guestSecret,
      });
      assert.equal(replaySecretAfterUpgrade.status, 401);
      assert.equal(replaySecretAfterUpgrade.data.code, 'GUEST_SECRET_INVALIDATED');

      // Upgraded user can log in via username/password cleanly
      const loginRes = await httpRequest(server, 'POST', '/api/auth/login', {
        username: 'upgraded_ace', // case-insensitive login
        password: 'StrongPassword99!',
      });
      assert.equal(loginRes.status, 200);
      assert.equal(loginRes.data.user.userId, guestId);
    } finally {
      wss.close();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('case-insensitive duplicate usernames, concurrent registration race, and brute-force lockout', async () => {
    const usersRepo = new MemoryUsersRepository();
    const sessionService = new SessionService({ jwtSecret: TEST_JWT_SECRET });
    const { server, wss } = createAuctionHttpServer({ usersRepo, sessionService });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      // 1. Register first account, then attempt duplicate with different casing
      const first = await httpRequest(server, 'POST', '/api/auth/register', {
        username: 'Captain_Kohli',
        password: 'Password1234',
      });
      assert.equal(first.status, 201);
      assert.equal(first.data.user.passwordHash, undefined);

      const dup = await httpRequest(server, 'POST', '/api/auth/register', {
        username: 'captain_kohli',
        password: 'Password1234',
      });
      assert.equal(dup.status, 409);
      assert.equal(dup.data.code, 'USERNAME_TAKEN');

      // 2. Two simultaneous registrations for the exact same username -> strictly ONE wins
      const [r1, r2] = await Promise.all([
        httpRequest(server, 'POST', '/api/auth/register', { username: 'Race_Winner_1', password: 'Password1234' }),
        httpRequest(server, 'POST', '/api/auth/register', { username: 'race_winner_1', password: 'Password1234' }),
      ]);
      const statuses = [r1.status, r2.status].sort();
      assert.deepEqual(statuses, [201, 409]);

      // 3. Repeated wrong passwords trigger lockout after 5 failures
      for (let i = 1; i <= 4; i++) {
        const failRes = await httpRequest(server, 'POST', '/api/auth/login', {
          username: 'Captain_Kohli',
          password: `WrongPassword_${i}`,
        });
        assert.equal(failRes.status, 401);
        assert.equal(failRes.data.error, 'Wrong username or password.');
      }

      // 5th failure locks account
      const fifth = await httpRequest(server, 'POST', '/api/auth/login', {
        username: 'Captain_Kohli',
        password: 'WrongPassword_5',
      });
      assert.equal(fifth.status, 429);
      assert.equal(fifth.data.code, 'ACCOUNT_LOCKED');

      // Even the CORRECT password is blocked while locked out
      const blockedValid = await httpRequest(server, 'POST', '/api/auth/login', {
        username: 'Captain_Kohli',
        password: 'Password1234',
      });
      assert.equal(blockedValid.status, 429);
      assert.equal(blockedValid.data.code, 'ACCOUNT_LOCKED');
    } finally {
      wss.close();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('Discord Activity /api/token verifies profile via /users/@me, issues JWT, and never leaks raw Discord errors', async () => {
    const usersRepo = new MemoryUsersRepository();
    const sessionService = new SessionService({ jwtSecret: TEST_JWT_SECRET });

    let mode: 'SUCCESS' | 'OAUTH_FAIL' | 'ME_FAIL' = 'SUCCESS';
    const mockedDiscordFetch: typeof fetch = async (input) => {
      const target = String(input);
      if (target.endsWith('/oauth2/token')) {
        if (mode === 'OAUTH_FAIL') {
          return new Response(JSON.stringify({ error: 'invalid_grant', secret_debug: 'RAW_DISCORD_ERROR_LEAK' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ access_token: 'discord-access-xyz', token_type: 'Bearer' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (target.endsWith('/users/@me')) {
        if (mode === 'ME_FAIL') {
          return new Response(JSON.stringify({ message: '401: Unauthorized RAW_ME_DEBUG' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            id: '987654321098765432',
            username: 'discord_captain',
            global_name: 'Discord Captain',
            avatar: 'avhash123',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error('Unexpected fetch URL: ' + target);
    };

    const { server, wss } = createAuctionHttpServer({
      usersRepo,
      sessionService,
      discordFetch: mockedDiscordFetch,
      discordClientSecret: 'mock-discord-client-secret',
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      // 1. Success path verifies /users/@me and issues sessionToken
      const okRes = await httpRequest(server, 'POST', '/api/token', {
        code: 'valid-code-123',
        userId: 'client-forged-id-should-be-ignored',
      });
      assert.equal(okRes.status, 200);
      assert.equal(okRes.data.access_token, 'discord-access-xyz');
      assert.equal(okRes.data.user.type, 'discord');
      assert.equal(okRes.data.user.userId, 'dsc_987654321098765432');
      assert.equal(okRes.data.user.displayName, 'Discord Captain');
      assert.ok(okRes.data.sessionToken);

      // Token works seamlessly for room creation using verified Discord user id
      const roomRes = await httpRequest(server, 'POST', '/api/rooms', {}, okRes.data.sessionToken);
      assert.equal(roomRes.status, 200);
      assert.equal(roomRes.data.state.hostId, 'dsc_987654321098765432');

      // 2. OAuth failure never leaks raw Discord error body
      mode = 'OAUTH_FAIL';
      const oauthErr = await httpRequest(server, 'POST', '/api/token', { code: 'bad-code' });
      assert.equal(oauthErr.status, 401);
      assert.equal(oauthErr.data.code, 'DISCORD_AUTH_FAILED');
      assert.equal(JSON.stringify(oauthErr.data).includes('RAW_DISCORD_ERROR_LEAK'), false);

      // 3. /users/@me failure never leaks raw Discord error body
      mode = 'ME_FAIL';
      const meErr = await httpRequest(server, 'POST', '/api/token', { code: 'valid-code' });
      assert.equal(meErr.status, 401);
      assert.equal(meErr.data.code, 'DISCORD_PROFILE_FAILED');
      assert.equal(JSON.stringify(meErr.data).includes('RAW_ME_DEBUG'), false);
    } finally {
      wss.close();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('enforces 72-byte bcrypt limit on passwords including multi-byte UTF-8', async () => {
    const usersRepo = new MemoryUsersRepository();
    const sessionService = new SessionService({ jwtSecret: TEST_JWT_SECRET });
    const { server, wss } = createAuctionHttpServer({ usersRepo, sessionService });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      // 72 bytes accepted
      const exact72 = await httpRequest(server, 'POST', '/api/auth/register', {
        username: 'ExactBytes72',
        password: 'a'.repeat(72),
      });
      assert.equal(exact72.status, 201);

      // 73 ASCII bytes rejected cleanly with user-facing byte message
      const over73 = await httpRequest(server, 'POST', '/api/auth/register', {
        username: 'OverBytes73',
        password: 'a'.repeat(73),
      });
      assert.equal(over73.status, 400);
      assert.equal(over73.data.code, 'INVALID_PASSWORD');
      assert.match(over73.data.error, /72 bytes/i);

      // Multi-byte UTF-8 (25 chars x 3 bytes = 75 bytes > 72 bytes) rejected
      const utf8Over = await httpRequest(server, 'POST', '/api/auth/register', {
        username: 'Utf8Over72',
        password: '₹'.repeat(25),
      });
      assert.equal(utf8Over.status, 400);
      assert.equal(utf8Over.data.code, 'INVALID_PASSWORD');
    } finally {
      wss.close();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('safely resolves forwarded client IP by configured proxy hops and resists X-Forwarded-For spoofing', async () => {
    const makeFakeReq = (remoteAddress: string, xff?: string) =>
      ({
        socket: { remoteAddress },
        headers: xff ? { 'x-forwarded-for': xff } : {},
      } as unknown as http.IncomingMessage);

    // 0 trusted hops (local direct server): spoofed XFF completely ignored
    assert.equal(resolveClientIp(makeFakeReq('127.0.0.1', '9.9.9.9, 8.8.8.8'), 0), '127.0.0.1');
    // 1 trusted hop (Render edge proxy): takes rightmost forwarded entry, ignores spoofed left entry
    assert.equal(resolveClientIp(makeFakeReq('10.0.0.5', '1.1.1.1, 203.0.113.55'), 1), '203.0.113.55');
    // 2 trusted hops (Vercel rewrite -> Render): strips Render & Vercel hops from right
    assert.equal(resolveClientIp(makeFakeReq('10.0.0.5', '1.1.1.1, 198.51.100.7, 76.76.21.9'), 2), '198.51.100.7');

    // Integration: rotating spoofed leftmost XFF does NOT bypass HTTP rate limits behind 1 trusted proxy
    const usersRepo = new MemoryUsersRepository();
    const sessionService = new SessionService({ jwtSecret: TEST_JWT_SECRET });
    const { server, wss } = createAuctionHttpServer({ usersRepo, sessionService, trustProxyHops: 1 });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as any;

    try {
      let sawRateLimit = false;
      for (let i = 0; i < 25; i++) {
        const res = await fetch(`http://127.0.0.1:${addr.port}/api/auth/login`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Forwarded-For': `1.2.3.${i}, 198.51.100.42`,
          },
          body: JSON.stringify({ username: `user_${i}`, password: 'wrongpassword' }),
        });
        if (res.status === 429) {
          sawRateLimit = true;
          break;
        }
      }
      assert.equal(sawRateLimit, true, 'Expected spoofed leftmost XFF attempts from same real proxy IP to hit rate limit');
    } finally {
      wss.close();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  if (isMongoConfigured()) {
    test(
      'MongoDB test database creates required unique & TTL indexes, rejects case-insensitive/concurrent duplicates, and expires short-TTL guest',
      { timeout: 90_000 },
      async () => {
        assertSafeTestDatabase(getConfiguredMongoDbName());
        const db = await getMongoDb();
        const repo = new MongoUsersRepository(db);
        const col = db.collection<any>('users');
        const suffix = Date.now().toString(36);
        const seqUserA = `SeqDup_${suffix}`;
        const seqUserB = `seqdup_${suffix}`;
        const testUsernameA = `RaceMongo_${suffix}`;
        const testUsernameB = `racemongo_${suffix}`;
        const ttlGuestId = `gst_ttl_${suffix}`;

        try {
          const indexes = await col.indexes();
          const names = indexes.map((i) => i.name);
          for (const expected of USER_INDEX_DEFINITIONS) {
            assert.ok(names.includes(expected.name), `Missing index ${expected.name}`);
          }
          const uniqueIdx = indexes.find((i) => i.name === 'users_usernameLower_unique');
          assert.equal(uniqueIdx?.unique, true);
          const ttlIdx = indexes.find((i) => i.name === 'users_guestExpiresAt_ttl');
          assert.equal(ttlIdx?.expireAfterSeconds, 0);

          // Sequential case-insensitive duplicate rejected by Mongo unique index
          await repo.registerAccount({ username: seqUserA, password: 'StrongPassword99!' });
          await assert.rejects(
            () => repo.registerAccount({ username: seqUserB, password: 'StrongPassword99!' }),
            (err: any) => err?.code === 'USERNAME_TAKEN'
          );

          // Concurrent simultaneous registrations produce strictly 1 winner & 1 rejection
          const settled = await Promise.allSettled([
            repo.registerAccount({ username: testUsernameA, password: 'StrongPassword99!' }),
            repo.registerAccount({ username: testUsernameB, password: 'StrongPassword99!' }),
          ]);
          const fulfilled = settled.filter((r) => r.status === 'fulfilled');
          const rejected = settled.filter((r) => r.status === 'rejected');
          assert.equal(fulfilled.length, 1);
          assert.equal(rejected.length, 1);
          assert.equal((rejected[0] as PromiseRejectedResult).reason?.code, 'USERNAME_TAKEN');

          // Short-TTL guest document expires & disappears automatically via users_guestExpiresAt_ttl
          await col.insertOne({
            _id: ttlGuestId,
            type: 'guest',
            username: null,
            usernameLower: null,
            displayName: 'TTL Guest',
            tokenVersion: 1,
            createdAt: new Date(),
            lastSeenAt: new Date(),
            guestExpiresAt: new Date(Date.now() + 2000),
            activeRoomCode: null,
          });

          const deadline = Date.now() + 75_000;
          let found = await col.findOne({ _id: ttlGuestId });
          while (found && Date.now() < deadline) {
            await new Promise((r) => setTimeout(r, 2000));
            found = await col.findOne({ _id: ttlGuestId });
          }
          assert.equal(found, null, 'Short-TTL guest document was not deleted by MongoDB TTL monitor within 75s');
        } finally {
          await col.deleteMany({
            $or: [
              { usernameLower: seqUserB },
              { usernameLower: testUsernameB },
              { _id: ttlGuestId },
            ],
          });
          await closeMongoPool();
        }
      }
    );
  }

  test('bootServer refuses startup in production when JWT_SECRET is missing or short before touching MongoDB, and TRUST_PROXY_HOPS defaults to 1', async () => {
    const prevEnv = process.env.NODE_ENV;
    const prevJwt = process.env.JWT_SECRET;
    const prevUri = process.env.MONGODB_URI;
    const prevHops = process.env.TRUST_PROXY_HOPS;

    try {
      delete process.env.TRUST_PROXY_HOPS;
      process.env.NODE_ENV = 'development';
      assert.equal(getTrustProxyHops(), 1);
      process.env.TRUST_PROXY_HOPS = '2';
      assert.equal(getTrustProxyHops(), 2);
      process.env.TRUST_PROXY_HOPS = '0';
      assert.equal(getTrustProxyHops(), 0);

      process.env.NODE_ENV = 'production';
      // Deliberately unreachable URI proves JWT_SECRET validation runs BEFORE getMongoDb()/restore
      process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/unreachable';

      delete process.env.JWT_SECRET;
      await assert.rejects(
        () => bootServer(),
        (err: any) => /JWT_SECRET must be configured with at least 16 characters/i.test(err?.message || '')
      );

      process.env.JWT_SECRET = 'short-15-chars!';
      await assert.rejects(
        () => bootServer(),
        (err: any) => /JWT_SECRET must be configured with at least 16 characters/i.test(err?.message || '')
      );
    } finally {
      if (prevEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevEnv;
      if (prevJwt === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = prevJwt;
      if (prevUri === undefined) delete process.env.MONGODB_URI;
      else process.env.MONGODB_URI = prevUri;
      if (prevHops === undefined) delete process.env.TRUST_PROXY_HOPS;
      else process.env.TRUST_PROXY_HOPS = prevHops;
    }
  });

  test('login rate limits and lockouts key primarily on lowercased username, isolate users, and defeat forged X-Forwarded-For', async () => {
    const usersRepo = new MemoryUsersRepository();
    const sessionService = new SessionService({ jwtSecret: TEST_JWT_SECRET });
    const { server, wss } = createAuctionHttpServer({ usersRepo, sessionService, trustProxyHops: 1 });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as any;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      await httpRequest(server, 'POST', '/api/auth/register', { username: 'TargetUser', password: 'Password1234' });
      await httpRequest(server, 'POST', '/api/auth/register', { username: 'OtherUser', password: 'Password1234' });
      await httpRequest(server, 'POST', '/api/auth/register', { username: 'FloodedUser', password: 'Password1234' });

      // 1. Wrong passwords with rotating forged X-Forwarded-For + mixed casing still lock out ONLY TargetUser
      for (let i = 1; i <= 4; i++) {
        const res = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Forwarded-For': `9.9.9.${i}, 198.51.100.${i}`,
          },
          body: JSON.stringify({ username: i % 2 === 0 ? 'TARGETUSER' : 'targetuser', password: 'WrongPassword!' }),
        });
        assert.equal(res.status, 401);
      }
      const lockRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '9.9.9.99, 198.51.100.99',
        },
        body: JSON.stringify({ username: 'TargetUser', password: 'WrongPassword!' }),
      });
      assert.equal(lockRes.status, 429);
      const lockBody: any = await lockRes.json();
      assert.equal(lockBody.code, 'ACCOUNT_LOCKED');

      // OtherUser from the SAME proxy IP is unaffected and succeeds cleanly
      const otherLogin = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '198.51.100.1',
        },
        body: JSON.stringify({ username: 'OtherUser', password: 'Password1234' }),
      });
      assert.equal(otherLogin.status, 200);

      // 2. Per-username sliding rate limit blocks >10 attempts/min on FloodedUser even with valid password & changing IPs
      for (let i = 1; i <= 10; i++) {
        const res = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Forwarded-For': `203.0.113.${i}, 192.0.2.${i}`,
          },
          body: JSON.stringify({ username: i % 2 === 0 ? 'FLOODEDUSER' : 'floodeduser', password: 'Password1234' }),
        });
        assert.equal(res.status, 200);
      }
      const flooded11 = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '203.0.113.200, 192.0.2.200',
        },
        body: JSON.stringify({ username: 'FloodedUser', password: 'Password1234' }),
      });
      assert.equal(flooded11.status, 429);
      const floodedBody: any = await flooded11.json();
      assert.equal(floodedBody.code, 'RATE_LIMITED');

      // OtherUser still succeeds cleanly
      const otherStillOk = await httpRequest(server, 'POST', '/api/auth/login', {
        username: 'OtherUser',
        password: 'Password1234',
      });
      assert.equal(otherStillOk.status, 200);
    } finally {
      wss.close();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
