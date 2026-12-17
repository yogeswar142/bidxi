import {
  RoomState,
  Participant,
  AuctionConfig,
  ClientMessage,
  ServerMessage,
  TeamRoster,
  CANONICAL_PLAYERS,
  MIN_PLAYER_BASE_PRICE_LAKHS,
  Player,
  buildAuctionLotSequence,
  IPL_TEAM_CODES,
  ROOM_CONFIG_LIMITS,
  getDefaultBidIncrementLakhs,
  validateBidAmount,
  calculateMaxAllowedBidLakhs,
  evaluateRoomTeamRatings,
  evaluateTeamAuctionEligibilityWarning,
  evaluateTournamentRoomEligibility,
  isTournamentEligibleConfig,
  createTournamentState,
  compactRoomStateForWire,
  compactTeamRostersForWire,
  toWirePlayerRef,
} from '@ipl-mock-auction/shared';
import { sendAuctionSummaryDMs } from '../discord/dmService.js';
import { VerifiedSender, sanitizeAvatarUrl, sanitizeUsername } from '../auth/connectionIdentity.js';
import { validatePartialConfig } from '../validation/messages.js';
import { RoomPersistenceQueue } from '../db/roomPersistence.js';
import {
  RoomDocument,
  deserializeDocumentToRoomState,
  serializeRoomStateToDocument,
} from '../db/roomsRepository.js';
import { TournamentMatchRunner } from './TournamentMatchRunner.js';

export interface RoomConnection {
  userId: string;
  send: (msg: ServerMessage) => void;
  sendRaw?: (rawJson: string) => void;
  close?: (code?: number, reason?: string) => void;
}

export interface RoomLifecycleOptions {
  lobbyDisconnectGraceMs?: number;
  hostDisconnectGraceMs?: number;
  uncontestedSkipGraceMs?: number;
  lotAfkGraceMs?: number;
  celebrationDelayMs?: number;
  setVotingDurationSec?: number;
  setVotingResolveDelayMs?: number;
  revealDelayMs?: number;
  idleExpiryMs?: number;
  xiPrepSeconds?: number;
  matchTurnSeconds?: number;
  nextBatterSeconds?: number;
  perBallRevealMs?: number;
}

const DEFAULT_OPTIONS: Required<RoomLifecycleOptions> = {
  lobbyDisconnectGraceMs: 10_000,
  hostDisconnectGraceMs: 15_000,
  uncontestedSkipGraceMs: 45_000,
  lotAfkGraceMs: 15_000,
  celebrationDelayMs: 3_000,
  setVotingDurationSec: 10,
  setVotingResolveDelayMs: 2_500,
  revealDelayMs: 500,
  idleExpiryMs: 20 * 60 * 1000,
  xiPrepSeconds: 60,
  matchTurnSeconds: 15,
  nextBatterSeconds: 10,
  perBallRevealMs: 1100,
};

function syncParticipantRole(p: Participant): Participant {
  if (p.role === 'SPECTATOR') {
    p.isHost = false;
    p.teamCode = null;
    p.teamName = null;
    return p;
  }
  p.role = p.isHost ? 'HOST' : p.teamCode ? 'OWNER' : 'PARTICIPANT';
  return p;
}

function computeRemainingSetCounts(lots: Player[], startIndex: number): Record<string, number> {
  const counts: Record<string, number> = {};
  for (let i = startIndex; i < lots.length; i++) {
    const code = lots[i]?.auctionSet || 'UBOWL';
    counts[code] = (counts[code] || 0) + 1;
  }
  return counts;
}

function createInitialRosters(purseCr: number): Record<string, TeamRoster> {
  const rosters: Record<string, TeamRoster> = {};
  for (const code of IPL_TEAM_CODES) {
    rosters[code] = {
      teamCode: code,
      purseRemainingLakhs: purseCr * 100,
      players: [],
    };
  }
  return rosters;
}

function isSyncDebugEnabled(): boolean {
  const raw = process.env.DEBUG_SYNC;
  return raw === '1' || raw === 'true';
}

function logServerSyncTiming(
  roomCode: string,
  scope: 'BROADCAST' | 'UNICAST',
  msg: ServerMessage,
  recipientCount: number,
  preSerialized?: string
) {
  if (!isSyncDebugEnabled()) return;
  const raw = preSerialized ?? JSON.stringify(msg);
  const bytes = Buffer.byteLength(raw, 'utf8');
  const lotNumber =
    msg.type === 'BID_UPDATE' || msg.type === 'LOT_STARTED' || msg.type === 'LOT_SOLD' || msg.type === 'LOT_UNSOLD'
      ? msg.lotNumber
      : msg.type === 'ROOM_STATE_SNAPSHOT'
      ? msg.state.currentLot?.lotNumber
      : undefined;
  console.log(
    `[SYNC_TIMING][SERVER_${scope}] room=${roomCode} type=${msg.type} bytes=${bytes} recipients=${recipientCount} serverTime=${msg.serverTime ?? ''}${
      lotNumber !== undefined ? ` lot=${lotNumber}` : ''
    }`
  );
}

export class MemoryRoom {
  public state: RoomState;
  public lastActivityAt: number = Date.now();
  public version = 1;
  public readonly createdAt: Date;
  public finishedAt: Date | null = null;

  private connections: Map<string, RoomConnection> = new Map();
  private lotExpiryTimeout: ReturnType<typeof setTimeout> | null = null;
  private lotTransitionTimeout: ReturnType<typeof setTimeout> | null = null;
  private setVotingExpiryTimeout: ReturnType<typeof setTimeout> | null = null;
  private setVotingResolveTimeout: ReturnType<typeof setTimeout> | null = null;
  private unsoldVotingExpiryTimeout: ReturnType<typeof setTimeout> | null = null;
  private unsoldVotingResolveTimeout: ReturnType<typeof setTimeout> | null = null;
  private lobbyGraceTimers: Map<string, ReturnType<typeof setTimeout>> = new Map();
  private hostMigrationGraceTimer: ReturnType<typeof setTimeout> | null = null;
  private disconnectedAt: Map<string, number> = new Map();
  private explicitlyLeftUsers: Set<string> = new Set();
  private actedInCurrentLot: Set<string> = new Set();
  private lotStartedAt: number = Date.now();
  private pausedRevealRemainingMs: number | null = null;
  private unsoldInsertIndex: number | null = null;
  private auctionLots: Player[] = [];
  private options: Required<RoomLifecycleOptions>;
  private isDisposed = false;
  private persistence: RoomPersistenceQueue | null = null;
  private eventSeq = 0;
  private tournamentRunner: TournamentMatchRunner;

  constructor(
    roomId: string,
    roomCode: string,
    hostId: string,
    config?: Partial<AuctionConfig>,
    options?: RoomLifecycleOptions,
    persistence: RoomPersistenceQueue | null = null
  ) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
    this.persistence = persistence;
    this.createdAt = new Date();
    const validatedCfg = config ? validatePartialConfig(config) : null;
    const safeConfig = validatedCfg && validatedCfg.ok ? validatedCfg.data : {};

    const minSquadSize = safeConfig.minSquadSize ?? 18;
    const maxSquadSize = Math.max(minSquadSize, safeConfig.maxSquadSize ?? Math.max(minSquadSize, 18));
    const maxOverseas = Math.min(maxSquadSize, safeConfig.maxOverseas ?? 8);
    const startingPurseCr = safeConfig.startingPurseCr ?? 100;

    this.state = {
      roomId,
      roomCode,
      phase: 'LOBBY',
      hostId,
      config: {
        startingPurseCr,
        bidTimerSeconds: safeConfig.bidTimerSeconds ?? 15,
        minSquadSize,
        maxSquadSize,
        maxOverseas,
        bidIncrementLakhs: safeConfig.bidIncrementLakhs ?? 20,
      },
      participants: {},
      teamAssignments: {},
      teamRosters: createInitialRosters(startingPurseCr),
      currentLotIndex: 0,
      isPaused: false,
      restoredPauseNotice: false,
      pausedRemainingMs: null,
      lastTimerConfigUpdatedAt: null,
      soldLog: [],
    };

