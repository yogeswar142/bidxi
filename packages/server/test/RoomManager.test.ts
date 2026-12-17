import test, { describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import {
  CANONICAL_PLAYERS,
  CANONICAL_PLAYER_BY_ID,
  ClientMessage,
  IPL_TEAM_CODES,
  ServerMessage,
  MIN_PLAYER_BASE_PRICE_LAKHS,
  ROOM_CONFIG_LIMITS,
  hydrateWireRoomState,
  compactRoomStateForWire,
  applyRoomServerEvent,
  fromWirePlayerRef,
  buildOptimalLegalXI,
  getEligibleBowlersForInnings,
  toSimPlayer,
  RoomState,
} from '@ipl-mock-auction/shared';
import { RoomManager, RoomConnection, MemoryRoom } from '../src/rooms/RoomManager.js';
import { VerifiedSender } from '../src/auth/connectionIdentity.js';
import { parseAndValidateClientMessage, validatePartialConfig } from '../src/validation/messages.js';
import { createAuctionHttpServer } from '../src/dev-server.js';
import { extractDiscordSnowflakeId, sendAuctionSummaryDMs } from '../src/discord/dmService.js';

interface RecordedConnection extends RoomConnection {
  messages: ServerMessage[];
  closedWith: Array<{ code?: number; reason?: string }>;
}

function makeSender(userId: string, username = userId): VerifiedSender {
  return { userId, username, accountType: 'guest', isVerified: true };
}

function createMockConn(userId: string): RecordedConnection {
  const messages: ServerMessage[] = [];
  const closedWith: Array<{ code?: number; reason?: string }> = [];
  return {
    userId,
    messages,
    closedWith,
    send(msg) {
      messages.push(msg);
    },
    close(code, reason) {
      closedWith.push({ code, reason });
    },
  };
}

function connectUser(room: MemoryRoom, userId: string, username = userId, initialConfig?: any) {
  const conn = createMockConn(userId);
  const ok = room.addConnection(userId, conn);
  assert.equal(ok, true);
  room.handleMessage(makeSender(userId, username), {
    type: 'JOIN_ROOM',
    roomCode: room.state.roomCode,
    user: { id: userId, username },
    initialConfig,
  });
  return conn;
}

function lastError(conn: RecordedConnection) {
  for (let i = conn.messages.length - 1; i >= 0; i--) {
    const m = conn.messages[i];
    if (m.type === 'ERROR' || m.type === 'BID_REJECTED') {
      return m;
    }
  }
  return null;
}

function httpRequest(
  server: http.Server,
  method: string,
  path: string,
  body?: any,
  bearerToken?: string
): Promise<{ status: number; data: any }> {
  return new Promise((resolve, reject) => {
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      reject(new Error('Invalid server address'));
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
        path,
        method,
        headers: Object.keys(headers).length > 0 ? headers : undefined,
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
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

class WsTestClient {
  public ws: WebSocket;
  public queue: ServerMessage[] = [];
  private waiters: Array<(msg: ServerMessage) => void> = [];

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.on('message', (data) => {
      const msg = JSON.parse(data.toString()) as ServerMessage;
      const waiter = this.waiters.shift();
      if (waiter) {
        waiter(msg);
      } else {
        this.queue.push(msg);
      }
    });
  }

  public waitForOpen(): Promise<void> {
    if (this.ws.readyState === WebSocket.OPEN) return Promise.resolve();
    return new Promise((resolve, reject) => {
      this.ws.once('open', () => resolve());
      this.ws.once('error', reject);
    });
  }

  public nextMessage(predicate?: (m: ServerMessage) => boolean, timeoutMs = 3000): Promise<ServerMessage> {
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
      const timer = setTimeout(() => {
        reject(new Error('Timed out waiting for WebSocket message'));
      }, timeoutMs);

      const check = () => {
        const nextWaiter = (msg: ServerMessage) => {
          if (!predicate || predicate(msg)) {
            clearTimeout(timer);
            resolve(msg);
          } else {
            this.queue.push(msg);
            this.waiters.push(nextWaiter);
          }
        };
        this.waiters.push(nextWaiter);
      };
      check();
    });
  }

  public waitForClose(timeoutMs = 3000): Promise<{ code: number; reason: string }> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for WS close')), timeoutMs);
      this.ws.once('close', (code, reason) => {
        clearTimeout(timer);
        resolve({ code, reason: reason.toString() });
      });
    });
  }

  public send(msg: any) {
    this.ws.send(JSON.stringify(msg));
  }

  public close() {
    if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
      this.ws.close();
    }
  }
}

