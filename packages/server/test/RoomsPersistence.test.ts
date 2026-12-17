import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import dotenv from 'dotenv';
import path from 'node:path';
import { BSON } from 'mongodb';
import { WebSocket } from 'ws';
import { CANONICAL_PLAYERS, ServerMessage, fromWirePlayerRef, hydrateWireRoomState } from '@ipl-mock-auction/shared';
import { RoomManager } from '../src/rooms/RoomManager.js';
import {
  ROOM_INDEX_DEFINITIONS,
  assertSafeTestDatabase,
  closeMongoPool,
  getConfiguredMongoDbName,
  getMongoDb,
  isMongoConfigured,
} from '../src/db/mongo.js';
import {
  IRoomsRepository,
  MemoryRoomsRepository,
  MongoRoomsRepository,
  RoomDocument,
  extractPastRoomSummary,
  serializeRoomStateToDocument,
} from '../src/db/roomsRepository.js';
import { RoomPersistenceQueue } from '../src/db/roomPersistence.js';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

const TEST_MONGO_DB = process.env.MONGODB_TEST_DB?.trim() || 'bidxi_test';
process.env.MONGODB_DB = TEST_MONGO_DB;

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address();
      if (!addr || typeof addr === 'string') {
        s.close();
        reject(new Error('Failed to get free port'));
        return;
      }
      const p = addr.port;
      s.close(() => resolve(p));
    });
  });
}

async function waitForHealth(port: number, timeoutMs = 15_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Server did not become healthy in time');
}

class WsClient {
  public ws: WebSocket;
  public queue: ServerMessage[] = [];
  private waiters: Array<(msg: ServerMessage) => void> = [];

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.on('message', (data) => {
      const msg = JSON.parse(data.toString()) as ServerMessage;
      const w = this.waiters.shift();
      if (w) w(msg);
      else this.queue.push(msg);
    });
  }

  public waitForOpen(): Promise<void> {
    if (this.ws.readyState === WebSocket.OPEN) return Promise.resolve();
    return new Promise((resolve, reject) => {
      this.ws.once('open', () => resolve());
      this.ws.once('error', reject);
    });
  }

  public nextMessage(predicate?: (m: ServerMessage) => boolean, timeoutMs = 4000): Promise<ServerMessage> {
    if (predicate) {
      const idx = this.queue.findIndex(predicate);
      if (idx !== -1) {
        const [item] = this.queue.splice(idx, 1);
        return Promise.resolve(item);
      }
    } else if (this.queue.length > 0) {
      return Promise.resolve(this.queue.shift()!);
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WS timeout')), timeoutMs);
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

  public send(msg: unknown) {
    this.ws.send(JSON.stringify(msg));
  }

  public close() {
    if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
      this.ws.close();
    }
  }
}