    this.tournamentRunner = new TournamentMatchRunner(
      {
        getState: () => this.state,
        isDisposed: () => this.isDisposed,
        isUserConnected: (uid) => this.connections.has(uid) && Boolean(this.state.participants[uid]?.connected),
        broadcast: (msg) => this.broadcast(msg),
        sendToUser: (uid, msg) => this.sendToUser(uid, msg),
        persistImmediate: (reason) => this.persistImmediate(reason),
        scheduleDebouncedPersist: (reason) => this.scheduleDebouncedPersist(reason),
        onTournamentCompleted: () => {
          this.finishedAt = new Date();
          this.persistImmediate('room_finished');
        },
      },
      {
        xiPrepSeconds: this.options.xiPrepSeconds,
        matchTurnSeconds: this.options.matchTurnSeconds,
        nextBatterSeconds: this.options.nextBatterSeconds,
        perBallRevealMs: this.options.perBallRevealMs,
      }
    );
  }

  public setPersistence(persistence: RoomPersistenceQueue | null) {
    this.persistence = persistence;
  }

  public toPersistenceDocument(bumpVersion = false): RoomDocument {
    if (bumpVersion) {
      this.version += 1;
    }
    const remainingLotIds =
      this.state.phase === 'AUCTION' && this.auctionLots.length > 0
        ? this.auctionLots.slice(this.state.currentLotIndex).map((p) => p.id)
        : null;
    const activeMatchSims =
      this.state.phase === 'TOURNAMENT' ? this.tournamentRunner.toPersistenceMap() : null;

    return serializeRoomStateToDocument({
      state: this.state,
      version: this.version,
      instanceId: this.persistence?.instanceId || 'local',
      createdAt: this.createdAt,
      finishedAt: this.finishedAt,
      remainingLotIds,
      activeMatchSims,
    });
  }

  private persistImmediate(reason: string) {
    this.version += 1;
    if (!this.persistence) return;
    this.persistence.enqueueImmediate(this.toPersistenceDocument(false), reason);
  }

  private scheduleDebouncedPersist(reason = 'live_snapshot') {
    this.version += 1;
    if (!this.persistence) return;
    this.persistence.scheduleDebounced(
      this.state.roomCode,
      () => (this.isDisposed ? null : this.toPersistenceDocument(false)),
      reason
    );
  }

  private scheduleActivityPersist(reason = 'room_activity') {
    if (this.isDisposed || this.state.phase === 'COMPLETED' || !this.persistence) {
      return;
    }
    this.version += 1;
    this.persistence.scheduleActivity(
      this.state.roomCode,
      () => (this.isDisposed || this.state.phase === 'COMPLETED' ? null : this.toPersistenceDocument(false)),
      reason
    );
  }

  public static hydrateFromDocument(
    doc: RoomDocument,
    persistence: RoomPersistenceQueue | null,
    options?: RoomLifecycleOptions
  ): MemoryRoom {
    const room = new MemoryRoom(doc._id, doc.code, doc.hostId, doc.config, options, persistence);
    (room as { createdAt: Date }).createdAt = doc.createdAt instanceof Date ? doc.createdAt : new Date(doc.createdAt);
    room.finishedAt = doc.finishedAt ? (doc.finishedAt instanceof Date ? doc.finishedAt : new Date(doc.finishedAt)) : null;
    room.version = (doc.version || 1) + 1;
    room.lastActivityAt = Date.now();
    room.state = deserializeDocumentToRoomState(doc);

    if (room.state.phase === 'TOURNAMENT') {
      const updatedMs = doc.updatedAt instanceof Date ? doc.updatedAt.getTime() : new Date(doc.updatedAt).getTime();
      room.tournamentRunner.restoreFromPersistence(doc.snapshot.activeMatchSims, updatedMs);
    } else if (room.state.phase === 'AUCTION') {
      const isFastMode = (room.state.config.maxSquadSize || 18) <= 5 || (room.state.config.startingPurseCr || 100) <= 60;
      const baseSeq = buildAuctionLotSequence(CANONICAL_PLAYERS, {
        seed: room.state.roomCode,
        isFastMode,
      });

      const remainingIds = doc.snapshot.remainingLotIds;
      if (remainingIds && remainingIds.length > 0) {
        const canonicalById = new Map(CANONICAL_PLAYERS.map((p) => [p.id, p]));
        const rawPrefix = baseSeq.slice(0, room.state.currentLotIndex);
        const padCount = Math.max(0, room.state.currentLotIndex - rawPrefix.length);
        const tail = remainingIds
          .map((id) => canonicalById.get(id))
          .filter((p): p is Player => Boolean(p));
        const paddedPrefix =
          padCount > 0
            ? [...rawPrefix, ...new Array(padCount).fill(tail[0] || baseSeq[0])]
            : rawPrefix;
        room.auctionLots = tail.length > 0 ? [...paddedPrefix, ...tail] : baseSeq;
      } else {
        room.auctionLots = baseSeq;
      }
      room.lotStartedAt = Date.now();
    }

    return room;
  }

  public getConnectionCount(): number {
    return this.connections.size;
  }

  public addConnection(userId: string, conn: RoomConnection): boolean {
    if (this.isDisposed) return false;
    this.lastActivityAt = Date.now();

    const isKnownConnection = this.connections.has(userId);
    if (!isKnownConnection && this.connections.size >= ROOM_CONFIG_LIMITS.MAX_ROOM_CONNECTIONS) {
      try {
        conn.send({
          type: 'ERROR',
          code: 'ROOM_FULL',
          message: `Room is full (maximum ${ROOM_CONFIG_LIMITS.MAX_ROOM_CONNECTIONS} connections).`,
        });
      } catch {
        // ignore send errors on rejected socket
      }
      conn.close?.(4003, 'Room is full');
      return false;
    }

    const previous = this.connections.get(userId);
    if (previous && previous !== conn) {
      try {
        previous.send({
          type: 'ERROR',
          code: 'SESSION_REPLACED',
          message: 'Connected from another tab or window.',
        });
      } catch {
        // ignore
      }
      previous.close?.(4001, 'Replaced by new connection');
    }

    const pendingLobbyGrace = this.lobbyGraceTimers.get(userId);
    if (pendingLobbyGrace) {
      clearTimeout(pendingLobbyGrace);
      this.lobbyGraceTimers.delete(userId);
    }

    if (userId === this.state.hostId && this.hostMigrationGraceTimer) {
      clearTimeout(this.hostMigrationGraceTimer);
      this.hostMigrationGraceTimer = null;
    }

    this.disconnectedAt.delete(userId);
    this.explicitlyLeftUsers.delete(userId);
    this.connections.set(userId, conn);

    if (this.state.participants[userId]) {
      this.state.participants[userId].connected = true;
      this.broadcastParticipantUpdate();
    }

    return true;
  }

  public handleSocketDisconnect(userId: string, conn?: RoomConnection) {
    if (this.isDisposed) return;

    // Ignore stale close events from superseded sockets (duplicate tab close race)
    const activeConn = this.connections.get(userId);
    if (conn && activeConn && activeConn !== conn) {
      return;
    }
    if (conn && !activeConn) {
      return;
    }

    this.connections.delete(userId);

    if (this.explicitlyLeftUsers.has(userId)) {
      return;
    }

    const participant = this.state.participants[userId];
    if (!participant) return;

    participant.connected = false;
    this.disconnectedAt.set(userId, Date.now());
    this.broadcastParticipantUpdate();

    if (this.state.phase === 'LOBBY') {
      const existingGrace = this.lobbyGraceTimers.get(userId);
      if (existingGrace) clearTimeout(existingGrace);

      if (this.options.lobbyDisconnectGraceMs <= 0) {
        this.finalizeLobbyDeparture(userId);
        return;
      }

      const timer = setTimeout(() => {
        this.lobbyGraceTimers.delete(userId);
        if (!this.connections.has(userId) && this.state.phase === 'LOBBY') {
          this.finalizeLobbyDeparture(userId);
        }
      }, this.options.lobbyDisconnectGraceMs);
      this.lobbyGraceTimers.set(userId, timer);
      return;
    }

    if (this.state.phase === 'AUCTION' && userId === this.state.hostId && participant.role !== 'SPECTATOR') {
      if (this.hostMigrationGraceTimer) clearTimeout(this.hostMigrationGraceTimer);
      if (this.options.hostDisconnectGraceMs <= 0) {
        this.migrateHost();
      } else {
        this.hostMigrationGraceTimer = setTimeout(() => {
          this.hostMigrationGraceTimer = null;
          if (!this.connections.has(userId) && this.state.hostId === userId) {
            this.migrateHost();
          }
        }, this.options.hostDisconnectGraceMs);
      }
    }
  }

  public handleExplicitLeave(userId: string, conn?: RoomConnection) {
    if (this.isDisposed) return;
    const activeConn = this.connections.get(userId);
    if (conn && activeConn && activeConn !== conn) return;

    const lobbyGrace = this.lobbyGraceTimers.get(userId);
    if (lobbyGrace) {
      clearTimeout(lobbyGrace);
      this.lobbyGraceTimers.delete(userId);
    }

    this.explicitlyLeftUsers.add(userId);
    this.connections.delete(userId);

    if (this.state.phase === 'LOBBY') {
      this.finalizeLobbyDeparture(userId);
      return;
    }

    const participant = this.state.participants[userId];
    if (!participant) return;

    participant.connected = false;
    this.disconnectedAt.set(userId, Date.now());

    if (participant.role === 'SPECTATOR') {
      delete this.state.participants[userId];
      this.broadcastParticipantUpdate();
      return;
    }

    if (userId === this.state.hostId) {
      if (this.hostMigrationGraceTimer) {
        clearTimeout(this.hostMigrationGraceTimer);
        this.hostMigrationGraceTimer = null;
      }
      this.migrateHost();
    } else {
      this.broadcastParticipantUpdate();
    }
  }

  private finalizeLobbyDeparture(userId: string) {
    if (this.isDisposed || this.state.phase !== 'LOBBY') return;

    if (this.state.hostId === userId) {
      console.log(`[ROOM] Host ${userId} left lobby. Discarding room ${this.state.roomCode}`);
      this.discardRoom('Host left the lobby before auction started');
      return;
    }

    const participant = this.state.participants[userId];
    if (participant) {
      if (participant.teamCode) {
        delete this.state.teamAssignments[participant.teamCode];
      }
      delete this.state.participants[userId];
      this.scheduleActivityPersist('lobby_leave');
      this.broadcastParticipantUpdate();
    }
  }

  private migrateHost() {
    if (this.isDisposed) return;
    const previousHost = this.state.participants[this.state.hostId];
    if (previousHost) {
      previousHost.isHost = false;
      syncParticipantRole(previousHost);
    }

    // Prefer longest-present connected team owner; fall back to longest-present connected participant
    const candidates = Object.values(this.state.participants)
      .filter((p) => p.connected && p.role !== 'SPECTATOR' && p.userId !== this.state.hostId)
      .sort((a, b) => {
        const aOwner = a.teamCode ? 0 : 1;
        const bOwner = b.teamCode ? 0 : 1;
        if (aOwner !== bOwner) return aOwner - bOwner;
        return a.joinedAt - b.joinedAt;
      });

    if (candidates.length === 0) {
      // No connected participants left — leave host unset temporarily or keep current owner? Keep existing if reconnecting
      this.broadcastParticipantUpdate();
      return;
    }

    const nextHost = candidates[0];
    this.state.hostId = nextHost.userId;
    nextHost.isHost = true;
    nextHost.isReady = true;
    syncParticipantRole(nextHost);

    console.log(`[ROOM ${this.state.roomCode}] Host migrated to ${nextHost.username} (${nextHost.userId})`);
    this.persistImmediate('host_changed');
    this.broadcast({
      type: 'HOST_CHANGED',
      newHostId: nextHost.userId,
      newHostUsername: nextHost.username,
    });
  }

  private clearLotExpiryTimer() {
    if (this.lotExpiryTimeout) {
      clearTimeout(this.lotExpiryTimeout);
      this.lotExpiryTimeout = null;
    }
  }

  private clearSetVotingTimer() {
    if (this.setVotingExpiryTimeout) {
      clearTimeout(this.setVotingExpiryTimeout);
      this.setVotingExpiryTimeout = null;
    }
  }

  private clearUnsoldVotingTimer() {
    if (this.unsoldVotingExpiryTimeout) {
      clearTimeout(this.unsoldVotingExpiryTimeout);
      this.unsoldVotingExpiryTimeout = null;
    }
  }

  private clearAllTimers() {
    this.clearLotExpiryTimer();
    if (this.lotTransitionTimeout) {
      clearTimeout(this.lotTransitionTimeout);
      this.lotTransitionTimeout = null;
    }
    this.clearSetVotingTimer();
    if (this.setVotingResolveTimeout) {
      clearTimeout(this.setVotingResolveTimeout);
      this.setVotingResolveTimeout = null;
    }
    this.clearUnsoldVotingTimer();
    if (this.unsoldVotingResolveTimeout) {
      clearTimeout(this.unsoldVotingResolveTimeout);
      this.unsoldVotingResolveTimeout = null;
    }
    if (this.hostMigrationGraceTimer) {
      clearTimeout(this.hostMigrationGraceTimer);
      this.hostMigrationGraceTimer = null;
    }
    for (const t of this.lobbyGraceTimers.values()) {
      clearTimeout(t);
    }
    this.lobbyGraceTimers.clear();
    this.tournamentRunner?.disposeTimers();
  }

  public discardRoom(reason: string, purgeFromDb = true) {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.broadcast({
      type: 'ROOM_DISCARDED',
      reason,
    });
    this.clearAllTimers();
    for (const conn of this.connections.values()) {
      conn.close?.(4000, reason);
    }
    this.connections.clear();
    if (purgeFromDb && this.persistence) {
      this.persistence.enqueueDelete(this.state.roomCode, 'room_discarded');
    }
    RoomManager.getInstance().deleteRoom(this.state.roomCode);
  }

  private requireHost(userId: string, actionLabel: string): boolean {
    const participant = this.state.participants[userId];
    if (!participant || participant.role === 'SPECTATOR' || this.state.hostId !== userId) {
      this.sendToUser(userId, {
        type: 'ERROR',
        code: 'HOST_ONLY',
        message: `Only the room host can ${actionLabel}.`,
      });
      return false;
    }
    return true;
  }

  public handleMessage(sender: VerifiedSender, msg: ClientMessage) {
    if (this.isDisposed) return;
    this.lastActivityAt = Date.now();
    const userId = sender.userId;

    switch (msg.type) {
      case 'AUTH': {
        // Already verified at WebSocket handshake stage before room dispatch
        break;
      }

      case 'LEAVE_ROOM': {
        this.handleExplicitLeave(userId);
        break;
      }

      case 'JOIN_ROOM': {
        const displayName = sanitizeUsername(msg.user.username || sender.username, sender.username);
        const avatarUrl = sanitizeAvatarUrl(msg.user.avatarUrl) ?? sender.avatarUrl;
        const existing = this.state.participants[userId];

        if (this.state.phase === 'LOBBY') {
          if (!this.state.hostId) {
            this.state.hostId = userId;
          }
          const isHost = this.state.hostId === userId;

          if (isHost && msg.initialConfig && Object.keys(this.state.participants).length <= 1) {
            const cfgCheck = validatePartialConfig(msg.initialConfig);
            if (cfgCheck.ok) {
              this.applyValidatedConfig(cfgCheck.data, false);
            }
          }

          const nextParticipant: Participant = {
            userId,
            username: displayName,
            avatarUrl,
            role: 'PARTICIPANT',
            teamCode: existing ? existing.teamCode : null,
            teamName: existing ? existing.teamName : null,
            isHost,
            isReady: existing ? existing.isReady : isHost,
            connected: true,
            joinedAt: existing ? existing.joinedAt : Date.now(),
          };
          syncParticipantRole(nextParticipant);
          this.state.participants[userId] = nextParticipant;
        } else {
          // Auction already started (AUCTION or COMPLETED)
          if (existing && existing.role !== 'SPECTATOR') {
            existing.username = displayName;
            existing.avatarUrl = avatarUrl;
            existing.connected = true;
            this.explicitlyLeftUsers.delete(userId);
            this.disconnectedAt.delete(userId);
            syncParticipantRole(existing);
          } else {
            // Late joiner -> strictly read-only spectator
            this.state.participants[userId] = {
              userId,
              username: displayName,
              avatarUrl,
              role: 'SPECTATOR',
              teamCode: null,
              teamName: null,
              isHost: false,
              isReady: false,
              connected: true,
              joinedAt: existing?.joinedAt ?? Date.now(),
            };
          }
        }

        this.scheduleActivityPersist('join_or_reconnect');
        this.sendToUser(userId, {
          type: 'ROOM_STATE_SNAPSHOT',
          state: compactRoomStateForWire(this.state),
          seq: this.eventSeq,
        });
        this.broadcastParticipantUpdate();
        break;
      }

      case 'CLAIM_TEAM': {
        const participant = this.state.participants[userId];
        if (!participant) {
          this.sendToUser(userId, { type: 'ERROR', code: 'NOT_IN_ROOM', message: 'Join the room before claiming a team.' });
          return;
        }
        if (participant.role === 'SPECTATOR') {
          this.sendToUser(userId, { type: 'ERROR', code: 'SPECTATOR_READ_ONLY', message: 'Spectators cannot claim a team.' });
          return;
        }
        if (this.state.phase !== 'LOBBY') {
          this.sendToUser(userId, { type: 'ERROR', code: 'LOBBY_ONLY', message: 'Teams can only be claimed in the lobby before start.' });
          return;
        }
        if (!(IPL_TEAM_CODES as readonly string[]).includes(msg.teamCode)) {
          this.sendToUser(userId, { type: 'ERROR', code: 'INVALID_TEAM', message: 'Invalid team code.' });
          return;
        }

        const currentOwner = this.state.teamAssignments[msg.teamCode];
        if (currentOwner && currentOwner !== userId) {
          this.sendToUser(userId, {
            type: 'ERROR',
            code: 'TEAM_ALREADY_CLAIMED',
            message: `${msg.teamCode} is already claimed by another manager.`,
          });
          return;
        }

        if (participant.teamCode && participant.teamCode !== msg.teamCode) {
          delete this.state.teamAssignments[participant.teamCode];
        }

        participant.teamCode = msg.teamCode;
        participant.teamName = msg.teamCode;
        syncParticipantRole(participant);
        this.state.teamAssignments[msg.teamCode] = userId;
        this.persistImmediate('team_claimed');

        this.broadcast({
          type: 'TEAM_CLAIMED',
          teamCode: msg.teamCode,
          userId,
        });
        this.broadcastParticipantUpdate();
        break;
      }

      case 'UNCLAIM_TEAM': {
        const participant = this.state.participants[userId];
        if (!participant) {
          this.sendToUser(userId, { type: 'ERROR', code: 'NOT_IN_ROOM', message: 'Join the room before releasing a team.' });
          return;
        }
        if (participant.role === 'SPECTATOR') {
          this.sendToUser(userId, { type: 'ERROR', code: 'SPECTATOR_READ_ONLY', message: 'Spectators cannot release teams.' });
          return;
        }
        if (this.state.phase !== 'LOBBY') {
          this.sendToUser(userId, { type: 'ERROR', code: 'LOBBY_ONLY', message: 'Cannot unclaim team once auction has started.' });
          return;
        }
        if (!participant.teamCode) return;

        const oldTeam = participant.teamCode;
        delete this.state.teamAssignments[oldTeam];
        participant.teamCode = null;
        participant.teamName = null;
        syncParticipantRole(participant);
        this.persistImmediate('team_unclaimed');

        this.broadcast({
          type: 'TEAM_UNCLAIMED',
          teamCode: oldTeam,
        });
        this.broadcastParticipantUpdate();
        break;
      }

      case 'TOGGLE_READY': {
        const participant = this.state.participants[userId];
        if (!participant) {
          this.sendToUser(userId, { type: 'ERROR', code: 'NOT_IN_ROOM', message: 'Join the room before toggling readiness.' });
          return;
        }
        if (participant.role === 'SPECTATOR') {
          this.sendToUser(userId, { type: 'ERROR', code: 'SPECTATOR_READ_ONLY', message: 'Spectators cannot toggle ready state.' });
          return;
        }
        if (this.state.phase !== 'LOBBY') {
          this.sendToUser(userId, { type: 'ERROR', code: 'LOBBY_ONLY', message: 'Ready status applies only in the lobby.' });
          return;
        }
        participant.isReady = !participant.isReady;
        this.scheduleActivityPersist('toggle_ready');
        this.broadcastParticipantUpdate();
        break;
      }

      case 'START_AUCTION': {
        if (!this.requireHost(userId, 'start the auction')) return;
        if (this.state.phase !== 'LOBBY') {
          this.sendToUser(userId, {
            type: 'ERROR',
            code: 'INVALID_PHASE',
            message: 'Auction can only be started from the lobby.',
          });
          return;
        }
        if (Object.keys(this.state.teamAssignments).length < 1) {
          this.sendToUser(userId, {
            type: 'ERROR',
            code: 'NEED_CLAIMED_TEAM',
            message: 'At least one participant must claim a team before starting.',
          });
          return;
        }

        this.startAuction();
        break;
      }

      case 'PLACE_BID': {
        this.handlePlaceBid(userId, msg.amountLakhs, msg.lotNumber);
        break;
      }

      case 'VOTE_SKIP': {
        this.handleVoteSkip(userId);
        break;
      }

      case 'FORCE_SKIP_LOT': {
        if (!this.requireHost(userId, 'force skip or hammer the lot')) return;
        if (this.state.phase !== 'AUCTION' || this.state.isPaused) {
          this.sendToUser(userId, { type: 'ERROR', code: 'INVALID_PHASE', message: 'Lot cannot be advanced right now.' });
          return;
        }
        const lot = this.state.currentLot;
        if (!lot || lot.status !== 'BIDDING') {
          return;
        }
        const now = Date.now();
        const pool = this.getActiveSkipVoterPool();
        const skipSet = new Set(lot.skipVotes || []);
        const lotElapsedMs = now - this.lotStartedAt;
        const pendingOthers = pool.filter((p) => {
          if (p.userId === userId || p.userId === lot.highestBidderId || skipSet.has(p.userId)) {
            return false;
          }
          // Protect opponents who acted in this lot OR while lot is still inside initial AFK grace window
          return this.actedInCurrentLot.has(p.userId) || lotElapsedMs < this.options.lotAfkGraceMs;
        });
        if (pendingOthers.length > 0) {
          this.sendToUser(userId, {
            type: 'ERROR',
            code: 'OTHERS_STILL_ACTIVE',
            message: 'Other active team owners have not passed yet.',
          });
          return;
        }
        this.clearLotExpiryTimer();
        this.finalizeLot(true);
        break;
      }

      case 'PAUSE_AUCTION': {
        if (!this.requireHost(userId, 'pause the auction')) return;
        if (this.state.phase !== 'AUCTION' || !this.state.currentLot || this.state.currentLot.status !== 'BIDDING') {
          this.sendToUser(userId, { type: 'ERROR', code: 'INVALID_PHASE', message: 'Nothing active to pause.' });
          return;
        }
        if (this.state.isPaused) return;

        this.clearLotExpiryTimer();
        const now = Date.now();
        const unrevealedMs =
          this.state.currentLot.revealAt && this.state.currentLot.revealAt > now
            ? this.state.currentLot.revealAt - now
            : 0;
        this.pausedRevealRemainingMs = unrevealedMs > 0 ? unrevealedMs : null;
        const remainingMs =
          unrevealedMs > 0
            ? this.state.config.bidTimerSeconds * 1000
            : this.state.currentLot.lotEndsAt
            ? Math.max(0, this.state.currentLot.lotEndsAt - now)
            : this.state.currentLot.timerRemaining * 1000;

        this.state.isPaused = true;
        this.state.restoredPauseNotice = false;
        this.state.pausedRemainingMs = remainingMs;
        this.state.currentLot.lotEndsAt = null;
        this.state.currentLot.revealAt = null;
        this.state.currentLot.timerRemaining = Math.max(0, Math.ceil(remainingMs / 1000));
        this.persistImmediate('pause_resume');
        this.broadcastStateSnapshot();
        break;
      }

      case 'RESUME_AUCTION': {
        if (!this.requireHost(userId, 'resume the auction')) return;
        if (this.state.phase !== 'AUCTION' || !this.state.isPaused || !this.state.currentLot || this.state.currentLot.status !== 'BIDDING') {
          this.sendToUser(userId, { type: 'ERROR', code: 'INVALID_PHASE', message: 'Auction is not paused.' });
          return;
        }

        const now = Date.now();
        const revealRem = this.pausedRevealRemainingMs ?? 0;
        this.pausedRevealRemainingMs = null;
        const revealAt = revealRem > 0 ? now + revealRem : null;
        const remainingMs = Math.max(1000, this.state.pausedRemainingMs ?? this.state.config.bidTimerSeconds * 1000);
        this.state.isPaused = false;
        this.state.restoredPauseNotice = false;
        this.state.pausedRemainingMs = null;
        this.state.currentLot.revealAt = revealAt;
        this.state.currentLot.lotEndsAt = (revealAt ?? now) + remainingMs;
        this.state.currentLot.timerRemaining = Math.max(1, Math.ceil(remainingMs / 1000));
        this.lotStartedAt = revealAt ?? now;
        this.persistImmediate('pause_resume');
        this.broadcastStateSnapshot();
        this.scheduleLotExpiry();
        break;
      }

      case 'ADVANCE_LOT': {
        if (!this.requireHost(userId, 'advance to the next lot')) return;
        if (this.state.phase !== 'AUCTION' || this.state.isPaused || !this.state.currentLot) {
          this.sendToUser(userId, { type: 'ERROR', code: 'INVALID_PHASE', message: 'Cannot advance lot right now.' });
          return;
        }
        if (this.state.currentLot.status === 'BIDDING') {
          this.clearLotExpiryTimer();
          this.finalizeLot(true);
        } else if (this.lotTransitionTimeout) {
          clearTimeout(this.lotTransitionTimeout);
          this.lotTransitionTimeout = null;
          const nextIdx = this.state.currentLotIndex + 1;
          if (nextIdx >= this.auctionLots.length) {
            this.proceedToEndOrUnsoldVoting(nextIdx);
          } else {
            this.startLot(nextIdx);
          }
        }
        break;
      }

      case 'RESET_AUCTION': {
        if (!this.requireHost(userId, 'reset the auction')) return;
        if (this.state.phase !== 'AUCTION' && this.state.phase !== 'COMPLETED') {
          this.sendToUser(userId, { type: 'ERROR', code: 'INVALID_PHASE', message: 'Auction is already in the lobby.' });
          return;
        }
        this.resetAuction();
        break;
      }

      case 'VOTE_NEXT_SET': {
        this.handleVoteNextSet(userId, msg.setCode);
        break;
      }

      case 'VOTE_UNSOLD_REDO': {
        this.handleVoteUnsoldRedo(userId, msg.choice);
        break;
      }

      case 'TRIGGER_UNSOLD_VOTING': {
        this.handleTriggerUnsoldVoting(userId);
        break;
      }

      case 'SELECT_NEXT_SET': {
        if (!this.requireHost(userId, 'queue the next set')) return;
        if (this.state.phase !== 'AUCTION') {
          this.sendToUser(userId, { type: 'ERROR', code: 'INVALID_PHASE', message: 'Next set can only be queued during live auction.' });
          return;
        }
        if (!this.state.upcomingSets?.includes(msg.setCode)) {
          this.sendToUser(userId, { type: 'ERROR', code: 'INVALID_SET_CODE', message: 'Selected set is not remaining in the pool.' });
          return;
        }

        this.state.queuedNextSet = msg.setCode;
        this.scheduleActivityPersist('select_next_set');
        this.broadcast({
          type: 'NEXT_SET_QUEUED',
          setCode: msg.setCode,
        });
        break;
      }

      case 'UPDATE_CONFIG': {
        if (!this.requireHost(userId, 'update room settings')) return;
        if (this.state.phase === 'COMPLETED') {
          this.sendToUser(userId, { type: 'ERROR', code: 'INVALID_PHASE', message: 'Cannot change config on completed auction.' });
          return;
        }
        this.applyValidatedConfig(msg.config, true);
        this.scheduleActivityPersist('update_config');
        this.broadcastStateSnapshot();
        break;
      }

      case 'END_AUCTION': {
        if (!this.requireHost(userId, 'end the auction')) return;
        if (this.state.phase !== 'AUCTION') {
          this.sendToUser(userId, { type: 'ERROR', code: 'INVALID_PHASE', message: 'Only a live auction can be ended.' });
          return;
        }
        console.log(`[ROOM] Host ${userId} ended the auction for room ${this.state.roomCode}`);
        this.endAuction();
        break;
      }

      case 'START_TOURNAMENT': {
        if (!this.requireHost(userId, 'start the tournament')) return;
        if (this.state.tournament || this.state.phase === 'TOURNAMENT') {
          this.sendToUser(userId, {
            type: 'ERROR',
            code: 'TOURNAMENT_ALREADY_EXISTS',
            message: 'A tournament has already been created for this room.',
          });
          return;
        }
        if (this.state.phase !== 'COMPLETED') {
          this.sendToUser(userId, {
            type: 'ERROR',
            code: 'INVALID_PHASE',
            message: 'Complete the auction before starting a tournament.',
          });
          return;
        }
        const cfgCheck = isTournamentEligibleConfig(this.state.config);
        if (!cfgCheck.eligible) {
          this.sendToUser(userId, {
            type: 'ERROR',
            code: 'TOURNAMENT_REQUIRES_MIN_11',
            message: cfgCheck.reason || 'Tournament mode requires min squad size >= 11.',
          });
          return;
        }
        const elig = evaluateTournamentRoomEligibility(this.state);
        this.state.tournamentEligibility = elig;
        if (!elig.eligible) {
          this.sendToUser(userId, {
            type: 'ERROR',
            code: 'TOURNAMENT_NOT_ELIGIBLE',
            message: elig.reasons[0] || 'Teams do not meet tournament eligibility.',
          });
          return;
        }

        this.finishedAt = null;
        const tournament = createTournamentState({
          tournamentId: `trn_${this.state.roomCode}_${Date.now().toString(36)}`,
          teamCodes: elig.eligibleTeams,
        });
        this.tournamentRunner.startTournament(tournament);
        break;
      }

      case 'SUBMIT_MATCH_XI': {
        const participant = this.state.participants[userId];
        if (!participant) {
          this.sendToUser(userId, { type: 'ERROR', code: 'NOT_IN_ROOM', message: 'Join the room first.' });
          return;
        }
        if (participant.role === 'SPECTATOR') {
          this.sendToUser(userId, { type: 'ERROR', code: 'SPECTATOR_READ_ONLY', message: 'Spectators cannot submit Playing XI.' });
          return;
        }
        if (this.state.phase !== 'TOURNAMENT') {
          this.sendToUser(userId, { type: 'ERROR', code: 'INVALID_PHASE', message: 'Matches are not active.' });
          return;
        }
        this.tournamentRunner.handleSubmitMatchXI(userId, msg.matchId, msg.turnId, msg.playerIds);
        break;
      }

      case 'SUBMIT_TOSS_DECISION': {
        const participant = this.state.participants[userId];
        if (!participant) {
          this.sendToUser(userId, { type: 'ERROR', code: 'NOT_IN_ROOM', message: 'Join the room first.' });
          return;
        }
        if (participant.role === 'SPECTATOR') {
          this.sendToUser(userId, { type: 'ERROR', code: 'SPECTATOR_READ_ONLY', message: 'Spectators cannot submit toss decisions.' });
          return;
        }
        if (this.state.phase !== 'TOURNAMENT') {
          this.sendToUser(userId, { type: 'ERROR', code: 'INVALID_PHASE', message: 'Matches are not active.' });
          return;
        }
        this.tournamentRunner.handleSubmitTossDecision(userId, msg.matchId, msg.turnId, msg.decision);
        break;
      }

      case 'SUBMIT_BATTING_TACTIC': {
        const participant = this.state.participants[userId];
        if (!participant) {
          this.sendToUser(userId, { type: 'ERROR', code: 'NOT_IN_ROOM', message: 'Join the room first.' });
          return;
        }
        if (participant.role === 'SPECTATOR') {
          this.sendToUser(userId, { type: 'ERROR', code: 'SPECTATOR_READ_ONLY', message: 'Spectators cannot submit match tactics.' });
          return;
        }
        if (this.state.phase !== 'TOURNAMENT') {
          this.sendToUser(userId, { type: 'ERROR', code: 'INVALID_PHASE', message: 'Matches are not active.' });
          return;
        }
        this.tournamentRunner.handleSubmitBattingTactic(userId, msg.matchId, msg.turnId, msg.tactic, msg.nextBatterId);
        break;
      }

      case 'SUBMIT_BOWLING_PLAN': {
        const participant = this.state.participants[userId];
        if (!participant) {
          this.sendToUser(userId, { type: 'ERROR', code: 'NOT_IN_ROOM', message: 'Join the room first.' });
          return;
        }
        if (participant.role === 'SPECTATOR') {
          this.sendToUser(userId, { type: 'ERROR', code: 'SPECTATOR_READ_ONLY', message: 'Spectators cannot submit bowling plans.' });
          return;
        }
        if (this.state.phase !== 'TOURNAMENT') {
          this.sendToUser(userId, { type: 'ERROR', code: 'INVALID_PHASE', message: 'Matches are not active.' });
          return;
        }
        this.tournamentRunner.handleSubmitBowlingPlan(userId, msg.matchId, msg.turnId, msg.bowlerId, msg.placement);
        break;
      }

      case 'SUBMIT_NEXT_BATTER': {
        const participant = this.state.participants[userId];
        if (!participant) {
          this.sendToUser(userId, { type: 'ERROR', code: 'NOT_IN_ROOM', message: 'Join the room first.' });
          return;
        }
        if (participant.role === 'SPECTATOR') {
          this.sendToUser(userId, { type: 'ERROR', code: 'SPECTATOR_READ_ONLY', message: 'Spectators cannot select next batter.' });
          return;
        }
        if (this.state.phase !== 'TOURNAMENT') {
          this.sendToUser(userId, { type: 'ERROR', code: 'INVALID_PHASE', message: 'Matches are not active.' });
          return;
        }
        this.tournamentRunner.handleSubmitNextBatter(userId, msg.matchId, msg.turnId, msg.playerId);
        break;
      }

      case 'AUTO_PLAY_MATCH': {
        const participant = this.state.participants[userId];
        if (!participant) {
          this.sendToUser(userId, { type: 'ERROR', code: 'NOT_IN_ROOM', message: 'Join the room first.' });
          return;
        }
        if (participant.role === 'SPECTATOR') {
          this.sendToUser(userId, { type: 'ERROR', code: 'SPECTATOR_READ_ONLY', message: 'Spectators cannot auto-play matches.' });
          return;
        }
        if (this.state.phase !== 'TOURNAMENT') {
          this.sendToUser(userId, { type: 'ERROR', code: 'INVALID_PHASE', message: 'Tournament is not active.' });
          return;
        }
        this.tournamentRunner.handleAutoPlayMatch(userId, msg.matchId, msg.decline);
        break;
      }

      case 'PAUSE_TOURNAMENT': {
        if (!this.requireHost(userId, 'pause the tournament')) return;
        if (this.state.phase !== 'TOURNAMENT') {
          this.sendToUser(userId, { type: 'ERROR', code: 'INVALID_PHASE', message: 'Tournament is not active.' });
          return;
        }
        if (this.state.isPaused) return;
        this.state.isPaused = true;
        this.state.restoredPauseNotice = false;
        const pausedRemainingByMatch = this.tournamentRunner.pause();
        this.persistImmediate('tournament_paused');
        this.broadcast({
          type: 'TOURNAMENT_PAUSED',
          pausedRemainingByMatch,
        });
        break;
      }

      case 'RESUME_TOURNAMENT': {
        if (!this.requireHost(userId, 'resume the tournament')) return;
        if (this.state.phase !== 'TOURNAMENT') {
          this.sendToUser(userId, { type: 'ERROR', code: 'INVALID_PHASE', message: 'Tournament is not active.' });
          return;
        }
        if (!this.state.isPaused) return;
        this.state.isPaused = false;
        this.state.restoredPauseNotice = false;
        const turnDeadlinesByMatch = this.tournamentRunner.resume();
        this.persistImmediate('tournament_resumed');
        this.broadcast({
          type: 'TOURNAMENT_RESUMED',
          turnDeadlinesByMatch,
        });
        break;
      }

      case 'HEARTBEAT': {
        this.sendToUser(userId, {
          type: 'HEARTBEAT_ACK',
          clientSentAt: msg.clientSentAt,
          serverTime: Date.now(),
        });
        break;
      }

      case 'REQUEST_RESYNC': {
        if (!this.state.participants[userId]) {
          this.sendToUser(userId, { type: 'ERROR', code: 'NOT_IN_ROOM', message: 'Join the room before requesting resync.' });
          return;
        }
        this.sendToUser(userId, {
          type: 'ROOM_STATE_SNAPSHOT',
          state: compactRoomStateForWire(this.state),
          seq: this.eventSeq,
        });
        break;
      }
    }
  }

  private applyValidatedConfig(patch: Partial<AuctionConfig>, recordTimerNotice: boolean) {
    if (this.state.phase === 'LOBBY') {
      const nextMin = patch.minSquadSize ?? this.state.config.minSquadSize;
      const nextMax = Math.max(nextMin, patch.maxSquadSize ?? this.state.config.maxSquadSize);
      const nextOverseas = Math.min(nextMax, patch.maxOverseas ?? this.state.config.maxOverseas);

      this.state.config = {
        ...this.state.config,
        ...patch,
        minSquadSize: nextMin,
        maxSquadSize: nextMax,
        maxOverseas: nextOverseas,
      };

      if (patch.startingPurseCr !== undefined) {
        const purseLakhs = patch.startingPurseCr * 100;
        for (const teamCode of Object.keys(this.state.teamRosters)) {
          this.state.teamRosters[teamCode].purseRemainingLakhs = purseLakhs;
        }
      }
    } else if (this.state.phase === 'AUCTION' && patch.bidTimerSeconds !== undefined) {
      // Mid-auction config lock: only timer duration can change safely
      this.state.config.bidTimerSeconds = patch.bidTimerSeconds;
      if (recordTimerNotice) {
        this.state.lastTimerConfigUpdatedAt = Date.now();
      }
    }
  }

  private resetAuction() {
    this.clearAllTimers();
    this.auctionLots = [];
    this.state.phase = 'LOBBY';
    this.state.isPaused = false;
    this.state.restoredPauseNotice = false;
    this.state.pausedRemainingMs = null;
    this.pausedRevealRemainingMs = null;
    this.finishedAt = null;
    this.unsoldInsertIndex = null;
    this.state.lastTimerConfigUpdatedAt = null;
    this.state.currentLotIndex = 0;
    this.state.currentLot = undefined;
    this.state.setVotingState = null;
    delete this.state.unsoldVotingState;
    this.state.queuedNextSet = null;
    this.state.upcomingSets = undefined;
    this.state.upcomingPlayerIds = undefined;
    this.state.remainingSetCounts = undefined;
    this.state.teamRatings = undefined;
    this.state.teamWarnings = undefined;
    this.state.tournamentEligibility = undefined;
    this.state.tournament = undefined;
    this.state.activeMatches = undefined;
    this.tournamentRunner.reset();
    this.state.soldLog = [];
    this.state.teamRosters = createInitialRosters(this.state.config.startingPurseCr);

    // Drop spectators on reset to lobby; keep participants & teams
    for (const [uid, p] of Object.entries(this.state.participants)) {
      if (p.role === 'SPECTATOR') {
        delete this.state.participants[uid];
      } else {
        p.isReady = p.isHost;
        syncParticipantRole(p);
      }
    }

    this.persistImmediate('auction_reset');
    this.broadcastStateSnapshot();
  }

  public endAuction() {
    this.clearAllTimers();
    this.state.phase = 'COMPLETED';
    this.state.isPaused = false;
    this.state.restoredPauseNotice = false;
    this.state.pausedRemainingMs = null;
    this.pausedRevealRemainingMs = null;
    if (this.state.setVotingState !== undefined) {
      this.state.setVotingState = null;
    }
    if (this.state.unsoldVotingState !== undefined) {
      this.state.unsoldVotingState = null;
    }
    this.state.upcomingPlayerIds = [];
    this.finishedAt = new Date();
    if (this.state.currentLot) {
      this.state.currentLot.lotEndsAt = null;
      this.state.currentLot.revealAt = null;
    }

    const teamRatings = evaluateRoomTeamRatings(this.state);
    this.state.teamRatings = teamRatings;
    const tournamentEligibility = evaluateTournamentRoomEligibility(this.state);
    this.state.tournamentEligibility = tournamentEligibility;

    const summary = {
      totalPlayersSold: this.state.soldLog.filter((s) => s.status === 'SOLD').length,
      teamRosters: compactTeamRostersForWire(this.state.teamRosters),
      participants: this.state.participants,
      teamRatings,
      tournamentEligibility,
    };

    this.persistImmediate('room_finished');
    this.broadcast({
      type: 'AUCTION_COMPLETED',
      summary,
    });

    sendAuctionSummaryDMs(this.state).catch((err) => {
      console.error('[ROOM] Error dispatching squad summary DMs:', err);
    });
  }

  private startAuction() {
    this.state.phase = 'AUCTION';
    this.state.isPaused = false;
    this.state.restoredPauseNotice = false;
    this.state.pausedRemainingMs = null;
    this.state.currentLotIndex = 0;

    const isFastMode = (this.state.config.maxSquadSize || 18) <= 5 || (this.state.config.startingPurseCr || 100) <= 60;
    this.auctionLots = buildAuctionLotSequence(CANONICAL_PLAYERS, {
      seed: this.state.roomCode,
      isFastMode,
    });
    console.log(`[ROOM ${this.state.roomCode}] Auction started in ${isFastMode ? 'FAST BLITZ' : 'STANDARD'} mode with ${this.auctionLots.length} player lots.`);

    this.broadcast({ type: 'AUCTION_STARTED' });
    this.startLot(0);
    this.persistImmediate('auction_started');
  }

  private startLot(index: number) {
    this.clearLotExpiryTimer();
    if (this.lotTransitionTimeout) {
      clearTimeout(this.lotTransitionTimeout);
      this.lotTransitionTimeout = null;
    }

    if (this.state.phase !== 'AUCTION') return;

    if (this.auctionLots.length === 0) {
      const isFastMode = (this.state.config.maxSquadSize || 18) <= 5 || (this.state.config.startingPurseCr || 100) <= 60;
      this.auctionLots = buildAuctionLotSequence(CANONICAL_PLAYERS, {
        seed: this.state.roomCode,
        isFastMode,
      });
    }

    if (index >= this.auctionLots.length) {
      this.proceedToEndOrUnsoldVoting(index);
      return;
    }

    const player = this.auctionLots[index];
    const currentSetCode = player.auctionSet || 'UBOWL';
    const setLots = this.auctionLots.filter((p) => (p.auctionSet || 'UBOWL') === currentSetCode);
    const setIndex = this.auctionLots.slice(0, index + 1).filter((p) => (p.auctionSet || 'UBOWL') === currentSetCode).length;

    const upcomingSets = Array.from(
      new Set(
        this.auctionLots
          .slice(index + 1)
          .map((p) => p.auctionSet || 'UBOWL')
          .filter((s) => s !== currentSetCode)
      )
    );
    const upcomingPlayerIds = this.auctionLots.slice(index + 1).map((p) => p.id);

    const now = Date.now();
    const revealDelayMs = Math.max(0, this.options.revealDelayMs);
    const revealAt = revealDelayMs > 0 ? now + revealDelayMs : null;
    const lotBaseTime = revealAt ?? now;
    const lotEndsAt = lotBaseTime + this.state.config.bidTimerSeconds * 1000;

    this.state.currentLotIndex = index;
    this.state.upcomingSets = upcomingSets;
    this.state.upcomingPlayerIds = upcomingPlayerIds;
    this.state.remainingSetCounts = computeRemainingSetCounts(this.auctionLots, index + 1);
    this.state.queuedNextSet = this.state.queuedNextSet ?? null;
    if (this.state.unsoldVotingState !== undefined) {
      this.state.unsoldVotingState = null;
    }
    this.state.isPaused = false;
    this.state.restoredPauseNotice = false;
    this.state.pausedRemainingMs = null;
    this.pausedRevealRemainingMs = null;
    this.actedInCurrentLot.clear();
    this.lotStartedAt = lotBaseTime;
    this.state.currentLot = {
      player,
      lotNumber: index + 1,
      totalLots: this.auctionLots.length,
      lotIndexInSet: Math.max(1, setIndex),
      totalLotsInSet: Math.max(1, setLots.length),
      highestBidLakhs: player.auction.basePriceLakhs,
      highestBidderId: null,
      highestBidderTeam: null,
      highestBidderName: null,
      timerRemaining: this.state.config.bidTimerSeconds,
      lotEndsAt,
      revealAt,
      status: 'BIDDING',
      skipVotes: [],
    };

    this.broadcast({
      type: 'LOT_STARTED',
      lotIndex: index,
      lotNumber: index + 1,
      totalLots: this.auctionLots.length,
      lotIndexInSet: Math.max(1, setIndex),
      totalLotsInSet: Math.max(1, setLots.length),
      ...toWirePlayerRef(player),
      basePriceLakhs: player.auction.basePriceLakhs,
      timerRemaining: this.state.config.bidTimerSeconds,
      lotEndsAt,
      revealAt,
      upcomingSets,
      upcomingPlayerIds,
      remainingSetCounts: this.state.remainingSetCounts,
      queuedNextSet: this.state.queuedNextSet ?? null,
      isPaused: false,
      restoredPauseNotice: false,
      pausedRemainingMs: null,
    });
    this.scheduleLotExpiry();
  }

  private scheduleLotExpiry() {
    this.clearLotExpiryTimer();
    if (
      this.isDisposed ||
      this.state.phase !== 'AUCTION' ||
      this.state.isPaused ||
      !this.state.currentLot ||
      this.state.currentLot.status !== 'BIDDING'
    ) {
      return;
    }

    const expectedLotNumber = this.state.currentLot.lotNumber;
    const lotEndsAt = this.state.currentLot.lotEndsAt ?? Date.now();
    const delayMs = Math.max(0, lotEndsAt - Date.now());

    this.lotExpiryTimeout = setTimeout(() => {
      this.lotExpiryTimeout = null;
      if (
        this.isDisposed ||
        this.state.phase !== 'AUCTION' ||
        this.state.isPaused ||
        !this.state.currentLot ||
        this.state.currentLot.status !== 'BIDDING' ||
        this.state.currentLot.lotNumber !== expectedLotNumber
      ) {
        return;
      }

      const activeEndsAt = this.state.currentLot.lotEndsAt ?? Date.now();
      const remainingMs = activeEndsAt - Date.now();
      if (remainingMs > 0) {
        this.scheduleLotExpiry();
        return;
      }

      this.state.currentLot.timerRemaining = 0;
      this.finalizeLot();
    }, delayMs);
  }

  private isTeamSquadFull(teamCode?: string | null): boolean {
    if (!teamCode) return false;
    const maxSquadSize = this.state.config.maxSquadSize || this.state.config.minSquadSize || 25;
    const roster = this.state.teamRosters[teamCode];
    return Boolean(roster && roster.players.length >= maxSquadSize);
  }

  private getActiveSkipVoterPool(): Participant[] {
    const now = Date.now();
    return Object.values(this.state.participants).filter((p) => {
      if (p.role === 'SPECTATOR' || !p.teamCode) return false;
      if (this.isTeamSquadFull(p.teamCode)) return false;
      if (this.explicitlyLeftUsers.has(p.userId)) return false;
      if (p.connected) return true;
      // Preserve seat protection during brief accidental disconnects
      const droppedAt = this.disconnectedAt.get(p.userId);
      return droppedAt !== undefined && now - droppedAt < this.options.uncontestedSkipGraceMs;
    });
  }

  private handleVoteSkip(userId: string) {
    if (this.state.phase !== 'AUCTION' || this.state.isPaused || this.state.setVotingState) {
      return;
    }
    if (!this.state.currentLot || this.state.currentLot.status !== 'BIDDING') {
      return;
    }

    const participant = this.state.participants[userId];
    if (!participant || participant.role === 'SPECTATOR') {
      this.sendToUser(userId, { type: 'ERROR', code: 'SPECTATOR_READ_ONLY', message: 'Spectators cannot vote to skip lots.' });
      return;
    }
    if (!participant.teamCode) {
      this.sendToUser(userId, { type: 'ERROR', code: 'NO_TEAM_CLAIMED', message: 'Only team owners can vote to skip or pass.' });
      return;
    }
    if (this.isTeamSquadFull(participant.teamCode)) {
      this.sendToUser(userId, {
        type: 'ERROR',
        code: 'SQUAD_FULL',
        message: 'Your squad has reached its maximum size and is automatically skipped on remaining lots.',
      });
      return;
    }

    this.actedInCurrentLot.add(userId);
    const pool = this.getActiveSkipVoterPool();

    if (this.state.currentLot.highestBidderId === userId) {
      const others = pool.filter((p) => p.userId !== userId);
      if (others.length === 0) {
        this.clearLotExpiryTimer();
        this.finalizeLot(true);
        return;
      }

      this.sendToUser(userId, {
        type: 'ERROR',
        code: 'HOLDING_HIGHEST_BID',
        message: 'You currently hold the highest bid. Waiting for other managers to pass or outbid.',
      });
      return;
    }

    this.state.currentLot.skipVotes = this.state.currentLot.skipVotes || [];
    if (!this.state.currentLot.skipVotes.includes(userId)) {
      this.state.currentLot.skipVotes.push(userId);
    }

    if (!this.state.currentLot.highestBidderId) {
      const allSkipped = pool.length > 0 && pool.every((p) => this.state.currentLot!.skipVotes!.includes(p.userId));
      if (allSkipped) {
        this.clearLotExpiryTimer();
        this.finalizeLot(true);
        return;
      }
    } else {
      const others = pool.filter((p) => p.userId !== this.state.currentLot!.highestBidderId);
      const allOthersSkipped = others.length === 0 || others.every((p) => this.state.currentLot!.skipVotes!.includes(p.userId));
      if (allOthersSkipped) {
        this.clearLotExpiryTimer();
        this.finalizeLot(true);
        return;
      }
    }

    this.broadcast({
      type: 'BID_UPDATE',
      lotNumber: this.state.currentLot.lotNumber,
      highestBidLakhs: this.state.currentLot.highestBidLakhs,
      highestBidderId: this.state.currentLot.highestBidderId || '',
      highestBidderTeam: this.state.currentLot.highestBidderTeam,
      highestBidderName: this.state.currentLot.highestBidderName,
      timerRemaining: this.state.currentLot.timerRemaining,
      lotEndsAt: this.state.currentLot.lotEndsAt,
      skipVotes: this.state.currentLot.skipVotes,
    });
  }

  /**
   * Authoritative, strictly synchronous bid validation & acceptance.
   * Zero awaits sit between validating and mutating state.
   */
  private handlePlaceBid(userId: string, bidAmountLakhs: number, lotNumber?: number) {
    if (this.state.phase !== 'AUCTION') {
      this.sendToUser(userId, { type: 'BID_REJECTED', code: 'AUCTION_NOT_ACTIVE', reason: 'Auction is not live.' });
      return;
    }
    if (this.state.isPaused) {
      this.sendToUser(userId, { type: 'BID_REJECTED', code: 'AUCTION_PAUSED', reason: 'Auction is paused by the host.' });
      return;
    }
    if (this.state.setVotingState) {
      this.sendToUser(userId, { type: 'BID_REJECTED', code: 'SET_VOTING_ACTIVE', reason: 'Wait for inter-set voting to conclude.' });
      return;
    }

    const lot = this.state.currentLot;
    if (!lot || lot.status !== 'BIDDING') {
      this.sendToUser(userId, { type: 'BID_REJECTED', code: 'LOT_NOT_BIDDING', reason: 'No active bidding lot.' });
      return;
    }
    if (lot.lotEndsAt && Date.now() > lot.lotEndsAt) {
      this.sendToUser(userId, { type: 'BID_REJECTED', code: 'LOT_EXPIRED', reason: 'Too late — lot timer already expired.' });
      return;
    }
    if (lotNumber !== undefined && lotNumber !== lot.lotNumber) {
      this.sendToUser(userId, { type: 'BID_REJECTED', code: 'STALE_LOT', reason: 'Too late — bidding moved to another lot.' });
      return;
    }

    const participant = this.state.participants[userId];
    if (!participant || participant.role === 'SPECTATOR') {
      this.sendToUser(userId, { type: 'BID_REJECTED', code: 'SPECTATOR_READ_ONLY', reason: 'Spectators cannot place bids.' });
      return;
    }
    if (!participant.teamCode) {
      this.sendToUser(userId, { type: 'BID_REJECTED', code: 'NO_TEAM_CLAIMED', reason: 'You must claim a team in the lobby to bid.' });
      return;
    }
    if (lot.revealAt && Date.now() < lot.revealAt) {
      this.sendToUser(userId, { type: 'BID_REJECTED', code: 'LOT_NOT_REVEALED', reason: 'Lot reveal countdown in progress.' });
      return;
    }

    const team = participant.teamCode;
    const roster = this.state.teamRosters[team];
    if (!roster) {
      this.sendToUser(userId, { type: 'BID_REJECTED', code: 'INVALID_TEAM', reason: 'Team roster not found.' });
      return;
    }

    if (lot.highestBidderId === userId) {
      this.sendToUser(userId, { type: 'BID_REJECTED', code: 'ALREADY_LEADING', reason: 'You already hold the highest bid.' });
      return;
    }

    const hasLeadingBid = lot.highestBidderId !== null;
    const bidCheck = validateBidAmount({
      amountLakhs: bidAmountLakhs,
      basePriceLakhs: lot.player.auction.basePriceLakhs,
      currentBidLakhs: lot.highestBidLakhs,
      hasLeadingBid,
    });

    if (!bidCheck.valid) {
      this.sendToUser(userId, { type: 'BID_REJECTED', code: bidCheck.code, reason: bidCheck.reason });
      return;
    }

    // Check max squad size
    const maxSquadSize = this.state.config.maxSquadSize || this.state.config.minSquadSize || 25;
    if (roster.players.length >= maxSquadSize) {
      this.sendToUser(userId, {
        type: 'BID_REJECTED',
        code: 'SQUAD_FULL',
        reason: `Squad limit reached (${maxSquadSize} players maximum).`,
      });
      return;
    }

    // Check overseas limit
    const isOverseas = lot.player.isOverseas || (lot.player.country !== 'India' && lot.player.country !== 'IND');
    const currentOverseasCount = roster.players.filter(
      (p) => p.player.isOverseas || (p.player.country !== 'India' && p.player.country !== 'IND')
    ).length;
    if (isOverseas && currentOverseasCount >= this.state.config.maxOverseas) {
      this.sendToUser(userId, {
        type: 'BID_REJECTED',
        code: 'OVERSEAS_LIMIT',
        reason: `Max overseas players reached (${this.state.config.maxOverseas}).`,
      });
      return;
    }

    // Check total purse + reserve minimum purse per remaining mandatory slot
    if (roster.purseRemainingLakhs < bidAmountLakhs) {
      this.sendToUser(userId, {
        type: 'BID_REJECTED',
        code: 'INSUFFICIENT_PURSE',
        reason: `Insufficient purse! Remaining: ₹${(roster.purseRemainingLakhs / 100).toFixed(2)} Cr`,
      });
      return;
    }

    const minSquadSize = Math.min(this.state.config.minSquadSize ?? 18, maxSquadSize);
    const { maxAllowedBidLakhs, reserveRequiredLakhs, vacantMandatorySlotsAfterThis } = calculateMaxAllowedBidLakhs({
      purseRemainingLakhs: roster.purseRemainingLakhs,
      currentSquadSize: roster.players.length,
      minSquadSize,
      minReservePerSlotLakhs: MIN_PLAYER_BASE_PRICE_LAKHS,
    });

    if (bidAmountLakhs > maxAllowedBidLakhs) {
      this.sendToUser(userId, {
        type: 'BID_REJECTED',
        code: 'RESERVE_PURSE_REQUIRED',
        reason: `Must reserve ₹${(reserveRequiredLakhs / 100).toFixed(2)} Cr for ${vacantMandatorySlotsAfterThis} remaining mandatory slot(s) (₹${MIN_PLAYER_BASE_PRICE_LAKHS}L min each). Max bid: ₹${(maxAllowedBidLakhs / 100).toFixed(2)} Cr.`,
      });
      return;
    }

    // Apply accepted bid atomically in memory
    this.actedInCurrentLot.add(userId);
    lot.highestBidLakhs = bidAmountLakhs;
    lot.highestBidderId = userId;
    lot.highestBidderTeam = team;
    lot.highestBidderName = participant.username;
    lot.skipVotes = [];

    const resetSeconds = this.state.config.bidTimerSeconds <= 6
      ? this.state.config.bidTimerSeconds
      : Math.max(12, this.state.config.bidTimerSeconds);
    lot.timerRemaining = resetSeconds;
    lot.lotEndsAt = Date.now() + resetSeconds * 1000;
    this.scheduleLotExpiry();

    // Schedule debounced snapshot (never blocks or awaits during bid handling)
    this.scheduleDebouncedPersist('live_snapshot');

    this.broadcast({
      type: 'BID_UPDATE',
      lotNumber: lot.lotNumber,
      highestBidLakhs: lot.highestBidLakhs,
      highestBidderId: userId,
      highestBidderTeam: team,
      highestBidderName: participant.username,
      timerRemaining: lot.timerRemaining,
      lotEndsAt: lot.lotEndsAt,
      skipVotes: [],
    });
  }

  private finalizeLot(fastTransition = false) {
    if (!this.state.currentLot || this.state.phase !== 'AUCTION') return;

    const lot = this.state.currentLot;
    if (lot.status !== 'BIDDING') return;
    this.clearLotExpiryTimer();
    lot.lotEndsAt = null;
    lot.revealAt = null;
    this.pausedRevealRemainingMs = null;
    const player = lot.player;

    if (lot.highestBidderId && lot.highestBidderTeam) {
      lot.status = 'SOLD';
      const roster = this.state.teamRosters[lot.highestBidderTeam];
      roster.purseRemainingLakhs -= lot.highestBidLakhs;
      roster.players.push({
        player,
        priceLakhs: lot.highestBidLakhs,
      });

      this.state.soldLog.push({
        player,
        teamCode: lot.highestBidderTeam,
        priceLakhs: lot.highestBidLakhs,
        status: 'SOLD',
      });

      this.broadcast({
        type: 'LOT_SOLD',
        lotNumber: lot.lotNumber,
        ...toWirePlayerRef(player),
        winnerId: lot.highestBidderId,
        winnerTeam: lot.highestBidderTeam,
        winnerName: lot.highestBidderName,
        priceLakhs: lot.highestBidLakhs,
        purseRemainingLakhs: roster.purseRemainingLakhs,
      });

      if (isTournamentEligibleConfig(this.state.config).eligible) {
        const teamCode = lot.highestBidderTeam;
        const warn = evaluateTeamAuctionEligibilityWarning(
          roster.players.map((entry) => entry.player),
          this.state.config
        );
        const prevWarn = this.state.teamWarnings?.[teamCode];
        const changed =
          (warn.messages.length > 0 &&
            (prevWarn?.blocked !== warn.blocked ||
              prevWarn?.messages.join('|') !== warn.messages.join('|'))) ||
          (warn.messages.length === 0 && Boolean(prevWarn && prevWarn.messages.length > 0));
        if (changed) {
          this.state.teamWarnings = {
            ...(this.state.teamWarnings || {}),
            [teamCode]: warn,
          };
          this.broadcast({
            type: 'TEAM_XI_WARNING',
            teamCode,
            blocked: warn.blocked,
            messages: warn.messages,
          });
        }
      }
    } else {
      lot.status = 'UNSOLD';
      this.state.soldLog.push({
        player,
        teamCode: null,
        priceLakhs: lot.highestBidLakhs,
        status: 'UNSOLD',
      });

      this.broadcast({
        type: 'LOT_UNSOLD',
        lotNumber: lot.lotNumber,
        ...toWirePlayerRef(player),
        priceLakhs: lot.highestBidLakhs,
      });
    }

    this.persistImmediate('lot_finalized');

    const claimedTeams = Object.keys(this.state.teamAssignments);
    const targetSize = this.state.config.maxSquadSize || this.state.config.minSquadSize || 25;
    const allTeamsFull =
      claimedTeams.length > 0 &&
      claimedTeams.every((teamCode) => {
        const r = this.state.teamRosters[teamCode];
        return r && r.players.length >= targetSize;
      });

    const celebrationMs = this.options.celebrationDelayMs
      ? (fastTransition
          ? (this.state.config.bidTimerSeconds <= 6 ? 900 : 1200)
          : (this.state.config.bidTimerSeconds <= 6 ? 2000 : this.options.celebrationDelayMs))
      : 0;

    if (allTeamsFull) {
      this.lotTransitionTimeout = setTimeout(() => {
        this.endAuction();
      }, celebrationMs);
      return;
    }

    if (this.state.currentLotIndex + 1 >= this.auctionLots.length) {
      const nextIdx = this.state.currentLotIndex + 1;
      this.lotTransitionTimeout = setTimeout(() => {
        this.proceedToEndOrUnsoldVoting(nextIdx);
      }, celebrationMs);
      return;
    }

    const nextLotIndex = this.state.currentLotIndex + 1;
    const currentSet = lot.player.auctionSet;
    const nextPlayer = this.auctionLots[nextLotIndex];
    const nextSet = nextPlayer?.auctionSet;

    const remainingSets: string[] = Array.from(
      new Set(
        this.auctionLots
          .slice(nextLotIndex)
          .map((p) => p.auctionSet)
          .filter((s): s is string => typeof s === 'string' && s.length > 0)
      )
    );

    if (this.state.queuedNextSet && currentSet && nextSet && currentSet !== nextSet) {
      const selectedSet = this.state.queuedNextSet;
      this.state.queuedNextSet = null;

      const setPlayers = this.auctionLots.slice(nextLotIndex).filter((p) => p.auctionSet === selectedSet);
      const otherPlayers = this.auctionLots.slice(nextLotIndex).filter((p) => p.auctionSet !== selectedSet);

      if (setPlayers.length > 0) {
        this.auctionLots = [
          ...this.auctionLots.slice(0, nextLotIndex),
          ...setPlayers,
          ...otherPlayers,
        ];
      }

      this.lotTransitionTimeout = setTimeout(() => {
        this.startLot(nextLotIndex);
      }, celebrationMs);
      return;
    }

    if (currentSet && nextSet && currentSet !== nextSet && remainingSets.length > 1) {
      this.lotTransitionTimeout = setTimeout(() => {
        this.startSetVoting(currentSet, remainingSets, nextLotIndex);
      }, celebrationMs);
    } else {
      this.lotTransitionTimeout = setTimeout(() => {
        this.startLot(nextLotIndex);
      }, celebrationMs);
    }
  }

  private startSetVoting(currentSetFinished: string, eligibleSets: string[], nextLotIndex: number) {
    if (this.state.phase !== 'AUCTION') return;
    this.clearLotExpiryTimer();
    this.clearSetVotingTimer();

    const votingEndsAt = Date.now() + this.options.setVotingDurationSec * 1000;
    this.state.setVotingState = {
      currentSetFinished,
      timerRemaining: this.options.setVotingDurationSec,
      votingEndsAt,
      eligibleSets,
      votes: {},
      winningSet: null,
      hasMajority: false,
      status: 'VOTING',
    };

    this.broadcast({
      type: 'SET_VOTING_STATE',
      setVotingState: this.state.setVotingState,
    });

    const delayMs = Math.max(0, votingEndsAt - Date.now());
    this.setVotingExpiryTimeout = setTimeout(() => {
      this.setVotingExpiryTimeout = null;
      if (this.isDisposed || this.state.phase !== 'AUCTION' || !this.state.setVotingState || this.state.setVotingState.status !== 'VOTING') {
        return;
      }
      this.state.setVotingState.timerRemaining = 0;
      this.resolveSetVoting(nextLotIndex);
    }, delayMs);
  }

  private handleVoteNextSet(userId: string, setCode: string) {
    const participant = this.state.participants[userId];
    if (!participant || participant.role === 'SPECTATOR') {
      this.sendToUser(userId, {
        type: 'ERROR',
        code: 'SPECTATOR_READ_ONLY',
        message: 'Spectators cannot vote on the next auction set.',
      });
      return;
    }
    if (!participant.teamCode) {
      this.sendToUser(userId, {
        type: 'ERROR',
        code: 'NO_TEAM_CLAIMED',
        message: 'Only active team owners can vote on the next auction set.',
      });
      return;
    }
    if (this.state.phase !== 'AUCTION' || !this.state.setVotingState || this.state.setVotingState.status !== 'VOTING') {
      return;
    }
    if (!this.state.setVotingState.eligibleSets.includes(setCode)) {
      this.sendToUser(userId, {
        type: 'ERROR',
        code: 'INVALID_SET_CODE',
        message: 'Set is not eligible for voting.',
      });
      return;
    }

    this.state.setVotingState.votes[userId] = setCode;
    this.scheduleActivityPersist('vote_next_set');

    this.broadcast({
      type: 'SET_VOTING_STATE',
      setVotingState: this.state.setVotingState,
    });

    const pool = this.getActiveSkipVoterPool();
    if (pool.length > 0 && pool.every((p) => this.state.setVotingState!.votes[p.userId])) {
      this.clearSetVotingTimer();
      this.resolveSetVoting(this.state.currentLotIndex + 1);
    }
  }

  private resolveSetVoting(nextLotIndex: number) {
    if (!this.state.setVotingState || this.state.phase !== 'AUCTION') return;

    const { votes, eligibleSets } = this.state.setVotingState;
    const pool = this.getActiveSkipVoterPool();
    const totalVoters = Math.max(1, pool.length);
    const requiredMajority = Math.floor(totalVoters / 2) + 1;

    const tally: Record<string, number> = {};
    for (const set of Object.values(votes)) {
      tally[set] = (tally[set] || 0) + 1;
    }

    let topSet: string | null = null;
    let topVotes = 0;
    let isTie = false;

    for (const [set, count] of Object.entries(tally)) {
      if (count > topVotes) {
        topVotes = count;
        topSet = set;
        isTie = false;
      } else if (count === topVotes) {
        isTie = true;
      }
    }

    const defaultNextSet = eligibleSets[0];
    let winningSet = defaultNextSet;
    let hasMajority = false;

    if (topSet && !isTie && topVotes >= requiredMajority) {
      winningSet = topSet;
      hasMajority = true;
    }

    this.state.setVotingState.status = 'RESOLVED';
    this.state.setVotingState.votingEndsAt = null;
    this.state.setVotingState.winningSet = winningSet;
    this.state.setVotingState.hasMajority = hasMajority;

    this.broadcast({
      type: 'SET_VOTING_STATE',
      setVotingState: this.state.setVotingState,
    });

    if (hasMajority && winningSet !== defaultNextSet) {
      const finishedLots = this.auctionLots.slice(0, nextLotIndex);
      const remainingLots = this.auctionLots.slice(nextLotIndex);
      const chosenLots = remainingLots.filter((p) => p.auctionSet === winningSet);
      const otherLots = remainingLots.filter((p) => p.auctionSet !== winningSet);
      this.auctionLots = [...finishedLots, ...chosenLots, ...otherLots];
    }

    if (this.setVotingResolveTimeout) {
      clearTimeout(this.setVotingResolveTimeout);
    }
    this.setVotingResolveTimeout = setTimeout(() => {
      this.setVotingResolveTimeout = null;
      if (this.isDisposed || this.state.phase !== 'AUCTION') return;
      this.state.setVotingState = null;
      this.broadcast({
        type: 'SET_VOTING_STATE',
        setVotingState: null,
      });
      this.startLot(nextLotIndex);
    }, this.options.setVotingResolveDelayMs);
  }

  private getEligibleUnsoldPlayers(): Player[] {
    const ownedIds = new Set<string>();
    for (const roster of Object.values(this.state.teamRosters)) {
      for (const entry of roster.players) {
        ownedIds.add(entry.player.id);
      }
    }
    const seenUnsold = new Set<string>();
    const unsold: Player[] = [];
    for (const entry of this.state.soldLog) {
      if (entry.status === 'UNSOLD' && !ownedIds.has(entry.player.id) && !seenUnsold.has(entry.player.id)) {
        seenUnsold.add(entry.player.id);
        unsold.push(entry.player);
      }
    }
    return unsold;
  }

  private getUnderfilledTeams() {
    const claimedTeams = Object.keys(this.state.teamAssignments);
    const targetSize = this.state.config.maxSquadSize || this.state.config.minSquadSize || 25;
    return claimedTeams
      .map((teamCode) => ({
        teamCode,
        count: this.state.teamRosters[teamCode]?.players.length ?? 0,
        maxSquadSize: targetSize,
      }))
      .filter((t) => t.count < targetSize);
  }

  private proceedToEndOrUnsoldVoting(nextLotIndex: number) {
    if (this.state.phase !== 'AUCTION') return;
    const underfilledTeams = this.getUnderfilledTeams();
    const unsoldPool = this.getEligibleUnsoldPlayers();
    if (underfilledTeams.length > 0 && unsoldPool.length > 0) {
      this.startUnsoldVoting(unsoldPool.length, underfilledTeams, nextLotIndex);
    } else {
      this.endAuction();
    }
  }

  private handleTriggerUnsoldVoting(userId: string) {
    if (!this.requireHost(userId, 'open unsold player voting')) return;
    if (this.state.tournament || this.state.phase === 'TOURNAMENT' || this.state.phase === 'LOBBY') {
      this.sendToUser(userId, {
        type: 'ERROR',
        code: 'INVALID_PHASE',
        message: 'Unsold player voting is only available during or right after the auction (before tournament starts).',
      });
      return;
    }
    if (this.state.unsoldVotingState || this.state.setVotingState) {
      this.sendToUser(userId, {
        type: 'ERROR',
        code: 'VOTING_IN_PROGRESS',
        message: 'A vote is already open right now.',
      });
      return;
    }

    const underfilledTeams = this.getUnderfilledTeams();
    const unsoldPool = this.getEligibleUnsoldPlayers();
    if (underfilledTeams.length === 0) {
      this.sendToUser(userId, {
        type: 'ERROR',
        code: 'NO_UNSOLD_ELIGIBLE',
        message: 'All claimed teams have already filled their maximum squad slots.',
      });
      return;
    }
    if (unsoldPool.length === 0) {
      this.sendToUser(userId, {
        type: 'ERROR',
        code: 'NO_UNSOLD_ELIGIBLE',
        message: 'There are no unsold players available to re-auction.',
      });
      return;
    }

    const wasCompleted = this.state.phase === 'COMPLETED';
    const insertIdx = wasCompleted
      ? this.auctionLots.length
      : this.state.currentLot?.status === 'BIDDING'
      ? this.state.currentLotIndex
      : this.state.currentLotIndex + 1;

    this.clearAllTimers();
    this.finishedAt = null;
    this.state.phase = 'AUCTION';
    this.state.isPaused = false;
    this.state.restoredPauseNotice = false;
    this.state.pausedRemainingMs = null;
    this.pausedRevealRemainingMs = null;
    if (wasCompleted) {
      this.state.teamRatings = undefined;
      this.state.tournamentEligibility = undefined;
      this.state.currentLot = undefined;
      this.state.currentLotIndex = insertIdx;
    }
    this.startUnsoldVoting(unsoldPool.length, underfilledTeams, insertIdx, true);
  }

  private startUnsoldVoting(
    unsoldCount: number,
    underfilledTeams: Array<{ teamCode: string; count: number; maxSquadSize: number }>,
    nextLotIndex: number,
    emitSnapshot = false
  ) {
    if (this.state.phase !== 'AUCTION') return;
    this.clearLotExpiryTimer();
    this.clearUnsoldVotingTimer();
    this.unsoldInsertIndex = nextLotIndex;

    const voteDurationSec =
      this.options.setVotingDurationSec >= 10
        ? Math.max(30, this.options.setVotingDurationSec)
        : this.options.setVotingDurationSec;
    const votingEndsAt = Date.now() + voteDurationSec * 1000;
    this.state.unsoldVotingState = {
      timerRemaining: voteDurationSec,
      votingEndsAt,
      unsoldCount,
      underfilledTeams,
      votes: {},
      approved: false,
      hasMajority: false,
      status: 'VOTING',
    };

    if (emitSnapshot) {
      this.broadcastStateSnapshot();
    } else {
      this.broadcast({
        type: 'UNSOLD_VOTING_STATE',
        unsoldVotingState: this.state.unsoldVotingState,
      });
    }

    const delayMs = Math.max(0, votingEndsAt - Date.now());
    this.unsoldVotingExpiryTimeout = setTimeout(() => {
      this.unsoldVotingExpiryTimeout = null;
      if (
        this.isDisposed ||
        this.state.phase !== 'AUCTION' ||
        !this.state.unsoldVotingState ||
        this.state.unsoldVotingState.status !== 'VOTING'
      ) {
        return;
      }
      this.state.unsoldVotingState.timerRemaining = 0;
      this.resolveUnsoldVoting(this.unsoldInsertIndex ?? nextLotIndex);
    }, delayMs);
  }

  private handleVoteUnsoldRedo(userId: string, choice: 'YES' | 'NO') {
    const participant = this.state.participants[userId];
    if (!participant || participant.role === 'SPECTATOR') {
      this.sendToUser(userId, {
        type: 'ERROR',
        code: 'SPECTATOR_READ_ONLY',
        message: 'Spectators cannot vote on unsold player re-entry.',
      });
      return;
    }
    if (!participant.teamCode) {
      this.sendToUser(userId, {
        type: 'ERROR',
        code: 'NO_TEAM_CLAIMED',
        message: 'Only active team owners can vote on unsold player re-entry.',
      });
      return;
    }
    if (
      this.state.phase !== 'AUCTION' ||
      !this.state.unsoldVotingState ||
      this.state.unsoldVotingState.status !== 'VOTING'
    ) {
      return;
    }

    this.state.unsoldVotingState.votes[userId] = choice;
    this.scheduleActivityPersist('vote_unsold_redo');

    this.broadcast({
      type: 'UNSOLD_VOTING_STATE',
      unsoldVotingState: this.state.unsoldVotingState,
    });

    const pool = this.getActiveSkipVoterPool();
    if (pool.length > 0 && pool.every((p) => this.state.unsoldVotingState!.votes[p.userId])) {
      this.clearUnsoldVotingTimer();
      this.resolveUnsoldVoting(this.unsoldInsertIndex ?? this.state.currentLotIndex + 1);
    }
  }

  private resolveUnsoldVoting(nextLotIndex: number) {
    if (!this.state.unsoldVotingState || this.state.phase !== 'AUCTION') return;

    const insertIdx = this.unsoldInsertIndex ?? nextLotIndex;
    this.unsoldInsertIndex = null;
    const { votes } = this.state.unsoldVotingState;
    const pool = this.getActiveSkipVoterPool();
    const totalVoters = Math.max(1, pool.length);
    const requiredMajority = Math.floor(totalVoters / 2) + 1;

    let yesVotes = 0;
    for (const v of Object.values(votes)) {
      if (v === 'YES') yesVotes += 1;
    }

    const unsoldPlayers = this.getEligibleUnsoldPlayers();
    const hasMajority = yesVotes >= requiredMajority && unsoldPlayers.length > 0;
    const approved = hasMajority;

    this.state.unsoldVotingState.status = 'RESOLVED';
    this.state.unsoldVotingState.votingEndsAt = null;
    this.state.unsoldVotingState.approved = approved;
    this.state.unsoldVotingState.hasMajority = hasMajority;

    if (approved) {
      const reenteringIds = new Set(unsoldPlayers.map((p) => p.id));
      this.state.soldLog = this.state.soldLog.filter(
        (entry) => entry.status === 'SOLD' || !reenteringIds.has(entry.player.id)
      );
      this.auctionLots = [
        ...this.auctionLots.slice(0, insertIdx),
        ...unsoldPlayers,
        ...this.auctionLots.slice(insertIdx),
      ];
      this.state.upcomingPlayerIds = this.auctionLots.slice(insertIdx).map((p) => p.id);
      this.state.remainingSetCounts = computeRemainingSetCounts(this.auctionLots, insertIdx);
    }

    this.broadcast({
      type: 'UNSOLD_VOTING_STATE',
      unsoldVotingState: this.state.unsoldVotingState,
    });

    if (this.unsoldVotingResolveTimeout) {
      clearTimeout(this.unsoldVotingResolveTimeout);
    }
    this.unsoldVotingResolveTimeout = setTimeout(() => {
      this.unsoldVotingResolveTimeout = null;
      if (this.isDisposed || this.state.phase !== 'AUCTION') return;
      this.state.unsoldVotingState = null;
      this.broadcast({
        type: 'UNSOLD_VOTING_STATE',
        unsoldVotingState: null,
      });
      if (approved) {
        this.startLot(insertIdx);
      } else if (insertIdx < this.auctionLots.length) {
        this.startLot(insertIdx);
      } else {
        this.endAuction();
      }
    }, this.options.setVotingResolveDelayMs);
  }

  public isIdleExpired(now = Date.now()): boolean {
    if (this.connections.size > 0) return false;
    return now - this.lastActivityAt > this.options.idleExpiryMs;
  }

  public broadcast(msg: ServerMessage) {
    this.eventSeq += 1;
    const stamped = {
      ...msg,
      seq: (msg as any).seq ?? this.eventSeq,
      serverTime: msg.serverTime ?? Date.now(),
    } as ServerMessage;
    const raw = JSON.stringify(stamped);
    logServerSyncTiming(this.state.roomCode, 'BROADCAST', stamped, this.connections.size, raw);
    for (const conn of this.connections.values()) {
      try {
        if (conn.sendRaw) {
          conn.sendRaw(raw);
        } else {
          conn.send(stamped);
        }
      } catch (e) {
        console.error('Error broadcasting to connection:', e);
      }
    }
  }

  public broadcastStateSnapshot() {
    this.broadcast({
      type: 'ROOM_STATE_SNAPSHOT',
      state: compactRoomStateForWire(this.state),
    });
  }

  public broadcastParticipantUpdate() {
    this.broadcast({
      type: 'PARTICIPANT_UPDATE',
      participants: this.state.participants,
      teamAssignments: this.state.teamAssignments,
    });
  }

  public sendToUser(userId: string, msg: ServerMessage) {
    const conn = this.connections.get(userId);
    if (conn) {
      const stamped = (msg.serverTime !== undefined ? msg : { ...msg, serverTime: Date.now() }) as ServerMessage;
      logServerSyncTiming(this.state.roomCode, 'UNICAST', stamped, 1);
      try {
        conn.send(stamped);
      } catch (e) {
        console.error(`Error sending to user ${userId}:`, e);
      }
    }
  }
}