describe('Phase 2: Server Authority, Permissions & Bidding Rules', () => {
  const manager = RoomManager.getInstance();

  beforeEach(() => {
    manager.clearAllForTest();
  });

  afterEach(() => {
    manager.clearAllForTest();
  });

  test('ignores forged JOIN_ROOM user.id in favor of connection sender identity', () => {
    const room = manager.createRoom('host-1', 'XI-1001', undefined, {
      celebrationDelayMs: 5000,
    });
    const hostConn = connectUser(room, 'host-1', 'HostUser');
    const intruderConn = createMockConn('intruder-99');
    room.addConnection('intruder-99', intruderConn);

    // Attempt to impersonate host-1 in payload
    room.handleMessage(makeSender('intruder-99', 'Spoofer'), {
      type: 'JOIN_ROOM',
      roomCode: 'XI-1001',
      user: { id: 'host-1', username: 'FakeHost' },
    });

    assert.equal(room.state.hostId, 'host-1');
    assert.ok(room.state.participants['intruder-99']);
    assert.equal(room.state.participants['intruder-99'].isHost, false);
    assert.equal(room.state.participants['intruder-99'].role, 'PARTICIPANT');
    assert.equal(hostConn.closedWith.length, 0);
  });

  test('forged/unauthorized host-only commands are rejected for non-host participant, owner, spectator, and non-member', () => {
    const room = manager.createRoom('host-1', 'XI-1002', undefined, {
      celebrationDelayMs: 5000,
    });
    connectUser(room, 'host-1', 'Host');
    room.handleMessage(makeSender('host-1'), { type: 'CLAIM_TEAM', teamCode: 'CSK' });

    const ownerConn = connectUser(room, 'owner-2', 'Owner2');
    room.handleMessage(makeSender('owner-2'), { type: 'CLAIM_TEAM', teamCode: 'MI' });

    const hostOnlyMessages: ClientMessage[] = [
      { type: 'START_AUCTION' },
      { type: 'PAUSE_AUCTION' },
      { type: 'RESUME_AUCTION' },
      { type: 'FORCE_SKIP_LOT' },
      { type: 'ADVANCE_LOT' },
      { type: 'RESET_AUCTION' },
      { type: 'SELECT_NEXT_SET', setCode: 'BAT' },
      { type: 'UPDATE_CONFIG', config: { bidTimerSeconds: 20 } },
      { type: 'END_AUCTION' },
    ];

    for (const msg of hostOnlyMessages) {
      const beforeCount = ownerConn.messages.length;
      room.handleMessage(makeSender('owner-2'), msg);
      assert.ok(ownerConn.messages.length > beforeCount, `Expected rejection for ${msg.type}`);
      const err = lastError(ownerConn);
      assert.equal(err?.type, 'ERROR');
      assert.equal((err as any).code, 'HOST_ONLY', `Expected HOST_ONLY for ${msg.type}`);
    }

    const outsiderConn = createMockConn('outsider-x');
    room.addConnection('outsider-x', outsiderConn);
    for (const msg of hostOnlyMessages) {
      const before = outsiderConn.messages.length;
      room.handleMessage(makeSender('outsider-x'), msg);
      assert.ok(outsiderConn.messages.length > before, `Expected error for outsider ${msg.type}`);
      assert.equal((lastError(outsiderConn) as any)?.code, 'HOST_ONLY');
    }

    // Outsider (not joined via JOIN_ROOM) rejected from CLAIM_TEAM, UNCLAIM_TEAM, TOGGLE_READY, VOTE_SKIP, VOTE_NEXT_SET, PLACE_BID
    const notJoinedBlocked: ClientMessage[] = [
      { type: 'CLAIM_TEAM', teamCode: 'CSK' },
      { type: 'UNCLAIM_TEAM' },
      { type: 'TOGGLE_READY' },
    ];
    for (const msg of notJoinedBlocked) {
      const before = outsiderConn.messages.length;
      room.handleMessage(makeSender('outsider-x'), msg);
      assert.ok(outsiderConn.messages.length > before, `Expected NOT_IN_ROOM for ${msg.type}`);
      assert.equal((lastError(outsiderConn) as any)?.code, 'NOT_IN_ROOM');
    }

    // Start auction as host, add late spectator, and verify spectator is also blocked from every host control
    room.handleMessage(makeSender('host-1'), { type: 'START_AUCTION' });
    assert.equal(room.state.phase, 'AUCTION');

    for (const msg of [{ type: 'VOTE_SKIP' }, { type: 'VOTE_NEXT_SET', setCode: 'BAT' }] as ClientMessage[]) {
      const before = outsiderConn.messages.length;
      room.handleMessage(makeSender('outsider-x'), msg);
      assert.ok(outsiderConn.messages.length > before, `Expected rejection for outsider ${msg.type}`);
      assert.equal((lastError(outsiderConn) as any)?.code, 'SPECTATOR_READ_ONLY');
    }

    const specConn = connectUser(room, 'spec-3', 'LateSpec');
    assert.equal(room.state.participants['spec-3'].role, 'SPECTATOR');

    for (const msg of hostOnlyMessages) {
      const before = specConn.messages.length;
      room.handleMessage(makeSender('spec-3'), msg);
      assert.ok(specConn.messages.length > before, `Expected HOST_ONLY for spectator ${msg.type}`);
      assert.equal((lastError(specConn) as any)?.code, 'HOST_ONLY');
    }
  });

  test('late joiners become read-only SPECTATOR and cannot claim, bid, or vote', () => {
    const room = manager.createRoom('host-1', 'XI-1003', undefined, {
      celebrationDelayMs: 5000,
    });
    connectUser(room, 'host-1', 'Host');
    room.handleMessage(makeSender('host-1'), { type: 'CLAIM_TEAM', teamCode: 'RCB' });
    const noTeamParticipantConn = connectUser(room, 'observer-2', 'NoTeamUser');
    room.handleMessage(makeSender('host-1'), { type: 'START_AUCTION' });

    const specConn = connectUser(room, 'late-1', 'LateUser');
    assert.equal(room.state.participants['late-1'].role, 'SPECTATOR');

    const spectatorBlocked: ClientMessage[] = [
      { type: 'CLAIM_TEAM', teamCode: 'CSK' },
      { type: 'UNCLAIM_TEAM' },
      { type: 'TOGGLE_READY' },
      { type: 'VOTE_SKIP' },
      { type: 'VOTE_NEXT_SET', setCode: 'BAT' },
    ];
    for (const msg of spectatorBlocked) {
      const before = specConn.messages.length;
      room.handleMessage(makeSender('late-1'), msg);
      assert.ok(specConn.messages.length > before, `Expected fresh error for ${msg.type}`);
      assert.equal((lastError(specConn) as any)?.code, 'SPECTATOR_READ_ONLY', `Expected SPECTATOR_READ_ONLY for ${msg.type}`);
    }

    // Participant with no team also blocked from bidding & voting
    for (const msg of [{ type: 'VOTE_SKIP' }, { type: 'VOTE_NEXT_SET', setCode: 'BAT' }] as ClientMessage[]) {
      const before = noTeamParticipantConn.messages.length;
      room.handleMessage(makeSender('observer-2'), msg);
      assert.ok(noTeamParticipantConn.messages.length > before);
      assert.equal((lastError(noTeamParticipantConn) as any)?.code, 'NO_TEAM_CLAIMED');
    }

    room.handleMessage(makeSender('late-1'), {
      type: 'PLACE_BID',
      amountLakhs: room.state.currentLot!.player.auction.basePriceLakhs,
      lotNumber: room.state.currentLot!.lotNumber,
    });
    const bidErr = lastError(specConn);
    assert.equal(bidErr?.type, 'BID_REJECTED');
    assert.equal((bidErr as any).code, 'SPECTATOR_READ_ONLY');

    // Spectators are excluded from active-match auto-resume lookups
    assert.equal(manager.findOngoingRoomForUser('late-1'), undefined);
    assert.equal(manager.findOngoingRoomForUser('host-1')?.state.roomCode, 'XI-1003');
  });

  test('START_AUCTION requires >= 1 claimed team and enforces team claim exclusivity', () => {
    const room = manager.createRoom('host-1', 'XI-1004');
    const hostConn = connectUser(room, 'host-1', 'Host');
    const u2Conn = connectUser(room, 'user-2', 'User2');

    // Cannot start with 0 teams
    room.handleMessage(makeSender('host-1'), { type: 'START_AUCTION' });
    assert.equal((lastError(hostConn) as any)?.code, 'NEED_CLAIMED_TEAM');
    assert.equal(room.state.phase, 'LOBBY');

    // Invalid team rejected
    room.handleMessage(makeSender('host-1'), { type: 'CLAIM_TEAM', teamCode: 'INVALID' });
    assert.equal((lastError(hostConn) as any)?.code, 'INVALID_TEAM');

    // Host claims CSK; User2 cannot steal CSK
    room.handleMessage(makeSender('host-1'), { type: 'CLAIM_TEAM', teamCode: 'CSK' });
    room.handleMessage(makeSender('user-2'), { type: 'CLAIM_TEAM', teamCode: 'CSK' });
    assert.equal((lastError(u2Conn) as any)?.code, 'TEAM_ALREADY_CLAIMED');
    assert.equal(room.state.teamAssignments['CSK'], 'host-1');

    // Claiming another team switches teams instead of giving 2 teams to 1 user
    room.handleMessage(makeSender('user-2'), { type: 'CLAIM_TEAM', teamCode: 'MI' });
    room.handleMessage(makeSender('user-2'), { type: 'CLAIM_TEAM', teamCode: 'KKR' });
    assert.equal(room.state.teamAssignments['MI'], undefined);
    assert.equal(room.state.teamAssignments['KKR'], 'user-2');

    // Start succeeds with claimed teams
    room.handleMessage(makeSender('host-1'), { type: 'START_AUCTION' });
    assert.equal(room.state.phase, 'AUCTION');

    // Cannot claim or unclaim once auction started
    room.handleMessage(makeSender('user-2'), { type: 'CLAIM_TEAM', teamCode: 'MI' });
    assert.equal((lastError(u2Conn) as any)?.code, 'LOBBY_ONLY');
    room.handleMessage(makeSender('user-2'), { type: 'UNCLAIM_TEAM' });
    assert.equal((lastError(u2Conn) as any)?.code, 'LOBBY_ONLY');
  });

  test('enforces maximum 20 connections per room', () => {
    const room = manager.createRoom('host-1', 'XI-1020');
    connectUser(room, 'host-1', 'Host');

    for (let i = 2; i <= ROOM_CONFIG_LIMITS.MAX_ROOM_CONNECTIONS; i++) {
      connectUser(room, `user-${i}`, `User${i}`);
    }
    assert.equal(room.getConnectionCount(), 20);

    const overflowConn = createMockConn('user-21');
    const admitted = room.addConnection('user-21', overflowConn);
    assert.equal(admitted, false);
    assert.equal((lastError(overflowConn) as any)?.code, 'ROOM_FULL');
    assert.equal(overflowConn.closedWith[0]?.code, 4003);
  });

  test('synchronous bidding enforces opening base price, increments, self-bid, pause, expiry, concurrent race, squad size, overseas cap, and dynamic reserve purse', () => {
    const room = manager.createRoom(
      'host-1',
      'XI-1005',
      {
        startingPurseCr: 20, // 2000 Lakhs
        minSquadSize: 3,
        maxSquadSize: 3,
        maxOverseas: 1,
        bidTimerSeconds: 15,
      },
      { celebrationDelayMs: 0, revealDelayMs: 0 }
    );

    const hConn = connectUser(room, 'host-1', 'Host');
    room.handleMessage(makeSender('host-1'), { type: 'CLAIM_TEAM', teamCode: 'CSK' });

    const bConn = connectUser(room, 'user-b', 'UserB');
    room.handleMessage(makeSender('user-b'), { type: 'CLAIM_TEAM', teamCode: 'MI' });

    const noTeamConn = connectUser(room, 'no-team', 'NoTeam');

    room.handleMessage(makeSender('host-1'), { type: 'START_AUCTION' });
    const lot1 = room.state.currentLot!;
    const base = lot1.player.auction.basePriceLakhs;

    // 1. No-team participant cannot bid
    room.handleMessage(makeSender('no-team'), { type: 'PLACE_BID', amountLakhs: base, lotNumber: lot1.lotNumber });
    assert.equal((lastError(noTeamConn) as any)?.code, 'NO_TEAM_CLAIMED');

    // 2. Opening bid must match base price (not base + 25)
    room.handleMessage(makeSender('host-1'), { type: 'PLACE_BID', amountLakhs: base + 25, lotNumber: lot1.lotNumber });
    assert.equal((lastError(hConn) as any)?.code, 'OPENING_BID_MUST_EQUAL_BASE');

    // 3. Concurrent opening bids at exact base: first wins, second rejected synchronously as OUTBID
    room.handleMessage(makeSender('host-1'), { type: 'PLACE_BID', amountLakhs: base, lotNumber: lot1.lotNumber });
    room.handleMessage(makeSender('user-b'), { type: 'PLACE_BID', amountLakhs: base, lotNumber: lot1.lotNumber });
    assert.equal(lot1.highestBidderId, 'host-1');
    assert.equal((lastError(bConn) as any)?.code, 'OUTBID');

    // 4. Cannot outbid yourself
    room.handleMessage(makeSender('host-1'), { type: 'PLACE_BID', amountLakhs: base + 25, lotNumber: lot1.lotNumber });
    assert.equal((lastError(hConn) as any)?.code, 'ALREADY_LEADING');

    // 5. Invalid increment (+15) rejected
    room.handleMessage(makeSender('user-b'), { type: 'PLACE_BID', amountLakhs: base + 15, lotNumber: lot1.lotNumber });
    assert.equal((lastError(bConn) as any)?.code, 'INVALID_INCREMENT');

    // 6. Stale lot number rejected
    room.handleMessage(makeSender('user-b'), { type: 'PLACE_BID', amountLakhs: base + 25, lotNumber: lot1.lotNumber + 5 });
    assert.equal((lastError(bConn) as any)?.code, 'STALE_LOT');

    // 7. Pause blocks bidding, resume allows bidding
    room.handleMessage(makeSender('host-1'), { type: 'PAUSE_AUCTION' });
    assert.equal(room.state.isPaused, true);
    room.handleMessage(makeSender('user-b'), { type: 'PLACE_BID', amountLakhs: base + 25, lotNumber: lot1.lotNumber });
    assert.equal((lastError(bConn) as any)?.code, 'AUCTION_PAUSED');
    room.handleMessage(makeSender('host-1'), { type: 'RESUME_AUCTION' });
    assert.equal(room.state.isPaused, false);

    // 8. Reserve purse violation (purse=2000, minSquad=3, current=0 -> 2 remaining slots * MIN_PLAYER_BASE_PRICE_LAKHS)
    const maxLegalBid = 2000 - 2 * MIN_PLAYER_BASE_PRICE_LAKHS;
    // Push bid legally or test direct high jump? Validate reserve by lowering MI's purse in test to simulate tight reserve boundary
    room.state.teamRosters['MI'].purseRemainingLakhs = base + 25 + MIN_PLAYER_BASE_PRICE_LAKHS; // leaves < 2 * MIN_PLAYER_BASE_PRICE_LAKHS after winning
    room.handleMessage(makeSender('user-b'), { type: 'PLACE_BID', amountLakhs: base + 25, lotNumber: lot1.lotNumber });
    assert.equal((lastError(bConn) as any)?.code, 'RESERVE_PURSE_REQUIRED');
    assert.ok(maxLegalBid < 2000);

    // Restore purse and check expired timer rejection
    room.state.teamRosters['MI'].purseRemainingLakhs = 2000;
    lot1.lotEndsAt = Date.now() - 10;
    room.handleMessage(makeSender('user-b'), { type: 'PLACE_BID', amountLakhs: base + 25, lotNumber: lot1.lotNumber });
    assert.equal((lastError(bConn) as any)?.code, 'LOT_EXPIRED');

    // Restore timer, verify overseas limit + squad limit
    lot1.lotEndsAt = Date.now() + 10_000;
    lot1.player = { ...lot1.player, country: 'Australia', isOverseas: false }; // also verify country fallback
    room.state.teamRosters['MI'].players = [
      { player: { ...lot1.player, id: 'os-1', isOverseas: true, country: 'Australia' }, priceLakhs: 100 },
    ];
    room.handleMessage(makeSender('user-b'), { type: 'PLACE_BID', amountLakhs: base + 25, lotNumber: lot1.lotNumber });
    assert.equal((lastError(bConn) as any)?.code, 'OVERSEAS_LIMIT');

    // Set squad full -> verify SQUAD_FULL even for Indian player
    lot1.player = { ...lot1.player, country: 'India', isOverseas: false };
    room.state.teamRosters['MI'].players = [
      { player: { ...lot1.player, id: 'in-1' }, priceLakhs: 100 },
      { player: { ...lot1.player, id: 'in-2' }, priceLakhs: 100 },
      { player: { ...lot1.player, id: 'in-3' }, priceLakhs: 100 },
    ];
    room.handleMessage(makeSender('user-b'), { type: 'PLACE_BID', amountLakhs: base + 25, lotNumber: lot1.lotNumber });
    assert.equal((lastError(bConn) as any)?.code, 'SQUAD_FULL');
  });

  test('handles duplicate tabs, reconnect seat preservation, host migration, reset, and idle cleanup', () => {
    const room = manager.createRoom('host-1', 'XI-1006', undefined, {
      celebrationDelayMs: 5000,
    });
    const hostTab1 = connectUser(room, 'host-1', 'Host');
    room.handleMessage(makeSender('host-1'), { type: 'CLAIM_TEAM', teamCode: 'CSK' });

    const p2Conn = connectUser(room, 'user-2', 'User2');
    room.handleMessage(makeSender('user-2'), { type: 'CLAIM_TEAM', teamCode: 'MI' });

    // Open duplicate tab for host-1 -> tab1 replaced with 4001; closing tab1 must NOT affect tab2!
    const hostTab2 = createMockConn('host-1');
    room.addConnection('host-1', hostTab2);
    assert.equal(hostTab1.closedWith[0]?.code, 4001);
    room.handleSocketDisconnect('host-1', hostTab1);
    assert.equal(room.state.participants['host-1'].connected, true);

    // Start auction and have host explicitly leave -> host migrates immediately to user-2
    room.handleMessage(makeSender('host-1'), { type: 'START_AUCTION' });
    room.handleMessage(makeSender('host-1'), { type: 'LEAVE_ROOM' });
    assert.equal(room.state.hostId, 'user-2');
    assert.equal(room.state.participants['user-2'].isHost, true);
    assert.equal(room.state.participants['user-2'].role, 'HOST');
    assert.ok(p2Conn.messages.some((m) => m.type === 'HOST_CHANGED' && m.newHostId === 'user-2'));

    // Host resets auction back to lobby; add spectator first to ensure spectators are pruned on reset
    connectUser(room, 'spec-tmp', 'SpecTmp');
    assert.equal(room.state.participants['spec-tmp'].role, 'SPECTATOR');
    room.handleMessage(makeSender('user-2'), { type: 'RESET_AUCTION' });
    assert.equal(room.state.phase, 'LOBBY');
    assert.equal(room.state.participants['spec-tmp'], undefined);
    assert.equal(room.state.teamAssignments['MI'], 'user-2');

    // Idle room sweep discards expired rooms once all connections are closed
    room.handleSocketDisconnect('user-2', p2Conn);
    room.handleSocketDisconnect('spec-tmp');
    room.lastActivityAt = Date.now() - 30 * 60 * 1000;
    manager.sweepIdleRooms(Date.now());
    assert.equal(manager.getRoomByCode('XI-1006'), undefined);
  });

  test('validator rejects oversized payloads, malformed JSON, and out-of-range configs', () => {
    const badJson = parseAndValidateClientMessage('{bad json');
    assert.equal(badJson.ok, false);
    if (!badJson.ok) assert.equal(badJson.code, 'MALFORMED_JSON');

    const hugePayload = JSON.stringify({ type: 'JOIN_ROOM', roomCode: 'XI-1', user: { username: 'A'.repeat(20_000) } });
    const tooBig = parseAndValidateClientMessage(hugePayload);
    assert.equal(tooBig.ok, false);
    if (!tooBig.ok) assert.equal(tooBig.code, 'PAYLOAD_TOO_LARGE');

    const badCfg = validatePartialConfig({ maxSquadSize: 99, bidTimerSeconds: 1, maxOverseas: 50 });
    assert.equal(badCfg.ok, false);

    assert.equal(parseAndValidateClientMessage(JSON.stringify({ type: 'START_TOURNAMENT' })).ok, true);
    assert.equal(parseAndValidateClientMessage(JSON.stringify({ type: 'AUTO_PLAY_MATCH' })).ok, false);
    assert.equal(parseAndValidateClientMessage(JSON.stringify({ type: 'AUTO_PLAY_MATCH', matchId: 't1-M1' })).ok, true);
    assert.equal(
      parseAndValidateClientMessage(JSON.stringify({ type: 'SUBMIT_BATTING_TACTIC', matchId: 't1-M1', turnId: -1, tactic: 'Loft' })).ok,
      false
    );
    assert.equal(
      parseAndValidateClientMessage(JSON.stringify({ type: 'SUBMIT_BATTING_TACTIC', matchId: 't1-M1', turnId: 1, tactic: 'InvalidTactic' })).ok,
      false
    );
    assert.equal(
      parseAndValidateClientMessage(JSON.stringify({ type: 'SUBMIT_BATTING_TACTIC', matchId: 't1-M1', turnId: 1, tactic: 'Loft' })).ok,
      true
    );
    assert.equal(
      parseAndValidateClientMessage(JSON.stringify({ type: 'SUBMIT_BOWLING_PLAN', matchId: 't1-M1', turnId: 1, bowlerId: 'b1', placement: 'Balanced' })).ok,
      true
    );
    assert.equal(
      parseAndValidateClientMessage(JSON.stringify({ type: 'SUBMIT_NEXT_BATTER', matchId: 't1-M1', turnId: 2, playerId: 'p4' })).ok,
      true
    );
  });

  test('FORCE_SKIP_LOT unblocks host when opponent disconnects past grace or is AFK in lot, while protecting active players', async () => {
    const room = manager.createRoom(
      'host-1',
      'XI-AFK1',
      { startingPurseCr: 100, bidTimerSeconds: 15, minSquadSize: 10, maxSquadSize: 10, maxOverseas: 4 },
      { uncontestedSkipGraceMs: 45, lotAfkGraceMs: 45, celebrationDelayMs: 0, revealDelayMs: 0 }
    );
    const hConn = connectUser(room, 'host-1', 'Host');
    room.handleMessage(makeSender('host-1'), { type: 'CLAIM_TEAM', teamCode: 'CSK' });
    const afkConn = connectUser(room, 'afk-2', 'AfkOwner');
    room.handleMessage(makeSender('afk-2'), { type: 'CLAIM_TEAM', teamCode: 'MI' });

    room.handleMessage(makeSender('host-1'), { type: 'START_AUCTION' });
    const lot1 = room.state.currentLot!;
    const base = lot1.player.auction.basePriceLakhs;

    // 1. Inside initial AFK grace window: host cannot unilaterally skip Lot 1
    room.handleMessage(makeSender('host-1'), { type: 'FORCE_SKIP_LOT' });
    assert.equal((lastError(hConn) as any)?.code, 'OTHERS_STILL_ACTIVE');

    // 2. Disconnected past grace period -> no longer blocks host FORCE_SKIP_LOT
    room.handleSocketDisconnect('afk-2', afkConn);
    await new Promise((r) => setTimeout(r, 60));
    room.handleMessage(makeSender('host-1'), { type: 'FORCE_SKIP_LOT' });
    assert.equal(room.state.soldLog.length, 1);

    // Next lot started cleanly (celebrationDelayMs=0 -> synchronous or microtask? Wait startLot runs via setTimeout(0))
    await new Promise((r) => setTimeout(r, 20));
    const lot2 = room.state.currentLot!;
    assert.equal(lot2.lotNumber, 2);

    // 3. Reconnect afk-2 as connected owner who does NOT act on Lot 2 past lotAfkGraceMs -> unblocks FORCE_SKIP_LOT!
    room.addConnection('afk-2', afkConn);
    room.handleMessage(makeSender('afk-2'), { type: 'JOIN_ROOM', roomCode: 'XI-AFK1', user: { id: 'afk-2', username: 'AfkOwner' } });
    await new Promise((r) => setTimeout(r, 60));
    room.handleMessage(makeSender('host-1'), { type: 'FORCE_SKIP_LOT' });
    assert.equal(room.state.soldLog.length, 2);

    // 4. On Lot 3, if opponent DOES act (places bid) and Host outbids them, opponent remains protected past lotAfkGraceMs
    await new Promise((r) => setTimeout(r, 20));
    const lot3 = room.state.currentLot!;
    assert.equal(lot3.lotNumber, 3);
    room.handleMessage(makeSender('afk-2'), {
      type: 'PLACE_BID',
      amountLakhs: lot3.player.auction.basePriceLakhs,
      lotNumber: lot3.lotNumber,
    });
    room.handleMessage(makeSender('host-1'), {
      type: 'PLACE_BID',
      amountLakhs: lot3.player.auction.basePriceLakhs + 25,
      lotNumber: lot3.lotNumber,
    });
    await new Promise((r) => setTimeout(r, 60));
    room.handleMessage(makeSender('host-1'), { type: 'FORCE_SKIP_LOT' });
    assert.equal((lastError(hConn) as any)?.code, 'OTHERS_STILL_ACTIVE');
    assert.ok(base > 0);
  });

  test('end-to-end HTTP + real WebSocket server handles room creation, unknown rooms, bidding, SOLD, and consistency', async () => {
    const { server: httpServer, wss } = createAuctionHttpServer();
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const addr = httpServer.address();
    assert.ok(addr && typeof addr !== 'string');
    const wsBase = `ws://127.0.0.1:${addr.port}`;

    try {
      // Authenticate two distinct real guests
      const hostAuth = await httpRequest(httpServer, 'POST', '/api/auth/guest', {
        guestId: 'gst_testhost0001',
        guestSecret: 'a'.repeat(40),
        displayName: 'RealHost',
      });
      assert.equal(hostAuth.status, 201);
      const hostToken = hostAuth.data.token as string;
      const hostId = hostAuth.data.user.userId as string;

      const guestAuth = await httpRequest(httpServer, 'POST', '/api/auth/guest', {
        guestId: 'gst_testguest002',
        guestSecret: 'b'.repeat(40),
        displayName: 'RealGuest',
      });
      assert.equal(guestAuth.status, 201);
      const guestToken = guestAuth.data.token as string;

      // Unknown room HTTP + WS check (must NOT create phantom room)
      const missingRes = await httpRequest(httpServer, 'GET', '/api/rooms/XI-NOPE', undefined, hostToken);
      assert.equal(missingRes.status, 404);

      const phantomClient = new WsTestClient(`${wsBase}/api/ws?roomCode=XI-NOPE`);
      const closed = await phantomClient.waitForClose();
      assert.equal(closed.code, 4004);
      assert.equal(manager.getRoomByCode('XI-NOPE'), undefined);

      // Authoritative POST /api/rooms creation (ignores forged hostId in body)
      const createRes = await httpRequest(
        httpServer,
        'POST',
        '/api/rooms',
        {
          hostId: 'forged-other-user',
          config: { startingPurseCr: 100, bidTimerSeconds: 15, minSquadSize: 2, maxSquadSize: 2, maxOverseas: 1 },
        },
        hostToken
      );
      assert.equal(createRes.status, 200);
      assert.equal(createRes.data.state.hostId, hostId);
      const code = createRes.data.roomCode as string;
      assert.ok(code);

      const hostWs = new WsTestClient(`${wsBase}/api/ws?roomCode=${code}`);
      const guestWs = new WsTestClient(`${wsBase}/api/ws?roomCode=${code}`);
      await Promise.all([hostWs.waitForOpen(), guestWs.waitForOpen()]);

      hostWs.send({ type: 'AUTH', token: hostToken });
      await hostWs.nextMessage((m) => m.type === 'AUTH_OK');
      guestWs.send({ type: 'AUTH', token: guestToken });
      await guestWs.nextMessage((m) => m.type === 'AUTH_OK');

      hostWs.send({ type: 'JOIN_ROOM', roomCode: code, user: { id: 'ignored-forged', username: 'RealHost' } });
      await hostWs.nextMessage((m) => m.type === 'ROOM_STATE_SNAPSHOT');
      guestWs.send({ type: 'JOIN_ROOM', roomCode: code, user: { id: 'ignored-forged-2', username: 'RealGuest' } });
      await guestWs.nextMessage((m) => m.type === 'ROOM_STATE_SNAPSHOT');

      // Malformed WS message does not crash connection
      hostWs.ws.send('not-json');
      const errMsg = await hostWs.nextMessage((m) => m.type === 'ERROR');
      assert.equal((errMsg as any).code, 'MALFORMED_JSON');

      // Claim teams and start auction
      hostWs.send({ type: 'CLAIM_TEAM', teamCode: 'CSK' });
      guestWs.send({ type: 'CLAIM_TEAM', teamCode: 'MI' });
      await hostWs.nextMessage((m) => m.type === 'TEAM_CLAIMED');
      await guestWs.nextMessage((m) => m.type === 'TEAM_CLAIMED');

      // Forged host command from guest rejected over live WS
      guestWs.send({ type: 'START_AUCTION' });
      const deniedMsg = await guestWs.nextMessage((m) => m.type === 'ERROR');
      assert.equal((deniedMsg as any).code, 'HOST_ONLY');

      hostWs.send({ type: 'START_AUCTION' });
      const lotStartMsg = await hostWs.nextMessage((m) => m.type === 'LOT_STARTED' && m.lotNumber === 1) as any;
      assert.equal(lotStartMsg.type, 'LOT_STARTED');
      const lot1Player = fromWirePlayerRef(lotStartMsg as any)!;
      assert.ok(lot1Player);
      const base = lot1Player.auction.basePriceLakhs;

      // Early bid before revealAt is rejected; bid after revealAt succeeds
      assert.ok(typeof lotStartMsg.revealAt === 'number');
      hostWs.send({ type: 'PLACE_BID', amountLakhs: base, lotNumber: 1 });
      const earlyReject = await hostWs.nextMessage((m) => m.type === 'BID_REJECTED');
      assert.equal((earlyReject as any).code, 'LOT_NOT_REVEALED');

      const waitMs = Math.max(0, lotStartMsg.revealAt - Date.now() + 25);
      await new Promise((r) => setTimeout(r, waitMs));

      // Host places valid opening bid at base; even if guest disconnects briefly (refresh mid-lot), host cannot hammer unilaterally via FORCE_SKIP_LOT
      hostWs.send({ type: 'PLACE_BID', amountLakhs: base, lotNumber: 1 });
      await hostWs.nextMessage((m) => m.type === 'BID_UPDATE' && m.highestBidderTeam === 'CSK');
      await guestWs.nextMessage((m) => m.type === 'BID_UPDATE' && m.highestBidderTeam === 'CSK');

      hostWs.send({ type: 'FORCE_SKIP_LOT' });
      const stillActiveErr = await hostWs.nextMessage((m) => m.type === 'ERROR');
      assert.equal((stillActiveErr as any).code, 'OTHERS_STILL_ACTIVE');

      hostWs.send({ type: 'VOTE_SKIP' });
      const holdingErr = await hostWs.nextMessage((m) => m.type === 'ERROR');
      assert.equal((holdingErr as any).code, 'HOLDING_HIGHEST_BID');

      // Guest passes via VOTE_SKIP -> Lot 1 sells to CSK (Host)
      guestWs.send({ type: 'VOTE_SKIP' });
      const soldHost = await hostWs.nextMessage((m) => m.type === 'LOT_SOLD');
      const soldGuest = await guestWs.nextMessage((m) => m.type === 'LOT_SOLD');
      assert.equal(soldHost.type, 'LOT_SOLD');
      assert.equal(soldGuest.type, 'LOT_SOLD');
      assert.equal((soldHost as any).winnerId, hostId);
      assert.equal((soldHost as any).winnerTeam, 'CSK');
      assert.equal((soldHost as any).purseRemainingLakhs, 10000 - base);

      // Verify /api/user/active-match uses verified token identity (guest's active auction)
      const matchRes = await httpRequest(httpServer, 'GET', '/api/user/active-match', undefined, guestToken);
      assert.equal(matchRes.status, 200);
      assert.equal(matchRes.data.hasActiveMatch, true);
      assert.equal(matchRes.data.roomCode, code);

      hostWs.close();
      guestWs.close();
    } finally {
      wss.close();
      httpServer.closeAllConnections?.();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });

  test('sendAuctionSummaryDMs skips browser guest/account users and strips dsc_ prefix for Discord users', async () => {
    assert.equal(extractDiscordSnowflakeId('gst_abcdef123456'), null);
    assert.equal(extractDiscordSnowflakeId('usr_abcdef123456'), null);
    assert.equal(extractDiscordSnowflakeId('dsc_123456789012345678'), '123456789012345678');
    assert.equal(extractDiscordSnowflakeId('123456789012345678'), '123456789012345678');

    const prevToken = process.env.DISCORD_BOT_TOKEN;
    const prevFetch = globalThis.fetch;
    const calledBodies: Array<{ url: string; body: any }> = [];

    process.env.DISCORD_BOT_TOKEN = 'test-bot-token';
    globalThis.fetch = (async (url: any, init: any) => {
      calledBodies.push({ url: String(url), body: JSON.parse(init?.body || '{}') });
      return {
        ok: true,
        json: async () => ({ id: 'dm_chan_1' }),
      } as any;
    }) as typeof fetch;

    try {
      const room = RoomManager.getInstance().createRoom('gst_web1', 'XI-DM01', undefined, undefined, 'WebHost');
      room.state.participants['usr_web2'] = {
        userId: 'usr_web2',
        username: 'WebAccount',
        role: 'PARTICIPANT',
        teamCode: 'CSK',
        teamName: 'CSK',
        isHost: false,
        isReady: true,
        connected: true,
        joinedAt: Date.now(),
      };
      room.state.participants['dsc_987654321098765432'] = {
        userId: 'dsc_987654321098765432',
        username: 'DiscordUser',
        role: 'PARTICIPANT',
        teamCode: 'MI',
        teamName: 'MI',
        isHost: false,
        isReady: true,
        connected: true,
        joinedAt: Date.now(),
      };

      await sendAuctionSummaryDMs(room.state);

      // Should open DM channel & send message ONLY for the single Discord participant, stripping `dsc_`
      assert.equal(calledBodies.length, 2);
      assert.equal(calledBodies[0].url, 'https://discord.com/api/v10/users/@me/channels');
      assert.equal(calledBodies[0].body.recipient_id, '987654321098765432');
      assert.ok(calledBodies[1].url.endsWith('/channels/dm_chan_1/messages'));
    } finally {
      globalThis.fetch = prevFetch;
      if (prevToken === undefined) delete process.env.DISCORD_BOT_TOKEN;
      else process.env.DISCORD_BOT_TOKEN = prevToken;
    }
  });

  test('HEARTBEAT replies with HEARTBEAT_ACK echoing clientSentAt and serverTime', () => {
    const room = manager.createRoom('host-hb', 'XI-HB01');
    const conn = connectUser(room, 'host-hb', 'HostHB');
    conn.messages.length = 0;

    room.handleMessage(makeSender('host-hb'), { type: 'HEARTBEAT', clientSentAt: 123456789 });
    const ack = conn.messages.find((m) => m.type === 'HEARTBEAT_ACK') as Extract<ServerMessage, { type: 'HEARTBEAT_ACK' }> | undefined;
    assert.ok(ack);
    assert.equal(ack.clientSentAt, 123456789);
    assert.equal(typeof ack.serverTime, 'number');
  });

  test('event-only client produces identical RoomState to a reconnecting snapshot client across lots, skips, sets, and completion', async () => {
    const room = manager.createRoom(
      'u1',
      'XI-PAR1',
      { startingPurseCr: 100, bidTimerSeconds: 15, minSquadSize: 18, maxSquadSize: 25, maxOverseas: 8 },
      { celebrationDelayMs: 0, setVotingResolveDelayMs: 0, revealDelayMs: 0 }
    );
    const conn1 = connectUser(room, 'u1', 'User1');
    const conn2 = connectUser(room, 'u2', 'User2');

    let eventClientState: RoomState | null = null;
    let processedCount = 0;
    const drainEvents = () => {
      while (processedCount < conn1.messages.length) {
        const msg = conn1.messages[processedCount++];
        eventClientState = applyRoomServerEvent(eventClientState, msg);
      }
    };

    drainEvents();
    room.handleMessage(makeSender('u1', 'User1'), { type: 'CLAIM_TEAM', teamCode: 'CSK' });
    room.handleMessage(makeSender('u2', 'User2'), { type: 'CLAIM_TEAM', teamCode: 'MI' });
    room.handleMessage(makeSender('u1', 'User1'), { type: 'START_AUCTION' });
    drainEvents();

    // Verify no ROOM_STATE_SNAPSHOT was broadcast during START_AUCTION (only initial JOIN_ROOM snapshot existed)
    const snapshotsAfterJoin = conn1.messages.slice(2).filter((m) => m.type === 'ROOM_STATE_SNAPSHOT');
    assert.equal(snapshotsAfterJoin.length, 0);

    // Lot 1: u1 bids, u2 skips -> SOLD
    const lot1Base = room.state.currentLot!.player.auction.basePriceLakhs;
    room.handleMessage(makeSender('u1', 'User1'), { type: 'PLACE_BID', amountLakhs: lot1Base, lotNumber: 1 });
    room.handleMessage(makeSender('u2', 'User2'), { type: 'VOTE_SKIP' });
    drainEvents();

    // Wait for Lot 2 start
    await new Promise((r) => setTimeout(r, 15));
    drainEvents();

    // Lot 2: both skip -> UNSOLD
    room.handleMessage(makeSender('u1', 'User1'), { type: 'VOTE_SKIP' });
    room.handleMessage(makeSender('u2', 'User2'), { type: 'VOTE_SKIP' });
    drainEvents();

    await new Promise((r) => setTimeout(r, 15));
    drainEvents();

    // Lot 3: u2 bids, u1 queues next set -> compare eventClientState against a fresh reconnecting snapshot client!
    const lot3Base = room.state.currentLot!.player.auction.basePriceLakhs;
    room.handleMessage(makeSender('u2', 'User2'), { type: 'PLACE_BID', amountLakhs: lot3Base, lotNumber: 3 });
    room.handleMessage(makeSender('u1', 'User1'), { type: 'SELECT_NEXT_SET', setCode: 'BAT' });
    drainEvents();

    // Confirm zero live snapshots were sent after initial join
    assert.equal(conn1.messages.filter((m) => m.type === 'ROOM_STATE_SNAPSHOT').length, 1);

    // Reconnect a spectator/observer to receive authoritative snapshot
    const snapConn = createMockConn('u3');
    room.addConnection('u3', snapConn);
    room.handleMessage(makeSender('u3', 'User3'), { type: 'JOIN_ROOM', roomCode: 'XI-PAR1', user: { id: 'u3', username: 'User3' } });
    drainEvents();

    const rawSnapMsg = snapConn.messages.find((m) => m.type === 'ROOM_STATE_SNAPSHOT')!;
    const snapshotClientState = applyRoomServerEvent(null, rawSnapMsg);

    assert.deepEqual(eventClientState, snapshotClientState);

    // Complete auction and verify final parity
    room.handleMessage(makeSender('u1', 'User1'), { type: 'END_AUCTION' });
    drainEvents();

    const snapConn2 = createMockConn('u3');
    room.addConnection('u3', snapConn2);
    room.handleMessage(makeSender('u3', 'User3'), { type: 'JOIN_ROOM', roomCode: 'XI-PAR1', user: { id: 'u3', username: 'User3' } });
    const finalSnapMsg = snapConn2.messages.find((m) => m.type === 'ROOM_STATE_SNAPSHOT')!;
    const finalSnapshotState = applyRoomServerEvent(null, finalSnapMsg);

    assert.deepEqual(eventClientState, finalSnapshotState);
  });

  test('numbers every room broadcast sequentially and serves REQUEST_RESYNC snapshot at current seq', () => {
    const room = manager.createRoom('u1', 'XI-SEQ1');
    const c1 = connectUser(room, 'u1', 'User1');
    const c2 = connectUser(room, 'u2', 'User2');
    c1.messages.length = 0;

    room.handleMessage(makeSender('u1', 'User1'), { type: 'CLAIM_TEAM', teamCode: 'CSK' });
    room.handleMessage(makeSender('u2', 'User2'), { type: 'CLAIM_TEAM', teamCode: 'MI' });
    room.handleMessage(makeSender('u1', 'User1'), { type: 'START_AUCTION' });

    const seqs = c1.messages
      .map((m) => (m as any).seq)
      .filter((s): s is number => typeof s === 'number');
    assert.ok(seqs.length >= 6);
    for (let i = 1; i < seqs.length; i++) {
      assert.equal(seqs[i], seqs[i - 1] + 1);
    }

    // Unicast HEARTBEAT_ACK does not carry/increment room seq
    const beforeLen = c1.messages.length;
    room.handleMessage(makeSender('u1', 'User1'), { type: 'HEARTBEAT', clientSentAt: 500 });
    assert.equal((c1.messages[beforeLen] as any).seq, undefined);

    // REQUEST_RESYNC returns compacted snapshot stamped at latest seq without advancing room seq
    const latestSeq = seqs[seqs.length - 1];
    room.handleMessage(makeSender('u1', 'User1'), { type: 'REQUEST_RESYNC' });
    const resyncSnap = c1.messages[c1.messages.length - 1] as any;
    assert.equal(resyncSnap.type, 'ROOM_STATE_SNAPSHOT');
    assert.equal(resyncSnap.seq, latestSeq);

    // Next broadcast increments to latestSeq + 1
    room.handleMessage(makeSender('u2', 'User2'), { type: 'VOTE_SKIP' });
    const nextMsg = c1.messages[c1.messages.length - 1] as any;
    assert.equal(nextMsg.seq, latestSeq + 1);
  });

  test('scheduled reveal (500ms) rejects early bids and handles pause, resume, and reconnect', async () => {
    const room = manager.createRoom(
      'u1',
      'XI-REV1',
      { startingPurseCr: 100, bidTimerSeconds: 15, minSquadSize: 18, maxSquadSize: 25, maxOverseas: 8 },
      { revealDelayMs: 120, celebrationDelayMs: 0 }
    );
    const c1 = connectUser(room, 'u1', 'User1');
    const c2 = connectUser(room, 'u2', 'User2');
    room.handleMessage(makeSender('u1', 'User1'), { type: 'CLAIM_TEAM', teamCode: 'CSK' });
    room.handleMessage(makeSender('u2', 'User2'), { type: 'CLAIM_TEAM', teamCode: 'MI' });
    c1.messages.length = 0;

    room.handleMessage(makeSender('u1', 'User1'), { type: 'START_AUCTION' });
    const lotStart = c1.messages.find((m) => m.type === 'LOT_STARTED') as any;
    assert.ok(lotStart);
    assert.ok(typeof lotStart.revealAt === 'number');
    assert.equal(lotStart.lotEndsAt, lotStart.revealAt + 15_000);

    // Bid before revealAt rejected
    const base = room.state.currentLot!.player.auction.basePriceLakhs;
    room.handleMessage(makeSender('u1', 'User1'), { type: 'PLACE_BID', amountLakhs: base, lotNumber: 1 });
    const rejectMsg = c1.messages.find((m) => m.type === 'BID_REJECTED') as any;
    assert.equal(rejectMsg?.code, 'LOT_NOT_REVEALED');

    // Pause before revealAt preserves remaining reveal window and full bid timer
    await new Promise((r) => setTimeout(r, 30));
    room.handleMessage(makeSender('u1', 'User1'), { type: 'PAUSE_AUCTION' });
    assert.equal(room.state.isPaused, true);
    assert.equal(room.state.pausedRemainingMs, 15_000);
    assert.equal(room.state.currentLot!.revealAt, null);

    // Resume restores future revealAt (~90ms left) + full 15s timer
    room.handleMessage(makeSender('u1', 'User1'), { type: 'RESUME_AUCTION' });
    assert.equal(room.state.isPaused, false);
    const resumedRevealAt = room.state.currentLot!.revealAt!;
    assert.ok(resumedRevealAt > Date.now() + 20);
    assert.equal(room.state.currentLot!.lotEndsAt, resumedRevealAt + 15_000);

    // Reconnect before revealAt receives revealAt in ROOM_STATE_SNAPSHOT
    const c3 = createMockConn('u3');
    room.addConnection('u3', c3);
    room.handleMessage(makeSender('u3', 'User3'), { type: 'JOIN_ROOM', roomCode: 'XI-REV1', user: { id: 'u3', username: 'User3' } });
    const snap = c3.messages.find((m) => m.type === 'ROOM_STATE_SNAPSHOT') as any;
    assert.equal(snap.state.currentLot.revealAt, resumedRevealAt);

    // Wait past resumedRevealAt -> bid now succeeds!
    await new Promise((r) => setTimeout(r, Math.max(0, resumedRevealAt - Date.now() + 25)));
    room.handleMessage(makeSender('u1', 'User1'), { type: 'PLACE_BID', amountLakhs: base, lotNumber: 1 });
    assert.equal(room.state.currentLot!.highestBidderTeam, 'CSK');
  });

  test('removes 1-second timer broadcasts and cancels/resets exact expiry timeout on bid, pause, reset, and end', async () => {
    const room = manager.createRoom(
      'u1',
      'XI-TMR1',
      { startingPurseCr: 100, bidTimerSeconds: 5, minSquadSize: 18, maxSquadSize: 25, maxOverseas: 8 },
      { revealDelayMs: 0, celebrationDelayMs: 0 }
    );
    const c1 = connectUser(room, 'u1', 'User1');
    room.handleMessage(makeSender('u1', 'User1'), { type: 'CLAIM_TEAM', teamCode: 'CSK' });
    c1.messages.length = 0;

    room.handleMessage(makeSender('u1', 'User1'), { type: 'START_AUCTION' });
    const base = room.state.currentLot!.player.auction.basePriceLakhs;

    // Wait 1200ms with bidTimerSeconds=5 -> should emit ZERO 1s BID_UPDATE timer ticks!
    await new Promise((r) => setTimeout(r, 1200));
    assert.equal(c1.messages.filter((m) => m.type === 'BID_UPDATE').length, 0);
    assert.equal(room.state.currentLot!.lotNumber, 1);

    // Pause -> set short remaining resume window (1000ms floor) -> bid at 400ms cancels 1s expiry and resets to 5s!
    room.handleMessage(makeSender('u1', 'User1'), { type: 'PAUSE_AUCTION' });
    room.state.pausedRemainingMs = 1000;
    room.handleMessage(makeSender('u1', 'User1'), { type: 'RESUME_AUCTION' });

    await new Promise((r) => setTimeout(r, 300));
    room.handleMessage(makeSender('u1', 'User1'), { type: 'PLACE_BID', amountLakhs: base, lotNumber: 1 });

    // Wait past the old 1000ms resume deadline -> bid reset kept Lot 1 alive in BIDDING!
    await new Promise((r) => setTimeout(r, 850));
    assert.equal(room.state.currentLot!.lotNumber, 1);
    assert.equal(room.state.currentLot!.status, 'BIDDING');

    // Pause cancels active timeout -> Lot 1 does not finalize
    room.handleMessage(makeSender('u1', 'User1'), { type: 'PAUSE_AUCTION' });
    assert.equal(room.state.isPaused, true);

    // Resume with 1s remaining and let exact timeout fire -> Lot 1 auto-finalizes SOLD!
    room.state.pausedRemainingMs = 1000;
    room.handleMessage(makeSender('u1', 'User1'), { type: 'RESUME_AUCTION' });
    await new Promise((r) => setTimeout(r, 1150));
    assert.equal(room.state.soldLog.length, 1);
    assert.equal(room.state.soldLog[0].status, 'SOLD');

    // Reset and End cancel any active timers cleanly
    room.handleMessage(makeSender('u1', 'User1'), { type: 'RESET_AUCTION' });
    assert.equal(room.state.phase, 'LOBBY');
    room.handleMessage(makeSender('u1', 'User1'), { type: 'START_AUCTION' });
    room.handleMessage(makeSender('u1', 'User1'), { type: 'END_AUCTION' });
    assert.equal(room.state.phase, 'COMPLETED');
  });

  test('broadcast serializes JSON once and delivers identical raw frame via sendRaw to all sockets', () => {
    const room = manager.createRoom('u1', 'XI-RAW1');
    const raw1: string[] = [];
    const raw2: string[] = [];
    room.addConnection('u1', { userId: 'u1', send: () => {}, sendRaw: (r) => raw1.push(r) });
    room.addConnection('u2', { userId: 'u2', send: () => {}, sendRaw: (r) => raw2.push(r) });

    const origStringify = JSON.stringify;
    let stringifyCalls = 0;
    (JSON as any).stringify = (...args: any[]) => {
      stringifyCalls += 1;
      return origStringify.apply(JSON, args as any);
    };

    try {
      room.broadcast({ type: 'NEXT_SET_QUEUED', setCode: 'BAT' });
    } finally {
      (JSON as any).stringify = origStringify;
    }

    assert.equal(stringifyCalls, 1);
    assert.equal(raw1.length, 1);
    assert.equal(raw2.length, 1);
    assert.equal(raw1[0], raw2[0]);
  });

  test('tournament eligibility warnings, blitz/min-11 guards, and duplicate START_TOURNAMENT rejection', async () => {
    // 1. Fast Blitz (minSquadSize: 5) cannot start tournament even if concluded
    const blitzRoom = manager.createRoom(
      'u1',
      'XI-BLZ1',
      { startingPurseCr: 60, bidTimerSeconds: 5, minSquadSize: 5, maxSquadSize: 5, maxOverseas: 2 },
      { celebrationDelayMs: 0, revealDelayMs: 0 }
    );
    const hBlitz = connectUser(blitzRoom, 'u1', 'Host');
    blitzRoom.handleMessage(makeSender('u1'), { type: 'CLAIM_TEAM', teamCode: 'CSK' });
    connectUser(blitzRoom, 'u2', 'User2');
    blitzRoom.handleMessage(makeSender('u2'), { type: 'CLAIM_TEAM', teamCode: 'MI' });
    blitzRoom.handleMessage(makeSender('u1'), { type: 'START_AUCTION' });
    blitzRoom.endAuction();
    assert.equal(blitzRoom.state.tournamentEligibility?.eligible, false);
    blitzRoom.handleMessage(makeSender('u1'), { type: 'START_TOURNAMENT' });
    assert.equal((lastError(hBlitz) as any)?.code, 'TOURNAMENT_REQUIRES_MIN_11');

    // 2. Min-11 auction emits TEAM_XI_WARNING when signing 9+ non-WK players without a keeper
    const warnRoom = manager.createRoom(
      'u1',
      'XI-WRN1',
      { startingPurseCr: 200, bidTimerSeconds: 15, minSquadSize: 11, maxSquadSize: 11, maxOverseas: 4 },
      { celebrationDelayMs: 0, revealDelayMs: 0 }
    );
    const hWarn = connectUser(warnRoom, 'u1', 'Host');
    warnRoom.handleMessage(makeSender('u1'), { type: 'CLAIM_TEAM', teamCode: 'CSK' });
    connectUser(warnRoom, 'u2', 'User2');
    warnRoom.handleMessage(makeSender('u2'), { type: 'CLAIM_TEAM', teamCode: 'MI' });
    warnRoom.handleMessage(makeSender('u1'), { type: 'START_AUCTION' });

    const pureBats = CANONICAL_PLAYERS.filter((p) => !p.isOverseas && p.role === 'BATTER' && p.subRole !== 'WK');
    const keepers = CANONICAL_PLAYERS.filter((p) => !p.isOverseas && p.role === 'WICKET_KEEPER');

    // Simulate CSK buying 8 domestic batters already, then winning 9th via LOT_SOLD -> triggers soft WK warning (2 slots left)
    warnRoom.state.teamRosters.CSK.players = pureBats.slice(0, 8).map((player) => ({ player, priceLakhs: 20 }));
    warnRoom.state.currentLot = {
      player: pureBats[8],
      lotNumber: 9,
      totalLots: 182,
      highestBidLakhs: 20,
      highestBidderId: 'u1',
      highestBidderTeam: 'CSK',
      highestBidderName: 'Host',
      timerRemaining: 15,
      status: 'BIDDING',
      skipVotes: [],
    };
    (warnRoom as any).finalizeLot(true);
    const wkWarn = hWarn.messages.find((m) => m.type === 'TEAM_XI_WARNING' && m.teamCode === 'CSK') as any;
    assert.ok(wkWarn, 'Expected TEAM_XI_WARNING when 9 non-WK players signed with max 11');
    assert.equal(wkWarn.blocked, false);

    // Fill CSK to 11 without any WK + MI cleanly with 1 WK -> only 1 eligible team -> START_TOURNAMENT rejected
    warnRoom.state.teamRosters.CSK.players = pureBats.slice(0, 11).map((player) => ({ player, priceLakhs: 20 }));
    warnRoom.state.teamRosters.MI.players = [keepers[0], ...pureBats.slice(11, 21)].map((player) => ({
      player,
      priceLakhs: 20,
    }));
    warnRoom.endAuction();
    assert.equal(warnRoom.state.tournamentEligibility?.eligible, false);
    warnRoom.handleMessage(makeSender('u1'), { type: 'START_TOURNAMENT' });
    assert.equal((lastError(hWarn) as any)?.code, 'TOURNAMENT_NOT_ELIGIBLE');

    // Add a legal XI for RCB -> >= 2 eligible teams -> starts cleanly, then second START_TOURNAMENT rejects
    warnRoom.handleMessage(makeSender('u1'), { type: 'LEAVE_ROOM' });
    const trnRoom = manager.createRoom(
      'u1',
      'XI-ELG1',
      { startingPurseCr: 200, bidTimerSeconds: 15, minSquadSize: 11, maxSquadSize: 18, maxOverseas: 8 },
      { celebrationDelayMs: 0, revealDelayMs: 0 }
    );
    const hTrn = connectUser(trnRoom, 'u1', 'Host');
    trnRoom.handleMessage(makeSender('u1'), { type: 'CLAIM_TEAM', teamCode: 'CSK' });
    connectUser(trnRoom, 'u2', 'User2');
    trnRoom.handleMessage(makeSender('u2'), { type: 'CLAIM_TEAM', teamCode: 'MI' });
    trnRoom.state.phase = 'COMPLETED';
    trnRoom.state.teamRosters.CSK.players = [keepers[0], ...pureBats.slice(0, 10)].map((player) => ({
      player,
      priceLakhs: 20,
    }));
    trnRoom.state.teamRosters.MI.players = [keepers[1], ...pureBats.slice(10, 20)].map((player) => ({
      player,
      priceLakhs: 20,
    }));
    trnRoom.handleMessage(makeSender('u1'), { type: 'START_TOURNAMENT' });
    assert.equal(trnRoom.state.phase, 'TOURNAMENT');
    assert.ok(trnRoom.state.tournament);

    trnRoom.handleMessage(makeSender('u1'), { type: 'START_TOURNAMENT' });
    assert.equal((lastError(hTrn) as any)?.code, 'TOURNAMENT_ALREADY_EXISTS');
  });

  test('10-team 5-parallel-match round: defaults (60s/15s/10s), early dual-lock, anti-peek, turnId checks, auto-play & payload sizes', async () => {
    const keepers = CANONICAL_PLAYERS.filter((p) => !p.isOverseas && p.role === 'WICKET_KEEPER');
    const domesticNonWk = CANONICAL_PLAYERS.filter((p) => !p.isOverseas && p.role !== 'WICKET_KEEPER' && p.subRole !== 'WK');

    // A) Default timer room checks 60s XI prep, 15s over lock, anti-peek, late/dup turnId ignore, early dual lock, and auto-play
    const defaultRoom = manager.createRoom('u0', 'XI-10T1', {
      startingPurseCr: 200,
      bidTimerSeconds: 15,
      minSquadSize: 11,
      maxSquadSize: 18,
      maxOverseas: 8,
    });
    const conns: Record<string, RecordedConnection> = {};
    IPL_TEAM_CODES.forEach((code, idx) => {
      const uid = `u${idx}`;
      conns[code] = connectUser(defaultRoom, uid, `Mgr_${code}`);
      defaultRoom.handleMessage(makeSender(uid, `Mgr_${code}`), { type: 'CLAIM_TEAM', teamCode: code });
      const teamWk = keepers[idx % keepers.length];
      const squad = [teamWk, ...domesticNonWk.slice(idx * 10, idx * 10 + 10)];
      defaultRoom.state.teamRosters[code].players = squad.map((player) => ({ player, priceLakhs: 20 }));
    });
    const spectatorConn = connectUser(defaultRoom, 'spec-live', 'Spectator');
    defaultRoom.endAuction();

    const startTimeBefore = Date.now();
    defaultRoom.handleMessage(makeSender('u0', 'Mgr_CSK'), { type: 'START_TOURNAMENT' });
    assert.equal(defaultRoom.state.phase, 'TOURNAMENT');

    const startedMsg = spectatorConn.messages.find((m) => m.type === 'TOURNAMENT_STARTED') as any;
    assert.ok(startedMsg);
    const activeIds = Object.keys(startedMsg.activeMatches);
    assert.equal(activeIds.length, 5, '10 teams should run 5 Round-1 matches in parallel');
    for (const id of activeIds) {
      const pm = startedMsg.activeMatches[id];
      assert.equal(pm.turnState, 'XI_PREP');
      assert.ok(pm.xiPrepEndsAt - startTimeBefore >= 58_000, 'XI prep deadline should default to ~60s');
    }

    // Lock XI on Match 1 early -> advances immediately to FIRST_INNINGS with 15s turnEndsAt
    const m1Id = activeIds[0];
    const m1 = defaultRoom.state.activeMatches![m1Id];
    const teamA = m1.teamACode;
    const teamB = m1.teamBCode;
    const xiA = defaultRoom.state.teamRosters[teamA].players.map((p) => p.player.id);
    const xiB = defaultRoom.state.teamRosters[teamB].players.map((p) => p.player.id);

    // Late turnId (turnId: 5) on SUBMIT_MATCH_XI is silently ignored
    defaultRoom.handleMessage(makeSender(`u${IPL_TEAM_CODES.indexOf(teamA as any)}`), {
      type: 'SUBMIT_MATCH_XI',
      matchId: m1Id,
      turnId: 5,
      playerIds: xiA,
    });
    assert.equal(defaultRoom.state.activeMatches![m1Id].xiSubmitted.teamA, false);

    // Valid lock for Team A & Team B on turnId 0 -> starts Match 1 early!
    defaultRoom.handleMessage(makeSender(`u${IPL_TEAM_CODES.indexOf(teamA as any)}`), {
      type: 'SUBMIT_MATCH_XI',
      matchId: m1Id,
      turnId: 0,
      playerIds: xiA,
    });
    // Duplicate lock for Team A ignored
    defaultRoom.handleMessage(makeSender(`u${IPL_TEAM_CODES.indexOf(teamA as any)}`), {
      type: 'SUBMIT_MATCH_XI',
      matchId: m1Id,
      turnId: 0,
      playerIds: xiA,
    });
    assert.equal(spectatorConn.messages.filter((m) => m.type === 'MATCH_XI_LOCKED' && m.matchId === m1Id).length, 1);

    const overStartBefore = Date.now();
    defaultRoom.handleMessage(makeSender(`u${IPL_TEAM_CODES.indexOf(teamB as any)}`), {
      type: 'SUBMIT_MATCH_XI',
      matchId: m1Id,
      turnId: 0,
      playerIds: xiB,
    });
    const tossReadyMsg = spectatorConn.messages.find((m) => m.type === 'MATCH_TOSS_READY' && m.matchId === m1Id) as any;
    assert.ok(tossReadyMsg, 'Both XIs should broadcast MATCH_TOSS_READY');
    assert.equal(tossReadyMsg.match.turnId, 1);
    assert.equal(tossReadyMsg.match.turnState, 'TOSS');
    const tossWinner = tossReadyMsg.match.tossWinnerCode as string;
    const tossLoser = tossWinner === teamA ? teamB : teamA;
    const tossWinnerUid = `u${IPL_TEAM_CODES.indexOf(tossWinner as any)}`;
    const tossLoserUid = `u${IPL_TEAM_CODES.indexOf(tossLoser as any)}`;

    // Non-winner cannot submit toss decision
    defaultRoom.handleMessage(makeSender(tossLoserUid), {
      type: 'SUBMIT_TOSS_DECISION',
      matchId: m1Id,
      turnId: 1,
      decision: 'BAT',
    });
    assert.equal((lastError(conns[tossLoser]) as any)?.code, 'NOT_TOSS_WINNER');

    // Toss winner chooses BOWL -> starts Match 1 Over 1 at turnId 2
    defaultRoom.handleMessage(makeSender(tossWinnerUid), {
      type: 'SUBMIT_TOSS_DECISION',
      matchId: m1Id,
      turnId: 1,
      decision: 'BOWL',
    });
    const matchStartedMsg = spectatorConn.messages.find((m) => m.type === 'MATCH_STARTED' && m.matchId === m1Id) as any;
    assert.ok(matchStartedMsg);
    assert.equal(matchStartedMsg.match.turnId, 2);
    assert.equal(matchStartedMsg.match.turnState, 'OVER_LOCK');
    assert.equal(matchStartedMsg.match.battingFirstCode, tossLoser);
    assert.equal(matchStartedMsg.match.bowlingFirstCode, tossWinner);
    assert.ok(matchStartedMsg.match.turnEndsAt - overStartBefore >= 13_500, 'Over lock should default to ~15s');

    // Submit batting tactic for turnId 2 -> spectator must NOT see chosen tactic string!
    const batCode = matchStartedMsg.match.battingFirstCode;
    const bowlCode = matchStartedMsg.match.bowlingFirstCode;
    const batUid = `u${IPL_TEAM_CODES.indexOf(batCode)}`;
    const bowlUid = `u${IPL_TEAM_CODES.indexOf(bowlCode)}`;

    defaultRoom.handleMessage(makeSender(batUid), {
      type: 'SUBMIT_BATTING_TACTIC',
      matchId: m1Id,
      turnId: 2,
      tactic: 'Slog',
    });
    // Duplicate submit ignored
    defaultRoom.handleMessage(makeSender(batUid), {
      type: 'SUBMIT_BATTING_TACTIC',
      matchId: m1Id,
      turnId: 2,
      tactic: 'Defend',
    });
    assert.equal(spectatorConn.messages.filter((m) => m.type === 'MATCH_TURN_LOCKED').length, 1);
    const lockMsgStr = JSON.stringify(spectatorConn.messages[spectatorConn.messages.length - 1]);
    assert.equal(lockMsgStr.includes('Slog'), false, 'Pending tactic must not leak in broadcast');

    // Bowling submit with wrong turnId (0) ignored -> valid submit turnId 2 resolves Over 1 early via slim MATCH_OVER_RESULT
    const bowlXi = defaultRoom.state.teamRosters[bowlCode].players.map((p) => p.player);
    defaultRoom.handleMessage(makeSender(bowlUid), {
      type: 'SUBMIT_BOWLING_PLAN',
      matchId: m1Id,
      turnId: 0,
      bowlerId: bowlXi[6].id,
      placement: 'Attacking',
    });
    assert.equal(spectatorConn.messages.filter((m) => m.type === 'MATCH_OVER_RESULT').length, 0);

    defaultRoom.handleMessage(makeSender(bowlUid), {
      type: 'SUBMIT_BOWLING_PLAN',
      matchId: m1Id,
      turnId: 2,
      bowlerId: bowlXi[6].id,
      placement: 'Attacking',
    });

    const overResMsg = spectatorConn.messages.find((m) => m.type === 'MATCH_OVER_RESULT' && m.matchId === m1Id) as any;
    assert.ok(overResMsg, 'Both locks should immediately emit slim MATCH_OVER_RESULT');
    assert.equal(overResMsg.resolvedTurnId, 2);
    assert.equal((overResMsg as any).match, undefined, 'MATCH_OVER_RESULT must send deltas, not full MatchPublicState');
    assert.equal(typeof overResMsg.inningsDelta.runs, 'number');

    // Auto-play voting checks on Match 2 (Host non-captain blocked when both captains connected)
    const m2Id = activeIds[1];
    const m2 = defaultRoom.state.activeMatches![m2Id];
    const uidM2A = `u${IPL_TEAM_CODES.indexOf(m2.teamACode as any)}`;
    const uidM2B = `u${IPL_TEAM_CODES.indexOf(m2.teamBCode as any)}`;
    if (uidM2A !== 'u0' && uidM2B !== 'u0') {
      defaultRoom.handleMessage(makeSender('u0'), { type: 'AUTO_PLAY_MATCH', matchId: m2Id });
      assert.equal((lastError(conns.CSK) as any)?.code, 'CAPTAINS_CONNECTED');
    }
    defaultRoom.handleMessage(makeSender(uidM2A), { type: 'AUTO_PLAY_MATCH', matchId: m2Id });
    assert.equal(defaultRoom.state.activeMatches![m2Id].autoPlayVotes.length, 1);
    assert.equal(spectatorConn.messages.filter((m) => m.type === 'TOURNAMENT_MATCH_COMPLETED').length, 0);
    // Opposing captain declines auto-play -> clears pending votes and keeps match live
    defaultRoom.handleMessage(makeSender(uidM2B), { type: 'AUTO_PLAY_MATCH', matchId: m2Id, decline: true });
    assert.deepEqual(defaultRoom.state.activeMatches![m2Id].autoPlayVotes, []);
    const declineEvt = spectatorConn.messages.find((m) => m.type === 'MATCH_AUTO_PLAY_VOTED' && (m as any).declinedByTeam) as any;
    assert.ok(declineEvt);
    // Both captains accept -> auto-play completes Match 2
    defaultRoom.handleMessage(makeSender(uidM2A), { type: 'AUTO_PLAY_MATCH', matchId: m2Id });
    defaultRoom.handleMessage(makeSender(uidM2B), { type: 'AUTO_PLAY_MATCH', matchId: m2Id });
    const autoDone = spectatorConn.messages.find((m) => m.type === 'TOURNAMENT_MATCH_COMPLETED' && m.matchId === m2Id) as any;
    assert.ok(autoDone);
    assert.equal(autoDone.autoPlayed, true);
    // Other 4 parallel matches remained untouched (no bulk override)
    assert.equal(spectatorConn.messages.filter((m) => m.type === 'TOURNAMENT_MATCH_COMPLETED').length, 1);

    // Measure exact serialized wire sizes across 10 teams / 5 parallel matches (play 2 more overs on Match 1 alternating eligible bowlers)
    const activeM1 = defaultRoom.state.activeMatches![m1Id];
    const usedLast = activeM1.innings1?.lastOverBowlerId;
    const altBowlers = bowlXi
      .slice()
      .reverse()
      .filter((p) => p.role === 'BOWLER' || p.role === 'ALL_ROUNDER');
    for (let o = 0; o < 2; o++) {
      let curMatch = defaultRoom.state.activeMatches![m1Id];
      while (curMatch.turnState === 'BATTER_LOCK' && curMatch.innings1 && curMatch.innings1.unusedBatterIds.length > 0) {
        defaultRoom.handleMessage(makeSender(batUid), {
          type: 'SUBMIT_NEXT_BATTER',
          matchId: m1Id,
          turnId: curMatch.turnId,
          playerId: curMatch.innings1.unusedBatterIds[0],
        });
        curMatch = defaultRoom.state.activeMatches![m1Id];
      }
      if (curMatch.turnState !== 'OVER_LOCK') break;
      const curTurn = curMatch.turnId;
      const pickedBowler =
        altBowlers.find((p) => p.id !== (curMatch.innings1?.lastOverBowlerId ?? usedLast))?.id ?? bowlXi[7].id;
      defaultRoom.handleMessage(makeSender(batUid), {
        type: 'SUBMIT_BATTING_TACTIC',
        matchId: m1Id,
        turnId: curTurn,
        tactic: 'Drive',
      });
      defaultRoom.handleMessage(makeSender(bowlUid), {
        type: 'SUBMIT_BOWLING_PLAN',
        matchId: m1Id,
        turnId: curTurn,
        bowlerId: pickedBowler,
        placement: 'Balanced',
      });
      if (defaultRoom.state.activeMatches![m1Id].turnState === 'BATTER_LOCK') {
        const nextBatTurn = defaultRoom.state.activeMatches![m1Id].turnId;
        const nextBatId = defaultRoom.state.activeMatches![m1Id].innings1!.unusedBatterIds[0];
        defaultRoom.handleMessage(makeSender(batUid), {
          type: 'SUBMIT_NEXT_BATTER',
          matchId: m1Id,
          turnId: nextBatTurn,
          playerId: nextBatId,
        });
      }
    }

    const latestOverResMsg = spectatorConn.messages.filter((m) => m.type === 'MATCH_OVER_RESULT' && m.matchId === m1Id).slice(-1)[0] as any;
    const fullM1State = defaultRoom.state.activeMatches![m1Id];

    const snapshotOnJoinBytes = Buffer.byteLength(
      JSON.stringify({
        type: 'ROOM_STATE_SNAPSHOT',
        state: compactRoomStateForWire(defaultRoom.state),
        seq: 100,
      }),
      'utf8'
    );
    const turnStartedBytes = Buffer.byteLength(JSON.stringify(startedMsg), 'utf8');
    const matchStartedBytes = Buffer.byteLength(JSON.stringify(matchStartedMsg), 'utf8');
    const fullMatchNowBytes = Buffer.byteLength(JSON.stringify({ type: 'MATCH_STARTED', matchId: m1Id, match: fullM1State }), 'utf8');
    const turnLockBytes = Buffer.byteLength(lockMsgStr, 'utf8');
    const overDeltaBytes = Buffer.byteLength(JSON.stringify(latestOverResMsg), 'utf8');
    console.log(
      `[10-TEAM 5-MATCH SIZES] TOURNAMENT_STARTED=${turnStartedBytes}B, MATCH_STARTED=${matchStartedBytes}B, FULL_MATCH_MID=${fullMatchNowBytes}B, MATCH_TURN_LOCKED=${turnLockBytes}B, MATCH_OVER_RESULT=${overDeltaBytes}B, RESYNC_SNAPSHOT=${snapshotOnJoinBytes}B`
    );
    assert.ok(overDeltaBytes < fullMatchNowBytes, `Expected delta (${overDeltaBytes}B) < full match (${fullMatchNowBytes}B)`);
    assert.ok(overDeltaBytes * 3 < snapshotOnJoinBytes, 'Over delta must stay far smaller than 10-team resync snapshot');

    // Mid-match Auto Match Request continues remaining state from current over/balls rather than restarting from 0
    const midInn1 = fullM1State.innings1!;
    const midRuns = midInn1.runs;
    const midLegalBalls = midInn1.legalBalls;
    const midWickets = midInn1.wickets;
    const midBowlerTotals = Object.fromEntries(
      Object.entries(midInn1.bowlers)
        .filter(([, b]) => b.legalBalls > 0)
        .map(([id, b]) => [id, { legalBalls: b.legalBalls, runsConceded: b.runsConceded }])
    );
    assert.ok(midLegalBalls >= 12, 'Expected multiple manually played overs before mid-match auto-request');
    defaultRoom.handleMessage(makeSender(batUid), { type: 'AUTO_PLAY_MATCH', matchId: m1Id });
    assert.equal(defaultRoom.state.activeMatches![m1Id].autoPlayVotes.length, 1);
    assert.equal(defaultRoom.state.activeMatches![m1Id].innings1!.legalBalls, midLegalBalls);
    defaultRoom.handleMessage(makeSender(bowlUid), { type: 'AUTO_PLAY_MATCH', matchId: m1Id });
    const midAutoDone = spectatorConn.messages.find(
      (m) => m.type === 'TOURNAMENT_MATCH_COMPLETED' && m.matchId === m1Id && m.autoPlayed
    ) as any;
    assert.ok(midAutoDone, 'Mutual agreement mid-match must auto-complete remaining state immediately');
    const finalM1Fx = defaultRoom.state.tournament!.fixtures.find((f) => f.matchId === m1Id)!;
    assert.ok(finalM1Fx.scorecard?.innings1 && finalM1Fx.scorecard?.innings2);
    assert.ok(finalM1Fx.scorecard.innings1.runs >= midRuns);
    assert.ok(finalM1Fx.scorecard.innings1.wickets >= midWickets);
    assert.ok(finalM1Fx.scorecard.innings1.legalBalls >= midLegalBalls);
    for (const [bId, prevStat] of Object.entries(midBowlerTotals)) {
      const finB = finalM1Fx.scorecard.innings1.bowlers[bId];
      assert.ok(finB && finB.legalBalls >= prevStat.legalBalls && finB.runsConceded >= prevStat.runsConceded);
    }

    // Host alone CAN auto-play an active match when one captain disconnects
    const m3Id = activeIds[2];
    const m3 = defaultRoom.state.activeMatches![m3Id];
    const discUid = `u${IPL_TEAM_CODES.indexOf(m3.teamBCode as any)}`;
    const discConn = conns[m3.teamBCode];
    defaultRoom.state.participants[discUid].connected = false;
    (defaultRoom as any).connections.delete(discUid);
    if (discUid !== 'u0') {
      defaultRoom.handleMessage(makeSender('u0'), { type: 'AUTO_PLAY_MATCH', matchId: m3Id });
      assert.ok(
        spectatorConn.messages.some((m) => m.type === 'TOURNAMENT_MATCH_COMPLETED' && m.matchId === m3Id && m.autoPlayed)
      );
    } else {
      discConn.messages.length = 0;
    }

    // B) Short-timer room verifies automatic 60s->timeout default XI prep, 15s->timeout over lock, and 10s next-batter lock + parity
    const fastTrnRoom = manager.createRoom(
      'h1',
      'XI-FST1',
      { startingPurseCr: 200, bidTimerSeconds: 15, minSquadSize: 11, maxSquadSize: 18, maxOverseas: 8 },
      { celebrationDelayMs: 0, revealDelayMs: 0, xiPrepSeconds: 0.05, matchTurnSeconds: 0.05, nextBatterSeconds: 0.05, perBallRevealMs: 0 }
    );
    const cH = connectUser(fastTrnRoom, 'h1', 'FastHost');
    fastTrnRoom.handleMessage(makeSender('h1'), { type: 'CLAIM_TEAM', teamCode: 'CSK' });
    connectUser(fastTrnRoom, 'h2', 'FastTwo');
    fastTrnRoom.handleMessage(makeSender('h2'), { type: 'CLAIM_TEAM', teamCode: 'MI' });
    const fastSpec = connectUser(fastTrnRoom, 'fspec', 'FastSpec');

    // Capture join snapshot of FastSpec BEFORE START_AUCTION, then replay EVERY subsequent event!
    let evState: RoomState | null = applyRoomServerEvent(
      null,
      fastSpec.messages.find((m) => m.type === 'ROOM_STATE_SNAPSHOT')!
    );
    const replayFromIdx = fastSpec.messages.length;

    fastTrnRoom.handleMessage(makeSender('h1'), { type: 'START_AUCTION' });
    fastTrnRoom.state.teamRosters.CSK.players = [keepers[0], ...domesticNonWk.slice(0, 10)].map((player) => ({
      player,
      priceLakhs: 20,
    }));
    fastTrnRoom.state.teamRosters.MI.players = [keepers[1], ...domesticNonWk.slice(10, 20)].map((player) => ({
      player,
      priceLakhs: 20,
    }));

    fastTrnRoom.endAuction();
    fastTrnRoom.handleMessage(makeSender('h1'), { type: 'START_TOURNAMENT' });
    assert.ok(fastSpec.messages.slice(replayFromIdx).some((m) => m.type === 'TOURNAMENT_STARTED'));

    // Wait for XI prep timeout -> Toss timeout -> Match starts -> wait for multiple over timeouts
    await new Promise((r) => setTimeout(r, 320));
    const fm1 = fastSpec.messages.find((m) => m.type === 'MATCH_STARTED') as any;
    assert.ok(fm1, 'XI prep + toss timer expiration should auto-pick optimal XIs/toss and start match');
    const overDeltas = fastSpec.messages.filter((m) => m.type === 'MATCH_OVER_RESULT');
    assert.ok(overDeltas.length >= 2, 'Over lock timer expiration should simulate overs with AI defaults');

    // Replay all broadcast events through applyRoomServerEvent and verify parity with snapshot
    fastTrnRoom.handleMessage(makeSender('h1'), { type: 'PAUSE_TOURNAMENT' });
    for (let i = replayFromIdx; i < fastSpec.messages.length; i++) {
      evState = applyRoomServerEvent(evState, fastSpec.messages[i]);
    }

    const hydratedEvent = hydrateWireRoomState(evState);
    const hydratedSnap = hydrateWireRoomState(compactRoomStateForWire(fastTrnRoom.state));
    assert.deepEqual(hydratedEvent, hydratedSnap, 'Event-driven tournament state must match reconnect snapshot');

    // Sequence numbering stays monotonic during tournament
    const seqs = fastSpec.messages.slice(replayFromIdx).map((m) => (m as any).seq).filter((s) => typeof s === 'number');
    for (let i = 1; i < seqs.length; i++) {
      assert.ok(seqs[i] > seqs[i - 1], 'Tournament events must preserve monotonic seq numbering');
    }
  });

  test('auto-skips teams that reached maxSquadSize, broadcasts upcomingPlayerIds, and offsets match turnEndsAt by revealEndsAt', async () => {
    const keepers = CANONICAL_PLAYERS.filter((p) => !p.isOverseas && (p.role === 'WICKET_KEEPER' || p.subRole === 'WK'));
    const domesticNonWk = CANONICAL_PLAYERS.filter((p) => !p.isOverseas && p.role !== 'WICKET_KEEPER' && p.subRole !== 'WK');

    // 1. Auto-skip full squads & upcomingPlayerIds
    const skipRoom = manager.createRoom(
      'u1',
      'XI-AUTOSKIP',
      { startingPurseCr: 100, minSquadSize: 2, maxSquadSize: 2, maxOverseas: 2, bidTimerSeconds: 15 },
      { celebrationDelayMs: 0, revealDelayMs: 0 }
    );
    const c1 = connectUser(skipRoom, 'u1', 'User1');
    const c2 = connectUser(skipRoom, 'u2', 'User2');
    skipRoom.handleMessage(makeSender('u1'), { type: 'CLAIM_TEAM', teamCode: 'CSK' });
    skipRoom.handleMessage(makeSender('u2'), { type: 'CLAIM_TEAM', teamCode: 'MI' });
    skipRoom.handleMessage(makeSender('u1'), { type: 'START_AUCTION' });

    // Lot 1 includes upcomingPlayerIds for remaining 181 players
    const lot1Started = c1.messages.find((m) => m.type === 'LOT_STARTED') as any;
    assert.ok(lot1Started);
    assert.equal(lot1Started.upcomingPlayerIds.length, CANONICAL_PLAYERS.length - 1);

    // Fill CSK up to maxSquadSize = 2 while MI stays at 0
    skipRoom.state.teamRosters.CSK.players = domesticNonWk.slice(0, 2).map((player) => ({
      player,
      priceLakhs: 20,
    }));

    // Full team CSK voting skip returns SQUAD_FULL error; non-full team MI voting skip immediately passes Lot 1 as UNSOLD!
    skipRoom.handleMessage(makeSender('u1'), { type: 'VOTE_SKIP' });
    assert.equal((lastError(c1) as any)?.code, 'SQUAD_FULL');

    skipRoom.handleMessage(makeSender('u2'), { type: 'VOTE_SKIP' });
    assert.equal(skipRoom.state.currentLot?.status, 'UNSOLD', 'MI skip alone should immediately finalize Lot 1 when CSK is full');
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(skipRoom.state.currentLotIndex, 1, 'MI skip alone should advance past Lot 1 when CSK is full');
    assert.equal(skipRoom.state.upcomingPlayerIds?.length, CANONICAL_PLAYERS.length - 2);

    // 2. Stage 2 perBallRevealMs (1100ms) adds revealEndsAt before full turn timer
    const revRoom = manager.createRoom(
      'u1',
      'XI-REVEAL',
      { startingPurseCr: 200, minSquadSize: 11, maxSquadSize: 18, maxOverseas: 8, bidTimerSeconds: 15 },
      { celebrationDelayMs: 0, revealDelayMs: 0, xiPrepSeconds: 60, matchTurnSeconds: 15, nextBatterSeconds: 10, perBallRevealMs: 1100 }
    );
    const rc1 = connectUser(revRoom, 'u1', 'User1');
    connectUser(revRoom, 'u2', 'User2');
    revRoom.handleMessage(makeSender('u1'), { type: 'CLAIM_TEAM', teamCode: 'CSK' });
    revRoom.handleMessage(makeSender('u2'), { type: 'CLAIM_TEAM', teamCode: 'MI' });
    revRoom.handleMessage(makeSender('u1'), { type: 'START_AUCTION' });

    const xiA = [keepers[0], ...domesticNonWk.slice(0, 10)];
    const xiB = [keepers[1], ...domesticNonWk.slice(10, 20)];
    revRoom.state.teamRosters.CSK.players = xiA.map((player) => ({ player, priceLakhs: 20 }));
    revRoom.state.teamRosters.MI.players = xiB.map((player) => ({ player, priceLakhs: 20 }));
    revRoom.endAuction();
    revRoom.handleMessage(makeSender('u1'), { type: 'START_TOURNAMENT' });

    const fx = Object.values(revRoom.state.activeMatches || {})[0];
    assert.ok(fx);
    revRoom.handleMessage(makeSender('u1'), { type: 'SUBMIT_MATCH_XI', matchId: fx.matchId, turnId: 0, playerIds: xiA.map((p) => p.id) });
    revRoom.handleMessage(makeSender('u2'), { type: 'SUBMIT_MATCH_XI', matchId: fx.matchId, turnId: 0, playerIds: xiB.map((p) => p.id) });

    const revToss = revRoom.state.activeMatches![fx.matchId];
    assert.equal(revToss.turnState, 'TOSS');
    const revTossUid = revToss.tossWinnerCode === 'CSK' ? 'u1' : 'u2';
    revRoom.handleMessage(makeSender(revTossUid), { type: 'SUBMIT_TOSS_DECISION', matchId: fx.matchId, turnId: 1, decision: 'BAT' });

    const active = revRoom.state.activeMatches![fx.matchId];
    const batUid = active.battingFirstCode === 'CSK' ? 'u1' : 'u2';
    const bowlUid = active.bowlingFirstCode === 'CSK' ? 'u1' : 'u2';
    const bowlXi = active.bowlingFirstCode === 'CSK' ? xiA : xiB;

    const beforeResolve = Date.now();
    revRoom.handleMessage(makeSender(batUid), { type: 'SUBMIT_BATTING_TACTIC', matchId: fx.matchId, turnId: 2, tactic: 'Drive' });
    revRoom.handleMessage(makeSender(bowlUid), { type: 'SUBMIT_BOWLING_PLAN', matchId: fx.matchId, turnId: 2, bowlerId: bowlXi[6].id, placement: 'Balanced' });

    const overRes = rc1.messages.find((m) => m.type === 'MATCH_OVER_RESULT' && m.matchId === fx.matchId) as any;
    assert.ok(overRes);
    assert.ok(typeof overRes.revealEndsAt === 'number' && overRes.revealEndsAt > beforeResolve + overRes.balls.length * 1000);
    const expectedMinTurnMs = overRes.turnState === 'BATTER_LOCK' ? 9_500 : 14_500;
    assert.ok(overRes.turnEndsAt - overRes.revealEndsAt >= expectedMinTurnMs, 'Next decision timer must not start until revealEndsAt');
  });

  test('real HTTP + WebSocket server rejects consecutive & >4-over bowlers, completes full 20-over match and 4-team playoff tournament cleanly', async () => {
    const keepers = CANONICAL_PLAYERS.filter((p) => !p.isOverseas && p.role === 'WICKET_KEEPER');
    const pool = CANONICAL_PLAYERS.filter((p) => !p.isOverseas);

    // 1. Verify production default timers on MemoryRoom directly (60s XI prep / 15s over lock / 10s next batter)
    const prodRoom = manager.createRoom('u0', 'XI-PROD');
    assert.equal((prodRoom as any).options.xiPrepSeconds, 60);
    assert.equal((prodRoom as any).options.matchTurnSeconds, 15);
    assert.equal((prodRoom as any).options.nextBatterSeconds, 10);
    manager.deleteRoom('XI-PROD');

    // 2. Boot real HTTP + WebSocket server (in-memory repos so zero Atlas writes)
    const { server: httpServer, wss } = createAuctionHttpServer();
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const addr = httpServer.address();
    assert.ok(addr && typeof addr !== 'string');
    const wsBase = `ws://127.0.0.1:${addr.port}`;

    const teams = ['CSK', 'MI', 'RCB', 'KKR'] as const;
    const users: Array<{ token: string; userId: string; teamCode: string; ws?: WsTestClient; state?: RoomState | null }> = [];

    try {

      for (let i = 0; i < teams.length; i++) {
        const auth = await httpRequest(httpServer, 'POST', '/api/auth/guest', {
          guestId: `gst_trncap0000${i}`,
          guestSecret: `${i}`.repeat(40),
          displayName: `Capt_${teams[i]}`,
        });
        assert.equal(auth.status, 201);
        users.push({ token: auth.data.token, userId: auth.data.user.userId, teamCode: teams[i] });
      }

      const createRes = await httpRequest(
        httpServer,
        'POST',
        '/api/rooms',
        { config: { startingPurseCr: 200, bidTimerSeconds: 15, minSquadSize: 11, maxSquadSize: 18, maxOverseas: 4 } },
        users[0].token
      );
      assert.equal(createRes.status, 200);
      const roomCode = createRes.data.roomCode as string;
      const room = manager.getRoomByCode(roomCode)!;

      for (const u of users) {
        const ws = new WsTestClient(`${wsBase}/api/ws?roomCode=${roomCode}`);
        await ws.waitForOpen();
        ws.send({ type: 'AUTH', token: u.token });
        await ws.nextMessage((m) => m.type === 'AUTH_OK');
        ws.send({ type: 'JOIN_ROOM', roomCode, user: { id: u.userId, username: `Capt_${u.teamCode}` } });
        const snap = await ws.nextMessage((m) => m.type === 'ROOM_STATE_SNAPSHOT');
        u.state = applyRoomServerEvent(null, snap);
        ws.send({ type: 'CLAIM_TEAM', teamCode: u.teamCode });
        await ws.nextMessage((m) => m.type === 'TEAM_CLAIMED');
        u.ws = ws;
      }

      // Seed 4 balanced legal squads cleanly without writing to production DB
      room.handleMessage(makeSender(users[0].userId), { type: 'START_AUCTION' });
      const toPlayers = (list: typeof CANONICAL_PLAYERS) =>
        buildOptimalLegalXI(list).map((sp) => CANONICAL_PLAYER_BY_ID.get(sp.id)!);
      const squads: Record<string, typeof CANONICAL_PLAYERS> = {
        CSK: toPlayers([keepers[0], ...pool.slice(0, 18)]),
        MI: toPlayers([keepers[1], ...pool.slice(18, 36)]),
        RCB: toPlayers([keepers[2], ...pool.slice(36, 54)]),
        KKR: toPlayers([keepers[3], ...pool.slice(54, 72)]),
      };
      for (const tc of teams) {
        room.state.teamRosters[tc].players = squads[tc].map((player) => ({ player, priceLakhs: 20 }));
      }
      room.endAuction();
      assert.equal(room.state.phase, 'COMPLETED');

      // Start tournament via WS from host
      users[0].ws!.send({ type: 'START_TOURNAMENT' });
      const trnStarted = (await users[0].ws!.nextMessage((m) => m.type === 'TOURNAMENT_STARTED')) as any;
      for (const u of users) {
        u.state = applyRoomServerEvent(
          u.state!,
          (await (u.userId === users[0].userId
            ? Promise.resolve(trnStarted)
            : u.ws!.nextMessage((m) => m.type === 'TOURNAMENT_STARTED')))
        );
      }

      const activeFixtures = Object.values(trnStarted.activeMatches) as any[];
      assert.equal(activeFixtures.length, 2, '4 teams must launch 2 Round 1 matches in parallel');
      const m1 = activeFixtures.find((m) => m.teamACode === 'CSK' || m.teamBCode === 'CSK')!;
      const m2 = activeFixtures.find((m) => m.matchId !== m1.matchId)!;

      // Helper to drain pending WS messages for a captain
      const syncCaptain = (u: (typeof users)[number]) => {
        while (u.ws!.queue.length > 0) {
          const msg = u.ws!.queue.shift()!;
          if (msg.type !== 'HEARTBEAT_ACK' && msg.type !== 'ERROR') {
            u.state = applyRoomServerEvent(u.state!, msg);
          }
        }
      };

      const expectMsg = async (client: WsTestClient, pred: (m: ServerMessage) => boolean, label: string) => {
        try {
          return (await client.nextMessage(pred, 2500)) as any;
        } catch {
          throw new Error(
            `Timed out waiting for ${label}; queued=${JSON.stringify(
              client.queue.map((m: any) => (m.type === 'ERROR' ? `${m.type}:${m.code}:${m.message}` : m.type))
            )}`
          );
        }
      };

      // Submit XI for both teams in Match 1 over WS -> completes TOSS ready -> toss winner picks BAT
      const capA = users.find((u) => u.teamCode === m1.teamACode)!;
      const capB = users.find((u) => u.teamCode === m1.teamBCode)!;
      capA.ws!.send({ type: 'SUBMIT_MATCH_XI', matchId: m1.matchId, turnId: 0, playerIds: squads[capA.teamCode].map((p) => p.id) });
      capB.ws!.send({ type: 'SUBMIT_MATCH_XI', matchId: m1.matchId, turnId: 0, playerIds: squads[capB.teamCode].map((p) => p.id) });
      const tossEvtA = await expectMsg(capA.ws!, (m) => m.type === 'MATCH_TOSS_READY' && m.matchId === m1.matchId, 'MATCH_TOSS_READY_A');
      await expectMsg(capB.ws!, (m) => m.type === 'MATCH_TOSS_READY' && m.matchId === m1.matchId, 'MATCH_TOSS_READY_B');
      assert.ok((tossEvtA.match.turnEndsAt - Date.now()) >= 25_000, 'Toss window should give ~30s decision time');
      const tossCap = tossEvtA.match.tossWinnerCode === capA.teamCode ? capA : capB;
      const otherCap = tossCap.teamCode === capA.teamCode ? capB : capA;
      // Verify non-toss winner cannot submit toss decision -> server rejects NOT_TOSS_WINNER
      otherCap.ws!.send({ type: 'SUBMIT_TOSS_DECISION', matchId: m1.matchId, turnId: 1, decision: 'BAT' });
      const tossErr = await expectMsg(otherCap.ws!, (m) => m.type === 'ERROR', 'NOT_TOSS_WINNER_ERR');
      assert.equal(tossErr.code, 'NOT_TOSS_WINNER');
      // Toss winner chooses BOWL -> opponent must bat first!
      tossCap.ws!.send({ type: 'SUBMIT_TOSS_DECISION', matchId: m1.matchId, turnId: 1, decision: 'BOWL' });

      const startedA = await expectMsg(capA.ws!, (m) => m.type === 'MATCH_STARTED' && m.matchId === m1.matchId, 'MATCH_STARTED_A');
      await expectMsg(capB.ws!, (m) => m.type === 'MATCH_STARTED' && m.matchId === m1.matchId, 'MATCH_STARTED_B');
      assert.equal(startedA.match.tossDecision, 'BOWL');
      assert.equal(startedA.match.battingFirstCode, otherCap.teamCode);
      assert.equal(startedA.match.bowlingFirstCode, tossCap.teamCode);
      syncCaptain(capA);
      syncCaptain(capB);
      // Re-pull latest state via JSON wire snapshot just like a reconnecting browser
      const snapWire = JSON.parse(JSON.stringify(compactRoomStateForWire(room.state)));
      capA.state = hydrateWireRoomState(snapWire);
      capB.state = hydrateWireRoomState(JSON.parse(JSON.stringify(compactRoomStateForWire(room.state))));

      // Verify server rejects consecutive bowler after Over 1 AND >4 overs by same bowler over WS!
      let testedConsecutiveReject = false;
      let testedOver4Reject = false;
      let over1BowlerId = '';
      let over1BowlerCount = 0;
      let safety = 0;

      while (capA.state!.activeMatches?.[m1.matchId] && safety++ < 200) {
        // Stay comfortably below dev-server's 30-msgs / 2s WS rate limiter across 40+ turns (including rejection probes & toss)
        await new Promise((r) => setTimeout(r, 90));
        const liveMatch = capA.state!.activeMatches![m1.matchId];
        const inn =
          liveMatch.phase === 'SUPER_OVER_SECOND'
            ? liveMatch.superOver2!
            : liveMatch.phase === 'SUPER_OVER_FIRST'
            ? liveMatch.superOver1!
            : liveMatch.phase === 'SECOND_INNINGS'
            ? liveMatch.innings2!
            : liveMatch.innings1!;

        const batCap = inn.battingTeamCode === capA.teamCode ? capA : capB;
        const bowlCap = inn.bowlingTeamCode === capA.teamCode ? capA : capB;

        if (liveMatch.turnState === 'BATTER_LOCK') {
          const prevBallsBeforeWicket = [...liveMatch.recentBalls];
          const nextBatId = inn.unusedBatterIds[0];
          batCap.ws!.send({ type: 'SUBMIT_NEXT_BATTER', matchId: m1.matchId, turnId: liveMatch.turnId, playerId: nextBatId });
          const nextRes = await expectMsg(
            capA.ws!,
            (m) => m.type === 'MATCH_OVER_RESULT' && m.matchId === m1.matchId,
            `BATTER_LOCK_RES_A_turn=${liveMatch.turnId}`
          );
          await expectMsg(
            capB.ws!,
            (m) => m.type === 'MATCH_OVER_RESULT' && m.matchId === m1.matchId,
            `BATTER_LOCK_RES_B_turn=${liveMatch.turnId}`
          );
          capA.state = applyRoomServerEvent(capA.state!, nextRes);
          capB.state = applyRoomServerEvent(capB.state!, nextRes);
          if (nextRes.balls.length > 0 && prevBallsBeforeWicket.length > 0 && prevBallsBeforeWicket[0].over === nextRes.balls[0].over && prevBallsBeforeWicket[0].innings === nextRes.balls[0].innings) {
            assert.equal(
              capA.state!.activeMatches![m1.matchId].recentBalls.length,
              prevBallsBeforeWicket.length + nextRes.balls.length,
              'Client recentBalls must preserve pre-wicket deliveries in the same over'
            );
            assert.equal(capA.state!.activeMatches![m1.matchId].revealBallCount, nextRes.balls.length);
          }
          if (nextRes.phase === 'COMPLETED') {
            const doneA = await expectMsg(capA.ws!, (m) => m.type === 'TOURNAMENT_MATCH_COMPLETED' && m.matchId === m1.matchId, 'MATCH_DONE_A');
            await expectMsg(capB.ws!, (m) => m.type === 'TOURNAMENT_MATCH_COMPLETED' && m.matchId === m1.matchId, 'MATCH_DONE_B');
            capA.state = applyRoomServerEvent(capA.state!, doneA);
            capB.state = applyRoomServerEvent(capB.state!, doneA);
            break;
          }
          continue;
        }

        const xiBowlSim = squads[inn.bowlingTeamCode].map(toSimPlayer);
        const eligible = getEligibleBowlersForInnings(xiBowlSim, inn);
        assert.ok(eligible.length > 0);
        if (inn.lastOverBowlerId && !inn.isSuperOver) {
          assert.equal(eligible.some((b) => b.id === inn.lastOverBowlerId), false);
        }

        // Test server WS rejection of consecutive bowler right after Over 1!
        if (!testedConsecutiveReject && inn.inningsNumber === 1 && !inn.isSuperOver && inn.lastOverBowlerId && inn.currentOverLegalBalls === 0) {
          testedConsecutiveReject = true;
          bowlCap.ws!.send({
            type: 'SUBMIT_BOWLING_PLAN',
            matchId: m1.matchId,
            turnId: liveMatch.turnId,
            bowlerId: inn.lastOverBowlerId,
            placement: 'Balanced',
          });
          const err = await expectMsg(bowlCap.ws!, (m) => m.type === 'ERROR', 'CONSECUTIVE_ERR');
          assert.equal(err.code, 'INVALID_BOWLER');
          assert.match(err.message, /consecutive/i);
        }

        // Pick over1BowlerId whenever eligible until reaching 4 overs, then prove server rejects 5th over!
        let chosenBowlerId = eligible[0].id;
        if (inn.inningsNumber === 1 && !inn.isSuperOver) {
          if (!over1BowlerId) {
            over1BowlerId = eligible[0].id;
            over1BowlerCount = 1;
          } else if (over1BowlerCount < 4 && eligible.some((b) => b.id === over1BowlerId)) {
            chosenBowlerId = over1BowlerId;
            over1BowlerCount++;
          } else if (
            over1BowlerCount === 4 &&
            !testedOver4Reject &&
            inn.currentOverLegalBalls === 0 &&
            inn.lastOverBowlerId !== over1BowlerId
          ) {
            testedOver4Reject = true;
            bowlCap.ws!.send({
              type: 'SUBMIT_BOWLING_PLAN',
              matchId: m1.matchId,
              turnId: liveMatch.turnId,
              bowlerId: over1BowlerId,
              placement: 'Balanced',
            });
            const err = await expectMsg(bowlCap.ws!, (m) => m.type === 'ERROR', 'OVER4_ERR');
            assert.equal(err.code, 'INVALID_BOWLER');
            assert.match(err.message, /maximum 4 overs/i);
          }
        }

        const lastBallBatter =
          (inn.strikerId === null || inn.nonStrikerId === null) && inn.unusedBatterIds.length > 0
            ? inn.unusedBatterIds[0]
            : undefined;
        batCap.ws!.send({
          type: 'SUBMIT_BATTING_TACTIC',
          matchId: m1.matchId,
          turnId: liveMatch.turnId,
          tactic: 'Loft',
          ...(lastBallBatter ? { nextBatterId: lastBallBatter } : {}),
        });
        bowlCap.ws!.send({
          type: 'SUBMIT_BOWLING_PLAN',
          matchId: m1.matchId,
          turnId: liveMatch.turnId,
          bowlerId: chosenBowlerId,
          placement: 'Balanced',
        });

        const overMsg = await expectMsg(
          capA.ws!,
          (m) => m.type === 'MATCH_OVER_RESULT' && m.matchId === m1.matchId,
          `OVER_RES_A_turn=${liveMatch.turnId}_phase=${liveMatch.phase}`
        );
        await expectMsg(
          capB.ws!,
          (m) => m.type === 'MATCH_OVER_RESULT' && m.matchId === m1.matchId,
          `OVER_RES_B_turn=${liveMatch.turnId}_phase=${liveMatch.phase}`
        );
        capA.state = applyRoomServerEvent(capA.state!, overMsg);
        capB.state = applyRoomServerEvent(capB.state!, overMsg);

        if (overMsg.phase === 'COMPLETED') {
          const finMatch = capA.state!.activeMatches![m1.matchId]!;
          assert.ok(finMatch.innings1 && finMatch.innings2);
          assert.equal(finMatch.innings2.battingTeamCode, finMatch.innings1.bowlingTeamCode);
          assert.equal(finMatch.innings2.bowlingTeamCode, finMatch.innings1.battingTeamCode);
          for (const innState of [finMatch.innings1, finMatch.innings2]) {
            const sumBatRuns = Object.values(innState.batters).reduce((s, b) => s + b.runs, 0);
            const sumBatBalls = Object.values(innState.batters).reduce((s, b) => s + b.balls, 0);
            const totExt = innState.extras.wides + innState.extras.noBalls + innState.extras.byes + innState.extras.legByes;
            assert.equal(innState.runs, sumBatRuns + totExt);
            assert.equal(sumBatBalls, innState.legalBalls + innState.extras.noBalls);
            assert.equal(
              Object.values(innState.bowlers).reduce((s, b) => s + b.legalBalls, 0),
              innState.legalBalls
            );
            for (const bw of Object.values(innState.bowlers)) {
              assert.ok(bw.legalBalls <= 24);
            }
            for (const bt of Object.values(innState.batters)) {
              if (bt.isOut) {
                assert.equal(/^c field\b/i.test(bt.dismissalText || ''), false);
              }
            }
          }
          for (const innNo of [1, 2] as const) {
            const ovs = finMatch.overSummaries.filter((o) => o.innings === innNo && !o.isSuperOver);
            for (let k = 1; k < ovs.length; k++) {
              assert.notEqual(
                ovs[k].bowlerId,
                ovs[k - 1].bowlerId,
                `Consecutive bowler in inn=${innNo}: ov ${ovs[k - 1].overNumber} (${ovs[k - 1].bowlerId}) -> ov ${ovs[k].overNumber} (${ovs[k].bowlerId}) | ${JSON.stringify(ovs.map((x) => `${x.overNumber}:${x.bowlerId}`))}`
              );
            }
          }
          const doneA = await expectMsg(capA.ws!, (m) => m.type === 'TOURNAMENT_MATCH_COMPLETED' && m.matchId === m1.matchId, 'MATCH_DONE_A');
          await expectMsg(capB.ws!, (m) => m.type === 'TOURNAMENT_MATCH_COMPLETED' && m.matchId === m1.matchId, 'MATCH_DONE_B');
          capA.state = applyRoomServerEvent(capA.state!, doneA);
          capB.state = applyRoomServerEvent(capB.state!, doneA);
          break;
        }
      }

      assert.equal(testedConsecutiveReject, true, 'Should have verified WS rejection of consecutive overs');
      assert.equal(testedOver4Reject, true, 'Should have verified WS rejection of >4 overs');
      const m1Fixture = capA.state!.tournament!.fixtures.find((f) => f.matchId === m1.matchId)!;
      assert.equal(m1Fixture.status, 'COMPLETED');
      assert.ok(m1Fixture.scorecard?.innings1 && m1Fixture.scorecard?.innings2, 'Completed fixture must preserve full scorecard');
      assert.ok(m1Fixture.scorecard?.tossWinnerCode, 'Completed fixture scorecard must record toss winner');

      // Complete all remaining tournament matches (league + playoffs + final) through real WS auto-play votes & verify progression!
      let roundGuard = 0;
      while (room.state.phase !== 'COMPLETED' && roundGuard++ < 15) {
        const currentMatches = Object.values(room.state.activeMatches || {});
        for (const fx of currentMatches) {
          const uA = users.find((u) => u.teamCode === fx.teamACode)!;
          const uB = users.find((u) => u.teamCode === fx.teamBCode)!;
          uA.ws!.send({ type: 'AUTO_PLAY_MATCH', matchId: fx.matchId });
          uB.ws!.send({ type: 'AUTO_PLAY_MATCH', matchId: fx.matchId });
          await new Promise((r) => setTimeout(r, 30));
        }
      }

      assert.equal(room.state.phase, 'COMPLETED');
      assert.equal(room.state.tournament?.phase, 'COMPLETED');
      assert.ok(room.state.tournament?.championTeamCode);
      assert.ok(room.state.tournament?.runnerUpTeamCode);
      assert.equal(room.state.tournament?.fixtures.every((f) => f.status === 'COMPLETED'), true);

      // Verify standings points balance (6 league matches -> total points across 4 teams = 12)
      const totalPts = room.state.tournament!.standings.reduce((s, r) => s + r.points, 0);
      assert.equal(totalPts, 12);
    } finally {
      for (const u of users) {
        try {
          u.ws?.close();
        } catch {}
      }
      for (const c of wss.clients) {
        c.terminate();
      }
      wss.close();
      httpServer.closeAllConnections?.();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });

  test('unsold re-entry voting runs at end of sets when teams have squad gap, re-queues on YES and closes on NO', async () => {
    const room = manager.createRoom(
      'u1',
      'XI-UNSOLDV',
      { startingPurseCr: 100, minSquadSize: 2, maxSquadSize: 3, maxOverseas: 2, bidTimerSeconds: 15 },
      { celebrationDelayMs: 0, revealDelayMs: 0, setVotingDurationSec: 5, setVotingResolveDelayMs: 0 }
    );
    const c1 = connectUser(room, 'u1', 'User1');
    const c2 = connectUser(room, 'u2', 'User2');
    room.handleMessage(makeSender('u1'), { type: 'CLAIM_TEAM', teamCode: 'CSK' });
    room.handleMessage(makeSender('u2'), { type: 'CLAIM_TEAM', teamCode: 'MI' });
    room.handleMessage(makeSender('u1'), { type: 'START_AUCTION' });

    const lots = (room as any).auctionLots as any[];
    assert.ok(lots.length > 3);
    // Simulate earlier UNSOLD players in soldLog & one team under maxSquadSize (1 < 3)
    const pUnsold1 = lots[0];
    const pUnsold2 = lots[1];
    room.state.soldLog.push(
      { player: pUnsold1, teamCode: null, priceLakhs: pUnsold1.auction.basePriceLakhs, status: 'UNSOLD' },
      { player: pUnsold2, teamCode: null, priceLakhs: pUnsold2.auction.basePriceLakhs, status: 'UNSOLD' }
    );
    room.state.teamRosters.CSK.players = [{ player: lots[2], priceLakhs: 50 }];
    room.state.teamRosters.MI.players = [{ player: lots[3], priceLakhs: 50 }];

    // Jump straight to the final lot in queue and pass it UNSOLD
    (room as any).startLot(lots.length - 1);
    room.handleMessage(makeSender('u1'), { type: 'VOTE_SKIP' });
    room.handleMessage(makeSender('u2'), { type: 'VOTE_SKIP' });
    await new Promise((r) => setTimeout(r, 20));

    assert.ok(room.state.unsoldVotingState, 'Unsold re-entry voting state should open');
    assert.equal(room.state.unsoldVotingState!.status, 'VOTING');
    assert.equal(room.state.unsoldVotingState!.unsoldCount, 3);
    assert.equal(room.state.unsoldVotingState!.underfilledTeams.length, 2);

    // Majority votes YES -> re-auctions the 3 unsold lots!
    room.handleMessage(makeSender('u1'), { type: 'VOTE_UNSOLD_REDO', choice: 'YES' });
    room.handleMessage(makeSender('u2'), { type: 'VOTE_UNSOLD_REDO', choice: 'YES' });
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(room.state.phase, 'AUCTION');
    assert.equal(room.state.unsoldVotingState, null);
    assert.equal(room.state.currentLot?.player.id, pUnsold1.id, 'First unsold player should start immediately in re-entry pass');
    assert.equal(c1.messages.some((m) => m.type === 'UNSOLD_VOTING_STATE'), true);

    // Skip remaining 3 unsold lots (awaiting async lot transition between each) -> vote opens again -> vote NO to end cleanly!
    for (let k = 0; k < 3; k++) {
      room.handleMessage(makeSender('u1'), { type: 'VOTE_SKIP' });
      room.handleMessage(makeSender('u2'), { type: 'VOTE_SKIP' });
      await new Promise((r) => setTimeout(r, 15));
    }

    assert.equal(room.state.unsoldVotingState?.status, 'VOTING');
    room.handleMessage(makeSender('u1'), { type: 'VOTE_UNSOLD_REDO', choice: 'NO' });
    room.handleMessage(makeSender('u2'), { type: 'VOTE_UNSOLD_REDO', choice: 'NO' });
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(room.state.phase, 'COMPLETED', 'Voting NO must finalize the auction');
    assert.equal(c2.messages.some((m) => m.type === 'AUCTION_COMPLETED'), true);

    // Non-host cannot re-open unsold voting; Host CAN re-open from Completed screen before tournament
    room.handleMessage(makeSender('u2'), { type: 'TRIGGER_UNSOLD_VOTING' });
    assert.equal(lastError(c2)?.code, 'HOST_ONLY');
    room.handleMessage(makeSender('u1'), { type: 'TRIGGER_UNSOLD_VOTING' });
    assert.equal(room.state.phase, 'AUCTION');
    assert.equal(room.state.unsoldVotingState?.status, 'VOTING');
    assert.equal(room.state.unsoldVotingState?.unsoldCount, 3);
    room.handleMessage(makeSender('u1'), { type: 'VOTE_UNSOLD_REDO', choice: 'YES' });
    room.handleMessage(makeSender('u2'), { type: 'VOTE_UNSOLD_REDO', choice: 'YES' });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(room.state.currentLot?.player.id, pUnsold1.id);
  });
});