describe('Phase 4: MongoDB Rooms Persistence, Crash Recovery, Coalescing Queue & TTL Retention', () => {
  test('5-minute simulated 4-team auction writes zero per bid/tick and coalesces snapshots', async () => {
    const mgr = RoomManager.getInstance();
    mgr.clearAllForTest();

    let writes = 0;
    const fakeRepo: IRoomsRepository = {
      async createRoom() { writes += 1; },
      async saveSnapshotIfNewer() { writes += 1; return true; },
      async deleteByCode() { writes += 1; },
      async findByCode() { return null; },
      async findRestorableRooms() { return []; },
      async claimOwnership() {},
      async findActiveRoomForUser() { return null; },
      async findPastRoomsForUser() { return []; },
    };

    const queue = new RoomPersistenceQueue(fakeRepo, { debounceMs: 5000 });
    mgr.setPersistence(queue);

    try {
      const room = mgr.createRoom('u1', 'XI-SIM5', {
        startingPurseCr: 100,
        bidTimerSeconds: 15,
        minSquadSize: 2,
        maxSquadSize: 5,
        maxOverseas: 2,
      }, { celebrationDelayMs: 0, lotAfkGraceMs: 0, revealDelayMs: 0 });

      const teams = ['CSK', 'MI', 'RCB', 'KKR'];
      const users = ['u1', 'u2', 'u3', 'u4'];
      for (let i = 0; i < 4; i++) {
        const uid = users[i];
        room.addConnection(uid, { userId: uid, send() {} });
        room.handleMessage({ userId: uid, username: `User${i}`, accountType: 'guest', isVerified: true }, {
          type: 'JOIN_ROOM',
          roomCode: 'XI-SIM5',
          user: { id: uid, username: `User${i}` },
        });
        room.handleMessage({ userId: uid, username: `User${i}`, accountType: 'guest', isVerified: true }, {
          type: 'CLAIM_TEAM',
          teamCode: teams[i],
        });
      }

      // Start auction and simulate 5 minutes (300s) across 15 lots with 6 rapid bids per lot + ticks
      room.handleMessage({ userId: 'u1', username: 'User0', accountType: 'guest', isVerified: true }, { type: 'START_AUCTION' });
      await new Promise((r) => setTimeout(r, 30));
      const writesBeforeLots = writes;

      let totalBidsPlaced = 0;
      for (let lotIdx = 0; lotIdx < 15; lotIdx++) {
        await new Promise((r) => setTimeout(r, 15));
        const lot = room.state.currentLot!;
        const writesRightBeforeBids = writes;

        // 6 rapid bids alternating across teams inside 1 lot (must produce 0 immediate DB writes!)
        for (let b = 0; b < 6; b++) {
          const uid = users[b % 4];
          const amount = b === 0 ? lot.player.auction.basePriceLakhs : lot.highestBidLakhs + 25;
          room.handleMessage({ userId: uid, username: uid, accountType: 'guest', isVerified: true }, {
            type: 'PLACE_BID',
            amountLakhs: amount,
            lotNumber: lot.lotNumber,
          });
          totalBidsPlaced += 1;
        }
        assert.equal(writes, writesRightBeforeBids, 'Bidding MUST NOT perform immediate DB writes');

        // Finalize lot -> 1 coalesced write (cancels debounce)
        room.handleMessage({ userId: 'u1', username: 'User0', accountType: 'guest', isVerified: true }, { type: 'FORCE_SKIP_LOT' });
        await new Promise((r) => setTimeout(r, 20));
      }

      room.endAuction();
      await room.toPersistenceDocument(false);
      await new Promise((r) => setTimeout(r, 50));

      const stats = queue.getStats();
      console.log('[5-MIN SIM STATS]', JSON.stringify({
        totalBidsPlaced,
        simulatedSeconds: 300,
        writesBeforeLots,
        totalWritesSucceeded: stats.totalWritesSucceeded,
        writesByReason: stats.writesByReason,
      }));
      assert.equal(totalBidsPlaced, 90);
      // 1 create + 4 team claims + 1 start + 15 lot finalized + 1 end = ~22 writes (never 90+ per-bid + 300 per-tick!)
      assert.ok(stats.totalWritesSucceeded <= 25, `Expected <=25 coalesced writes, got ${stats.totalWritesSucceeded}`);
    } finally {
      mgr.clearAllForTest();
    }
  });

  test('finished 182-lot room document stays compact and fits Free Tier comfortably', () => {
    const mgr = RoomManager.getInstance();
    mgr.clearAllForTest();
    const room = mgr.createRoom('host-size', 'XI-S182');
    const teams = ['CSK', 'MI', 'RCB', 'KKR', 'RR', 'SRH', 'GT', 'LSG', 'DC', 'PK'];
    for (let i = 0; i < teams.length; i++) {
      const uid = `u_${i}`;
      room.state.participants[uid] = {
        userId: uid,
        username: `Manager_${i}`,
        role: i === 0 ? 'HOST' : 'OWNER',
        teamCode: teams[i],
        teamName: teams[i],
        isHost: i === 0,
        isReady: true,
        connected: true,
        joinedAt: Date.now(),
      };
      room.state.teamAssignments[teams[i]] = uid;
    }

    for (let i = 0; i < CANONICAL_PLAYERS.length; i++) {
      const p = CANONICAL_PLAYERS[i];
      const teamCode = teams[i % teams.length];
      room.state.teamRosters[teamCode].players.push({ player: p, priceLakhs: p.auction.basePriceLakhs });
      room.state.teamRosters[teamCode].purseRemainingLakhs -= p.auction.basePriceLakhs;
      room.state.soldLog.push({
        player: p,
        teamCode: i % 10 === 9 ? null : teamCode,
        priceLakhs: i % 10 === 9 ? 0 : p.auction.basePriceLakhs,
        status: i % 10 === 9 ? 'UNSOLD' : 'SOLD',
      });
    }
    room.state.phase = 'COMPLETED';
    room.finishedAt = new Date();

    const doc = room.toPersistenceDocument(true);
    const bsonBytes = BSON.calculateObjectSize(doc);
    const fitsIn512Mb = Math.floor((512 * 1024 * 1024) / bsonBytes);
    console.log(`[182-LOT DOC SIZE] ${bsonBytes} bytes (${(bsonBytes / 1024).toFixed(2)} KB) -> fits ~${fitsIn512Mb} rooms in 512 MB`);

    assert.ok(bsonBytes < 40 * 1024, `Expected compact <40KB 182-lot doc, got ${bsonBytes} bytes`);
    assert.ok(fitsIn512Mb > 12_000);
    mgr.clearAllForTest();
  });

  if (isMongoConfigured()) {
    test(
      'Atlas test database rooms indexes, IXSCAN active lookup, version guard, 30s takeover guard, DB disconnect recovery, and kill+restart mid-lot restore',
      { timeout: 90_000 },
      async () => {
        assertSafeTestDatabase(getConfiguredMongoDbName());
        const db = await getMongoDb();
        const roomsRepo = new MongoRoomsRepository(db);
        const col = db.collection<RoomDocument>('rooms');
        const createdRoomCodes: string[] = [];
        const createdUserIds: string[] = [];

        try {
          // 1. Verify all 4 rooms indexes including TTL exist
          const indexes = await col.indexes();
          const indexNames = indexes.map((i) => i.name);
          for (const def of ROOM_INDEX_DEFINITIONS) {
            assert.ok(indexNames.includes(def.name), `Missing rooms index ${def.name}`);
          }
          const ttlIdx = indexes.find((i) => i.name === 'rooms_expiresAt_ttl');
          assert.equal(ttlIdx?.expireAfterSeconds, 0);

          // 2. Verify active-room query uses IXSCAN on `rooms_participants_userId_status` (NOT COLLSCAN)
          const explain: any = await col
            .find({ 'participants.userId': 'probe_user', status: { $in: ['LOBBY', 'AUCTION'] } })
            .explain('queryPlanner');
          const winningPlanStr = JSON.stringify(explain?.queryPlanner?.winningPlan || {});
          assert.match(winningPlanStr, /IXSCAN/);
          assert.equal(winningPlanStr.includes('COLLSCAN'), false);

          // 3. Version monotonicity & 30s instanceId takeover rule
          const guardCode = `XI-G${Date.now().toString(36).slice(-4).toUpperCase()}`;
          createdRoomCodes.push(guardCode);
          const now = new Date();
          const baseDoc = serializeRoomStateToDocument({
            state: {
              roomId: `room_guard_${Date.now()}`,
              roomCode: guardCode,
              phase: 'LOBBY',
              hostId: 'u_guard',
              config: { startingPurseCr: 100, bidTimerSeconds: 15, minSquadSize: 2, maxSquadSize: 2, maxOverseas: 1, bidIncrementLakhs: 20 },
              participants: {
                u_guard: { userId: 'u_guard', username: 'Guard', role: 'HOST', teamCode: 'CSK', teamName: 'CSK', isHost: true, isReady: true, connected: false, joinedAt: Date.now() },
              },
              teamAssignments: { CSK: 'u_guard' },
              teamRosters: {},
              currentLotIndex: 0,
              soldLog: [],
            },
            version: 5,
            instanceId: 'other-live-instance',
            createdAt: now,
            finishedAt: null,
            now,
          });
          await roomsRepo.createRoom(baseDoc);

          // Lower version write MUST NOT overwrite v5
          const staleWriteOk = await roomsRepo.saveSnapshotIfNewer({ ...baseDoc, version: 3 });
          assert.equal(staleWriteOk, false);

          // Fresh room (<30s) owned by another instance MUST NOT be taken over
          const freshTakeover = await roomsRepo.findRestorableRooms({
            currentInstanceId: 'restoring-instance',
            staleThresholdMs: 30_000,
          });
          assert.equal(freshTakeover.some((d) => d.code === guardCode), false);

          // Stale >30s room IS eligible for takeover
          await col.updateOne({ code: guardCode }, { $set: { updatedAt: new Date(Date.now() - 35_000) } });
          const staleTakeover = await roomsRepo.findRestorableRooms({
            currentInstanceId: 'restoring-instance',
            staleThresholdMs: 30_000,
          });
          assert.equal(staleTakeover.some((d) => d.code === guardCode), true);

          // 4. Mid-auction DB disconnect / error -> auction runs uninterrupted -> catches up when DB returns
          const mgr = RoomManager.getInstance();
          mgr.clearAllForTest();
          let simulateDbOutage = false;
          const flakyRepo: IRoomsRepository = {
            createRoom: (d) => (simulateDbOutage ? Promise.reject(new Error('Simulated Mongo outage')) : roomsRepo.createRoom(d)),
            saveSnapshotIfNewer: (d) => (simulateDbOutage ? Promise.reject(new Error('Simulated Mongo outage')) : roomsRepo.saveSnapshotIfNewer(d)),
            deleteByCode: (c) => roomsRepo.deleteByCode(c),
            findByCode: (c) => roomsRepo.findByCode(c),
            findRestorableRooms: (p) => roomsRepo.findRestorableRooms(p),
            claimOwnership: (c, i, v) => roomsRepo.claimOwnership(c, i, v),
            findActiveRoomForUser: (u) => roomsRepo.findActiveRoomForUser(u),
            findPastRoomsForUser: (u, l) => roomsRepo.findPastRoomsForUser(u, l),
          };
          const flakyQueue = new RoomPersistenceQueue(flakyRepo, { baseRetryMs: 80, debounceMs: 5000 });
          mgr.setPersistence(flakyQueue);

          const outageCode = `XI-O${Date.now().toString(36).slice(-4).toUpperCase()}`;
          createdRoomCodes.push(outageCode);
          const rOut = mgr.createRoom('host-out', outageCode, { startingPurseCr: 100, bidTimerSeconds: 15, minSquadSize: 2, maxSquadSize: 2, maxOverseas: 1 }, { celebrationDelayMs: 0, revealDelayMs: 0 });
          rOut.addConnection('host-out', { userId: 'host-out', send() {} });
          rOut.handleMessage({ userId: 'host-out', username: 'HostOut', accountType: 'guest', isVerified: true }, { type: 'JOIN_ROOM', roomCode: outageCode, user: { id: 'host-out', username: 'HostOut' } });
          rOut.handleMessage({ userId: 'host-out', username: 'HostOut', accountType: 'guest', isVerified: true }, { type: 'CLAIM_TEAM', teamCode: 'CSK' });
          rOut.handleMessage({ userId: 'host-out', username: 'HostOut', accountType: 'guest', isVerified: true }, { type: 'START_AUCTION' });
          await new Promise((r) => setTimeout(r, 150));

          // Disconnect DB mid-auction, place bid + finalize SOLD in memory without crashing or stalling!
          simulateDbOutage = true;
          const outLot1 = rOut.state.currentLot!;
          rOut.handleMessage({ userId: 'host-out', username: 'HostOut', accountType: 'guest', isVerified: true }, {
            type: 'PLACE_BID',
            amountLakhs: outLot1.player.auction.basePriceLakhs,
            lotNumber: outLot1.lotNumber,
          });
          rOut.handleMessage({ userId: 'host-out', username: 'HostOut', accountType: 'guest', isVerified: true }, { type: 'FORCE_SKIP_LOT' });
          assert.equal(rOut.state.soldLog.length, 1);
          await new Promise((r) => setTimeout(r, 180));
          assert.ok(flakyQueue.getStats().totalWritesFailed > 0);

          // Restore Mongo -> retry catches up automatically in test database!
          simulateDbOutage = false;
          await new Promise((r) => setTimeout(r, 400));
          const caughtUpDoc = await roomsRepo.findByCode(outageCode);
          assert.ok(caughtUpDoc);
          assert.equal(caughtUpDoc.snapshot.soldLog.length, 1);
          assert.equal(caughtUpDoc.snapshot.teamRosters['CSK'].players.length, 1);
          mgr.clearAllForTest();

          // 5. Real child-process kill (SIGKILL) & restart mid-lot against Atlas test database!
          const port = await getFreePort();
          const serverEnv = {
            ...process.env,
            PORT: String(port),
            HOST: '127.0.0.1',
            MONGODB_DB: TEST_MONGO_DB,
            ROOM_RESTORE_STALE_MS: '0',
          };
          const serverEntry = path.resolve(process.cwd(), 'dist-node/dev-server.js');
          let proc1 = spawn('node', [serverEntry], { cwd: process.cwd(), env: serverEnv, stdio: ['ignore', 'pipe', 'pipe'] });
          let proc2: ReturnType<typeof spawn> | null = null;

          try {
            await waitForHealth(port);

            const regHost = await (await fetch(`http://127.0.0.1:${port}/api/auth/guest`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ guestId: `gst_kill_h_${Date.now().toString(36)}`, guestSecret: 'k'.repeat(40), displayName: 'KillHost' }),
            })).json();
            const regGuest = await (await fetch(`http://127.0.0.1:${port}/api/auth/guest`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ guestId: `gst_kill_g_${Date.now().toString(36)}`, guestSecret: 'm'.repeat(40), displayName: 'KillGuest' }),
            })).json();
            createdUserIds.push(regHost.user.userId, regGuest.user.userId);

            const roomCreate = await (await fetch(`http://127.0.0.1:${port}/api/rooms`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${regHost.token}` },
              body: JSON.stringify({ config: { startingPurseCr: 100, bidTimerSeconds: 20, minSquadSize: 2, maxSquadSize: 2, maxOverseas: 1 } }),
            })).json();
            const killRoomCode = roomCreate.roomCode as string;
            createdRoomCodes.push(killRoomCode);

            const hWs1 = new WsClient(`ws://127.0.0.1:${port}/api/ws?roomCode=${killRoomCode}`);
            const gWs1 = new WsClient(`ws://127.0.0.1:${port}/api/ws?roomCode=${killRoomCode}`);
            await Promise.all([hWs1.waitForOpen(), gWs1.waitForOpen()]);

            hWs1.send({ type: 'AUTH', token: regHost.token });
            await hWs1.nextMessage((m) => m.type === 'AUTH_OK');
            gWs1.send({ type: 'AUTH', token: regGuest.token });
            await gWs1.nextMessage((m) => m.type === 'AUTH_OK');

            hWs1.send({ type: 'JOIN_ROOM', roomCode: killRoomCode, user: { id: regHost.user.userId, username: 'KillHost' } });
            await hWs1.nextMessage((m) => m.type === 'ROOM_STATE_SNAPSHOT');
            gWs1.send({ type: 'JOIN_ROOM', roomCode: killRoomCode, user: { id: regGuest.user.userId, username: 'KillGuest' } });
            await gWs1.nextMessage((m) => m.type === 'ROOM_STATE_SNAPSHOT');

            hWs1.send({ type: 'CLAIM_TEAM', teamCode: 'CSK' });
            await hWs1.nextMessage((m) => m.type === 'TEAM_CLAIMED' && m.teamCode === 'CSK');
            gWs1.send({ type: 'CLAIM_TEAM', teamCode: 'MI' });
            await hWs1.nextMessage((m) => m.type === 'TEAM_CLAIMED' && m.teamCode === 'MI');
            await gWs1.nextMessage((m) => m.type === 'TEAM_CLAIMED' && m.teamCode === 'MI');

            hWs1.send({ type: 'START_AUCTION' });
            const startLotMsg = await hWs1.nextMessage((m) => m.type === 'LOT_STARTED' && m.lotNumber === 1) as any;
            const lot1Player = fromWirePlayerRef(startLotMsg)!;
            const lot1Base = lot1Player.auction.basePriceLakhs;
            if (typeof startLotMsg.revealAt === 'number' && startLotMsg.revealAt > Date.now()) {
              await new Promise((r) => setTimeout(r, startLotMsg.revealAt - Date.now() + 25));
            }

            // Sell Lot 1 to CSK -> moves to Lot 2 after 3s celebration
            hWs1.send({ type: 'PLACE_BID', amountLakhs: lot1Base, lotNumber: 1 });
            await gWs1.nextMessage((m) => m.type === 'BID_UPDATE' && m.highestBidderTeam === 'CSK');
            gWs1.send({ type: 'VOTE_SKIP' });
            await hWs1.nextMessage((m) => m.type === 'LOT_SOLD');

            // Wait for Lot 2 start, then host places opening bid on Lot 2 and waits >5s for 5s debounced snapshot
            const lot2Msg = await hWs1.nextMessage((m) => m.type === 'LOT_STARTED' && m.lotNumber === 2, 7000) as any;
            const lot2Player = fromWirePlayerRef(lot2Msg)!;
            const lot2Base = lot2Player.auction.basePriceLakhs;
            if (typeof lot2Msg.revealAt === 'number' && lot2Msg.revealAt > Date.now()) {
              await new Promise((r) => setTimeout(r, lot2Msg.revealAt - Date.now() + 25));
            }
            hWs1.send({ type: 'PLACE_BID', amountLakhs: lot2Base, lotNumber: 2 });
            await gWs1.nextMessage((m) => m.type === 'BID_UPDATE' && m.lotNumber === 2 && m.highestBidderTeam === 'CSK');

            // Wait 5.4s so the debounced snapshot flushes Lot 2 bid to Mongo without pausing/finalizing
            await new Promise((r) => setTimeout(r, 5400));

            hWs1.close();
            gWs1.close();
            proc1.kill('SIGKILL');
            await new Promise<void>((resolve) => proc1.once('exit', () => resolve()));

            // Boot fresh Server Instance 2 against same Atlas test database
            proc2 = spawn('node', [serverEntry], { cwd: process.cwd(), env: serverEnv, stdio: ['ignore', 'pipe', 'pipe'] });
            await waitForHealth(port);

            // Active-match lookup works immediately using indexed participants.userId
            const activeCheck = await (await fetch(`http://127.0.0.1:${port}/api/user/active-match`, {
              headers: { Authorization: `Bearer ${regGuest.token}` },
            })).json();
            assert.equal(activeCheck.hasActiveMatch, true);
            assert.equal(activeCheck.roomCode, killRoomCode);

            // Unknown code still returns 404
            const missingRes = await fetch(`http://127.0.0.1:${port}/api/rooms/XI-NONE9`, {
              headers: { Authorization: `Bearer ${regHost.token}` },
            });
            assert.equal(missingRes.status, 404);

            // Reconnect both sockets -> room comes back PAUSED with restoredPauseNotice: true and intact bids/purses/squads!
            const hWs2 = new WsClient(`ws://127.0.0.1:${port}/api/ws?roomCode=${killRoomCode}`);
            const gWs2 = new WsClient(`ws://127.0.0.1:${port}/api/ws?roomCode=${killRoomCode}`);
            await Promise.all([hWs2.waitForOpen(), gWs2.waitForOpen()]);

            hWs2.send({ type: 'AUTH', token: regHost.token });
            await hWs2.nextMessage((m) => m.type === 'AUTH_OK');
            gWs2.send({ type: 'AUTH', token: regGuest.token });
            await gWs2.nextMessage((m) => m.type === 'AUTH_OK');

            hWs2.send({ type: 'JOIN_ROOM', roomCode: killRoomCode, user: { id: regHost.user.userId, username: 'KillHost' } });
            const hRestored = await hWs2.nextMessage((m) => m.type === 'ROOM_STATE_SNAPSHOT') as any;
            assert.equal(hRestored.state.phase, 'AUCTION');
            assert.equal(hRestored.state.isPaused, true);
            assert.equal(hRestored.state.restoredPauseNotice, true);
            assert.equal(hRestored.state.teamRosters['CSK'].players.length, 1);
            assert.equal(hRestored.state.teamRosters['CSK'].purseRemainingLakhs, 10000 - lot1Base);
            assert.equal(hRestored.state.currentLot.lotNumber, 2);
            assert.equal(hRestored.state.currentLot.highestBidLakhs, lot2Base);
            assert.equal(hRestored.state.currentLot.highestBidderTeam, 'CSK');

            gWs2.send({ type: 'JOIN_ROOM', roomCode: killRoomCode, user: { id: regGuest.user.userId, username: 'KillGuest' } });
            await gWs2.nextMessage((m) => m.type === 'ROOM_STATE_SNAPSHOT');

            // Guest cannot resume (HOST_ONLY); Host resumes cleanly!
            gWs2.send({ type: 'RESUME_AUCTION' });
            const deniedResume = await gWs2.nextMessage((m) => m.type === 'ERROR') as any;
            assert.equal(deniedResume.code, 'HOST_ONLY');

            hWs2.send({ type: 'RESUME_AUCTION' });
            const resumedSnap = await gWs2.nextMessage((m) => m.type === 'ROOM_STATE_SNAPSHOT' && m.state.isPaused === false) as any;
            assert.equal(resumedSnap.state.restoredPauseNotice, false);

            // Host concludes auction -> receives authoritative teamRatings leaderboard & persists to past-rooms
            hWs2.send({ type: 'END_AUCTION' });
            const completedMsg = (await hWs2.nextMessage((m) => m.type === 'AUCTION_COMPLETED')) as any;
            assert.ok(Array.isArray(completedMsg.summary?.teamRatings));
            assert.equal(completedMsg.summary.teamRatings.length, 2);
            assert.ok(typeof completedMsg.summary.teamRatings[0].headlineSummary === 'string');
            assert.ok(Array.isArray(completedMsg.summary.teamRatings[0].pros));
            assert.ok(Array.isArray(completedMsg.summary.teamRatings[0].cons));
            let pastRes: any = { rooms: [] };
            const pastDeadline = Date.now() + 3000;
            while (Date.now() < pastDeadline) {
              pastRes = await (await fetch(`http://127.0.0.1:${port}/api/user/past-rooms`, {
                headers: { Authorization: `Bearer ${regHost.token}` },
              })).json();
              if (pastRes.rooms?.some((r: any) => r.roomCode === killRoomCode)) break;
              await new Promise((r) => setTimeout(r, 150));
            }
            assert.ok(pastRes.rooms.some((r: any) => r.roomCode === killRoomCode));

            hWs2.close();
            gWs2.close();
          } finally {
            try { proc1.kill('SIGKILL'); } catch {}
            try { proc2?.kill('SIGKILL'); } catch {}
          }
        } finally {
          if (createdRoomCodes.length > 0) {
            await col.deleteMany({ code: { $in: createdRoomCodes } });
          }
          if (createdUserIds.length > 0) {
            await db.collection<any>('users').deleteMany({ _id: { $in: createdUserIds } });
          }
          await closeMongoPool();
        }
      }
    );
  }

  test('keep-alive activities coalesce to 1 write/min window, extend expiresAt via claimOwnership, and preserve finished expiresAt', async () => {
    const mgr = RoomManager.getInstance();
    mgr.clearAllForTest();

    let writes = 0;
    const baseRepo = new MemoryRoomsRepository();
    const countedRepo: IRoomsRepository = {
      createRoom: async (doc) => {
        writes += 1;
        return baseRepo.createRoom(doc);
      },
      saveSnapshotIfNewer: async (doc) => {
        writes += 1;
        return baseRepo.saveSnapshotIfNewer(doc);
      },
      deleteByCode: (code) => baseRepo.deleteByCode(code),
      findByCode: (code) => baseRepo.findByCode(code),
      findRestorableRooms: (p) => baseRepo.findRestorableRooms(p),
      claimOwnership: (c, i, v) => baseRepo.claimOwnership(c, i, v),
      findActiveRoomForUser: (u) => baseRepo.findActiveRoomForUser(u),
      findPastRoomsForUser: (u, l) => baseRepo.findPastRoomsForUser(u, l),
    };

    // Default activity debounce is 60_000 ms (1 minute); use 120ms here to verify coalescing window in test
    const defaultQueue = new RoomPersistenceQueue(countedRepo);
    assert.equal((defaultQueue as any).activityDebounceMs, 60_000);

    const queue = new RoomPersistenceQueue(countedRepo, {
      instanceId: 'inst_old',
      debounceMs: 40,
      activityDebounceMs: 120,
    });
    mgr.setPersistence(queue);

    const makeSender = (userId: string, username: string) =>
      ({ userId, username, accountType: 'guest' as const, isVerified: true as const });

    const room = mgr.createRoom('host1', 'XI-TTL1', { bidTimerSeconds: 10 }, { lobbyDisconnectGraceMs: 0 }, 'HostOne');
    await queue.flushPending();
    const writesAfterCreate = writes;
    assert.equal(writesAfterCreate, 1);
    const createdDoc = await baseRepo.findByCode('XI-TTL1');
    assert.ok(createdDoc);

    // Ensure non-zero elapsed clock before activity burst
    await new Promise((r) => setTimeout(r, 25));

    // Burst of lobby keep-alive activities: JOIN_ROOM (join + reconnect), TOGGLE_READY, UPDATE_CONFIG, lobby leave
    room.addConnection('host1', { userId: 'host1', send: () => {} });
    room.handleMessage(makeSender('host1', 'HostOne'), {
      type: 'JOIN_ROOM',
      roomCode: 'XI-TTL1',
      user: { id: 'host1', username: 'HostOne' },
    });
    room.addConnection('u2', { userId: 'u2', send: () => {} });
    room.handleMessage(makeSender('u2', 'UserTwo'), {
      type: 'JOIN_ROOM',
      roomCode: 'XI-TTL1',
      user: { id: 'u2', username: 'UserTwo' },
    });
    room.handleMessage(makeSender('u2', 'UserTwo'), { type: 'TOGGLE_READY' });
    room.handleMessage(makeSender('host1', 'HostOne'), { type: 'UPDATE_CONFIG', config: { bidTimerSeconds: 15 } });
    room.handleMessage(makeSender('host1', 'HostOne'), {
      type: 'JOIN_ROOM',
      roomCode: 'XI-TTL1',
      user: { id: 'host1', username: 'HostOne' },
    });
    room.handleMessage(makeSender('u2', 'UserTwo'), { type: 'LEAVE_ROOM' });

    // Must NOT write synchronously per action
    assert.equal(writes, writesAfterCreate);

    await new Promise((r) => setTimeout(r, 170));
    assert.equal(writes, writesAfterCreate + 1);
    const updatedDoc = await baseRepo.findByCode('XI-TTL1');
    assert.ok(updatedDoc);
    assert.ok(updatedDoc.expiresAt.getTime() > createdDoc.expiresAt.getTime());

    // claimOwnership during restore extends expiresAt on stale unfinished room
    const oldUpdated = new Date(Date.now() - 20 * 60 * 60 * 1000);
    const oldExpires = new Date(Date.now() + 4 * 60 * 60 * 1000);
    (baseRepo as any).docs.get('XI-TTL1').updatedAt = oldUpdated;
    (baseRepo as any).docs.get('XI-TTL1').expiresAt = oldExpires;

    mgr.clearAllForTest();
    const newQueue = new RoomPersistenceQueue(countedRepo, {
      instanceId: 'inst_new',
      debounceMs: 40,
      activityDebounceMs: 120,
    });
    mgr.setPersistence(newQueue);
    const restored = await mgr.restoreUnfinishedRooms(30_000);
    assert.equal(restored, 1);
    const claimedDoc = await baseRepo.findByCode('XI-TTL1');
    assert.ok(claimedDoc);
    assert.ok(claimedDoc.expiresAt.getTime() > Date.now() + 23 * 60 * 60 * 1000);

    // Auction set vote + host SELECT_NEXT_SET coalesce & bump expiresAt
    const restoredRoom = mgr.getRoomByCode('XI-TTL1')!;
    restoredRoom.addConnection('host1', { userId: 'host1', send: () => {} });
    restoredRoom.handleMessage(makeSender('host1', 'HostOne'), { type: 'CLAIM_TEAM', teamCode: 'CSK' });
    restoredRoom.addConnection('u3', { userId: 'u3', send: () => {} });
    restoredRoom.handleMessage(makeSender('u3', 'UserThree'), {
      type: 'JOIN_ROOM',
      roomCode: 'XI-TTL1',
      user: { id: 'u3', username: 'UserThree' },
    });
    restoredRoom.handleMessage(makeSender('u3', 'UserThree'), { type: 'CLAIM_TEAM', teamCode: 'MI' });
    restoredRoom.handleMessage(makeSender('host1', 'HostOne'), { type: 'START_AUCTION' });
    await newQueue.flushPending();
    const preSetDoc = await baseRepo.findByCode('XI-TTL1');
    assert.ok(preSetDoc);

    await new Promise((r) => setTimeout(r, 25));
    const nextSetCode = restoredRoom.state.upcomingSets?.[0];
    if (nextSetCode) {
      restoredRoom.handleMessage(makeSender('host1', 'HostOne'), { type: 'SELECT_NEXT_SET', setCode: nextSetCode });
    }
    restoredRoom.state.setVotingState = {
      status: 'VOTING',
      eligibleSets: restoredRoom.state.upcomingSets?.slice(0, 2) || ['BATTERS', 'ALL_ROUNDERS'],
      votes: {},
      timerRemaining: 10,
    };
    restoredRoom.handleMessage(makeSender('host1', 'HostOne'), {
      type: 'VOTE_NEXT_SET',
      setCode: restoredRoom.state.setVotingState.eligibleSets[0],
    });
    await new Promise((r) => setTimeout(r, 170));
    const postSetDoc = await baseRepo.findByCode('XI-TTL1');
    assert.ok(postSetDoc);
    assert.ok(postSetDoc.expiresAt.getTime() > preSetDoc.expiresAt.getTime());

    // Finished room: expiresAt stays fixed at finishedAt + 7 days across reconnect & claimOwnership
    restoredRoom.handleMessage(makeSender('host1', 'HostOne'), { type: 'END_AUCTION' });
    await newQueue.flushPending();
    const finishedDoc = await baseRepo.findByCode('XI-TTL1');
    assert.ok(finishedDoc && finishedDoc.finishedAt);
    const fixedExpiry = finishedDoc.expiresAt.getTime();
    assert.equal(fixedExpiry, finishedDoc.finishedAt.getTime() + 7 * 24 * 60 * 60 * 1000);

    const writesAtFinish = writes;
    await new Promise((r) => setTimeout(r, 30));
    restoredRoom.handleMessage(makeSender('u3', 'UserThree'), {
      type: 'JOIN_ROOM',
      roomCode: 'XI-TTL1',
      user: { id: 'u3', username: 'UserThree' },
    });
    await new Promise((r) => setTimeout(r, 160));
    assert.equal(writes, writesAtFinish);
    await baseRepo.claimOwnership('XI-TTL1', 'inst_other', finishedDoc.version + 1);
    const afterFinishedDoc = await baseRepo.findByCode('XI-TTL1');
    assert.equal(afterFinishedDoc?.expiresAt.getTime(), fixedExpiry);

    mgr.clearAllForTest();
  });

  if (isMongoConfigured()) {
    test(
      'eligible COMPLETED auction and active TOURNAMENT mid-match state survive Render restart in bidxi_test without leaking pending locks',
      { timeout: 60_000 },
      async () => {
        assertSafeTestDatabase(getConfiguredMongoDbName());
        const db = await getMongoDb();
        const roomsRepo = new MongoRoomsRepository(db);
        const col = db.collection<RoomDocument>('rooms');
        const trnCode = `XI-TR${Date.now().toString(36).slice(-3).toUpperCase()}`;

        try {
          const mgr = RoomManager.getInstance();
          mgr.clearAllForTest();
          const q1 = new RoomPersistenceQueue(roomsRepo, { instanceId: 'render-inst-1', debounceMs: 50 });
          mgr.setPersistence(q1);

          const keepers = CANONICAL_PLAYERS.filter((p) => !p.isOverseas && p.role === 'WICKET_KEEPER');
          const domestic = CANONICAL_PLAYERS.filter((p) => !p.isOverseas && p.role !== 'WICKET_KEEPER' && p.subRole !== 'WK');

          const room = mgr.createRoom(
            'host-tr',
            trnCode,
            { startingPurseCr: 200, bidTimerSeconds: 15, minSquadSize: 11, maxSquadSize: 18, maxOverseas: 8 },
            { celebrationDelayMs: 0, revealDelayMs: 0, xiPrepSeconds: 60, matchTurnSeconds: 15, nextBatterSeconds: 10 },
            'HostTR'
          );
          const sendHost = { userId: 'host-tr', username: 'HostTR', accountType: 'guest' as const, isVerified: true as const };
          const sendP2 = { userId: 'p2-tr', username: 'P2TR', accountType: 'guest' as const, isVerified: true as const };
          const hostMsgs: ServerMessage[] = [];
          const p2Msgs: ServerMessage[] = [];

          room.addConnection('host-tr', { userId: 'host-tr', send: (m) => hostMsgs.push(m) });
          room.handleMessage(sendHost, { type: 'JOIN_ROOM', roomCode: trnCode, user: { id: 'host-tr', username: 'HostTR' } });
          room.handleMessage(sendHost, { type: 'CLAIM_TEAM', teamCode: 'CSK' });

          room.addConnection('p2-tr', { userId: 'p2-tr', send: (m) => p2Msgs.push(m) });
          room.handleMessage(sendP2, { type: 'JOIN_ROOM', roomCode: trnCode, user: { id: 'p2-tr', username: 'P2TR' } });
          room.handleMessage(sendP2, { type: 'CLAIM_TEAM', teamCode: 'MI' });

          room.handleMessage(sendHost, { type: 'START_AUCTION' });
          room.state.teamRosters.CSK.players = [keepers[0], ...domestic.slice(0, 10)].map((player) => ({ player, priceLakhs: 20 }));
          room.state.teamRosters.MI.players = [keepers[1], ...domestic.slice(10, 20)].map((player) => ({ player, priceLakhs: 20 }));
          room.endAuction();
          await mgr.flushPersistence(5000);

          const savedCompleted = await roomsRepo.findByCode(trnCode);
          assert.ok(savedCompleted && savedCompleted.finishedAt);
          const expectedCompletedExp = savedCompleted.expiresAt.getTime();
          assert.equal(savedCompleted.snapshot.tournamentEligibility?.eligible, true);

          // 1. Wipe server memory -> restore COMPLETED eligible auction -> preserves 7d TTL & starts tournament cleanly!
          mgr.clearAllForTest();
          const q2 = new RoomPersistenceQueue(roomsRepo, { instanceId: 'render-inst-2', debounceMs: 50 });
          mgr.setPersistence(q2);
          const restoredCompletedCount = await mgr.restoreUnfinishedRooms(0, {
            xiPrepSeconds: 60,
            matchTurnSeconds: 15,
            nextBatterSeconds: 10,
          });
          assert.ok(restoredCompletedCount >= 1);

          const docAfterClaim = await roomsRepo.findByCode(trnCode);
          assert.equal(docAfterClaim?.expiresAt.getTime(), expectedCompletedExp);

          const rRestored = mgr.getRoomByCode(trnCode)!;
          assert.equal(rRestored.state.phase, 'COMPLETED');
          rRestored.addConnection('host-tr', { userId: 'host-tr', send: (m) => hostMsgs.push(m) });
          rRestored.handleMessage(sendHost, { type: 'JOIN_ROOM', roomCode: trnCode, user: { id: 'host-tr', username: 'HostTR' } });
          rRestored.addConnection('p2-tr', { userId: 'p2-tr', send: (m) => p2Msgs.push(m) });
          rRestored.handleMessage(sendP2, { type: 'JOIN_ROOM', roomCode: trnCode, user: { id: 'p2-tr', username: 'P2TR' } });

          rRestored.handleMessage(sendHost, { type: 'START_TOURNAMENT' });
          assert.equal(rRestored.state.phase, 'TOURNAMENT');

          const matchId = Object.keys(rRestored.state.activeMatches!)[0];
          const xiCsk = rRestored.state.teamRosters.CSK.players.map((e) => e.player.id);
          const xiMi = rRestored.state.teamRosters.MI.players.map((e) => e.player.id);
          rRestored.handleMessage(sendHost, { type: 'SUBMIT_MATCH_XI', matchId, turnId: 0, playerIds: xiCsk });
          rRestored.handleMessage(sendP2, { type: 'SUBMIT_MATCH_XI', matchId, turnId: 0, playerIds: xiMi });

          const tossMatch = rRestored.state.activeMatches![matchId];
          assert.equal(tossMatch.turnState, 'TOSS');
          const tossSender = tossMatch.tossWinnerCode === 'CSK' ? sendHost : sendP2;
          rRestored.handleMessage(tossSender, { type: 'SUBMIT_TOSS_DECISION', matchId, turnId: 1, decision: 'BAT' });

          // Lock batting tactic for turnId 2 BEFORE simulated Render crash, without bowling lock yet
          const pubMatch = rRestored.state.activeMatches![matchId];
          const batFirst = pubMatch.battingFirstCode!;
          const batSender = batFirst === 'CSK' ? sendHost : sendP2;
          const bowlSender = batFirst === 'CSK' ? sendP2 : sendHost;
          const bowlRoster = (batFirst === 'CSK' ? xiMi : xiCsk);

          rRestored.handleMessage(batSender, { type: 'SUBMIT_BATTING_TACTIC', matchId, turnId: 2, tactic: 'Loft' });
          await mgr.flushPersistence(5000);

          // 2. Wipe server memory mid-match -> restore paused -> verify pending tactic does not leak -> resume & resolve turn 1!
          mgr.clearAllForTest();
          const q3 = new RoomPersistenceQueue(roomsRepo, { instanceId: 'render-inst-3', debounceMs: 50 });
          mgr.setPersistence(q3);
          await mgr.restoreUnfinishedRooms(0, {
            xiPrepSeconds: 60,
            matchTurnSeconds: 15,
            nextBatterSeconds: 10,
          });

          const rMid = mgr.getRoomByCode(trnCode)!;
          assert.equal(rMid.state.phase, 'TOURNAMENT');
          assert.equal(rMid.state.isPaused, true);
          assert.equal(rMid.state.restoredPauseNotice, true);
          assert.equal(rMid.state.activeMatches![matchId].battingLocked, true);
          assert.equal(rMid.state.activeMatches![matchId].bowlingLocked, false);
          assert.equal(JSON.stringify(rMid.state.activeMatches![matchId]).includes('Loft'), false);

          const snapMsgs: ServerMessage[] = [];
          rMid.addConnection('host-tr', { userId: 'host-tr', send: (m) => snapMsgs.push(m) });
          rMid.handleMessage(sendHost, { type: 'JOIN_ROOM', roomCode: trnCode, user: { id: 'host-tr', username: 'HostTR' } });
          rMid.addConnection('p2-tr', { userId: 'p2-tr', send: (m) => snapMsgs.push(m) });
          rMid.handleMessage(sendP2, { type: 'JOIN_ROOM', roomCode: trnCode, user: { id: 'p2-tr', username: 'P2TR' } });

          rMid.handleMessage(sendHost, { type: 'RESUME_TOURNAMENT' });
          assert.equal(rMid.state.isPaused, false);

          // Bowling captain submits for turnId 2 -> immediately resolves Over 1 using persisted battingLock!
          rMid.handleMessage(bowlSender, {
            type: 'SUBMIT_BOWLING_PLAN',
            matchId,
            turnId: 2,
            bowlerId: bowlRoster[6],
            placement: 'Balanced',
          });
          const overMsg = snapMsgs.find((m) => m.type === 'MATCH_OVER_RESULT' && m.resolvedTurnId === 2) as any;
          assert.ok(overMsg, 'Restored match should resolve turnId 2 cleanly using persisted battingLock');
          assert.equal(overMsg.nextTurnId, 3);

          await mgr.flushPersistence(5000);
          mgr.clearAllForTest();
        } finally {
          await col.deleteMany({ code: trnCode });
          await closeMongoPool();
        }
      }
    );
  }

  test('extractPastRoomSummary preserves all franchises teamRosters and config for past room inspection', () => {
    const mgr = new RoomManager({ celebrationDelayMs: 0, revealDelayMs: 0 });
    const room = mgr.createRoom('u1', 'XI-PAST9', { startingPurseCr: 100, minSquadSize: 5, maxSquadSize: 5, maxOverseas: 2 });
    const send1 = { userId: 'u1', username: 'Host', accountType: 'guest' as const, isVerified: true };
    const send2 = { userId: 'u2', username: 'Rival', accountType: 'guest' as const, isVerified: true };
    room.addConnection('u1', { userId: 'u1', send: () => {} });
    room.addConnection('u2', { userId: 'u2', send: () => {} });
    room.handleMessage(send1, { type: 'JOIN_ROOM', roomCode: 'XI-PAST9', user: { id: 'u1', username: 'Host' } });
    room.handleMessage(send2, { type: 'JOIN_ROOM', roomCode: 'XI-PAST9', user: { id: 'u2', username: 'Rival' } });
    room.handleMessage(send1, { type: 'CLAIM_TEAM', teamCode: 'CSK' });
    room.handleMessage(send2, { type: 'CLAIM_TEAM', teamCode: 'MI' });
    room.state.teamRosters.CSK.players = [{ player: CANONICAL_PLAYERS[0], priceLakhs: 500 }];
    room.state.teamRosters.CSK.purseRemainingLakhs = 9500;
    room.state.teamRosters.MI.players = [{ player: CANONICAL_PLAYERS[1], priceLakhs: 400 }];
    room.state.teamRosters.MI.purseRemainingLakhs = 9600;
    room.endAuction();

    const doc = room.toPersistenceDocument(true);
    const summary = extractPastRoomSummary(doc, 'u1');
    assert.ok(summary);
    assert.equal(summary.teamCode, 'CSK');
    assert.equal(summary.teamRosters?.CSK.players[0].player.id, CANONICAL_PLAYERS[0].id);
    assert.equal(summary.teamRosters?.MI.players[0].player.id, CANONICAL_PLAYERS[1].id);
    assert.equal(summary.teamRosters?.MI.purseRemainingLakhs, 9600);
    assert.equal(summary.config?.maxSquadSize, 5);
  });
});