export class RoomManager {
  private static instance: RoomManager;
  private roomsByCode: Map<string, MemoryRoom> = new Map();
  private roomsById: Map<string, MemoryRoom> = new Map();
  private sweepInterval: ReturnType<typeof setInterval> | null = null;
  private persistence: RoomPersistenceQueue | null = null;

  private constructor() {
    this.sweepInterval = setInterval(() => {
      this.sweepIdleRooms();
    }, 60_000);
    // Do not prevent tests or short processes from exiting
    this.sweepInterval.unref?.();
  }

  public static getInstance(): RoomManager {
    if (!RoomManager.instance) {
      RoomManager.instance = new RoomManager();
    }
    return RoomManager.instance;
  }

  public setPersistence(persistence: RoomPersistenceQueue | null) {
    this.persistence = persistence;
    for (const room of this.roomsByCode.values()) {
      room.setPersistence(persistence);
    }
  }

  public getPersistence(): RoomPersistenceQueue | null {
    return this.persistence;
  }

  public async restoreUnfinishedRooms(
    staleThresholdMs = 30_000,
    options?: RoomLifecycleOptions
  ): Promise<number> {
    const repo = this.persistence?.getRepository();
    if (!repo || !this.persistence) return 0;

    const docs = await repo.findRestorableRooms({
      currentInstanceId: this.persistence.instanceId,
      staleThresholdMs,
    });

    let restoredCount = 0;
    for (const doc of docs) {
      if (this.roomsByCode.has(doc.code)) continue;
      const room = MemoryRoom.hydrateFromDocument(doc, this.persistence, options);
      await repo.claimOwnership(doc.code, this.persistence.instanceId, room.version);
      this.roomsByCode.set(doc.code, room);
      this.roomsById.set(doc._id, room);
      restoredCount += 1;
    }
    if (restoredCount > 0) {
      console.log(`[ROOM RESTORE] Restored ${restoredCount} unfinished room(s) into memory.`);
    }
    return restoredCount;
  }

  public async flushPersistence(timeoutMs = 5000): Promise<void> {
    if (!this.persistence) return;
    const builders = new Map<string, () => RoomDocument | null>();
    for (const [code, room] of this.roomsByCode.entries()) {
      builders.set(code, () => room.toPersistenceDocument(true));
    }
    await this.persistence.flushPending(builders, timeoutMs);
  }

  private generateUniqueCode(): string {
    for (let i = 0; i < 50; i++) {
      const code = `XI-${Math.floor(1000 + Math.random() * 9000)}`;
      if (!this.roomsByCode.has(code)) return code;
    }
    // Expand namespace fallback if 4-digit pool ever nears saturation
    let code: string;
    do {
      code = `XI-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
    } while (this.roomsByCode.has(code));
    return code;
  }

  public createRoom(
    hostId: string,
    requestedCode?: string,
    config?: Partial<AuctionConfig>,
    options?: RoomLifecycleOptions,
    hostUsername?: string
  ): MemoryRoom {
    let code = requestedCode ? requestedCode.trim().toUpperCase() : this.generateUniqueCode();
    if (this.roomsByCode.has(code)) {
      if (requestedCode) {
        throw new Error(`Room code ${code} already exists`);
      }
      code = this.generateUniqueCode();
    }

    const id = `room_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const room = new MemoryRoom(id, code, hostId, config, options, this.persistence);
    if (hostUsername) {
      room.state.participants[hostId] = {
        userId: hostId,
        username: sanitizeUsername(hostUsername, 'Host'),
        role: 'HOST',
        teamCode: null,
        teamName: null,
        isHost: true,
        isReady: true,
        connected: false,
        joinedAt: Date.now(),
      };
    }

    this.roomsByCode.set(code, room);
    this.roomsById.set(id, room);
    this.persistence?.enqueueCreate(room.toPersistenceDocument(false), 'room_created');
    return room;
  }

  public getRoomByCode(code: string): MemoryRoom | undefined {
    return this.roomsByCode.get(code.trim().toUpperCase());
  }

  public deleteRoom(code: string) {
    const clean = code.trim().toUpperCase();
    const room = this.roomsByCode.get(clean);
    if (room) {
      this.roomsById.delete(room.state.roomId);
      this.roomsByCode.delete(clean);
    }
  }

  public sweepIdleRooms(now = Date.now()) {
    for (const [code, room] of this.roomsByCode.entries()) {
      if (room.isIdleExpired(now)) {
        room.discardRoom('Room closed due to inactivity');
        this.deleteRoom(code);
      }
    }
  }

  public findOngoingRoomForUser(userId: string): MemoryRoom | undefined {
    for (const room of this.roomsByCode.values()) {
      const isOngoing =
        room.state.phase === 'LOBBY' ||
        room.state.phase === 'AUCTION' ||
        room.state.phase === 'TOURNAMENT' ||
        (room.state.phase === 'COMPLETED' &&
          Boolean(room.state.tournamentEligibility?.eligible) &&
          !room.state.tournament);
      if (isOngoing) {
        const participant = room.state.participants[userId];
        if (participant && participant.role !== 'SPECTATOR') {
          return room;
        }
      }
    }
    return undefined;
  }

  public clearAllForTest() {
    for (const room of this.roomsByCode.values()) {
      room.discardRoom('Test cleanup', false);
    }
    this.persistence?.setRepository(null);
    this.persistence = null;
    this.roomsByCode.clear();
    this.roomsById.clear();
  }
}

export { getDefaultBidIncrementLakhs };
