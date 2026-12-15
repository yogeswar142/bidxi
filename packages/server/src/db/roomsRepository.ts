import { Collection, Db } from 'mongodb';
import {
  AuctionConfig,
  CANONICAL_PLAYERS,
  Participant,
  ParticipantRole,
  Player,
  RoomPhase,
  RoomState,
  SetVotingState,
  TeamRatingResult,
  TeamRoster,
} from '@ipl-mock-auction/shared';

const PLAYER_BY_ID = new Map<string, Player>(CANONICAL_PLAYERS.map((p) => [p.id, p]));

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export function getFinishedRoomRetentionMs(): number {
  const days = Number(process.env.FINISHED_ROOM_RETENTION_DAYS || 7);
  const clamped = Number.isFinite(days) && days > 0 ? Math.min(365, days) : 7;
  return clamped * DAY_MS;
}

export function getInactiveRoomRetentionMs(): number {
  const hours = Number(process.env.INACTIVE_ROOM_RETENTION_HOURS || 24);
  const clamped = Number.isFinite(hours) && hours > 0 ? Math.min(24 * 30, hours) : 24;
  return clamped * HOUR_MS;
}

export interface CompactParticipantRecord {
  userId: string;
  username: string;
  avatarUrl?: string;
  role: ParticipantRole;
  teamCode: string | null;
  teamName: string | null;
  isHost: boolean;
  isReady: boolean;
  joinedAt: number;
}

export interface CompactSoldLogEntry {
  playerId: string;
  teamCode: string | null;
  priceLakhs: number;
  status: 'SOLD' | 'UNSOLD';
}

export interface CompactTeamRoster {
  teamCode: string;
  purseRemainingLakhs: number;
  players: Array<{
    playerId: string;
    priceLakhs: number;
  }>;
}

export interface CompactAuctionSnapshot {
  currentLotIndex: number;
  isPaused: boolean;
  pausedRemainingMs: number | null;
  lastTimerConfigUpdatedAt: number | null;
  queuedNextSet: string | null;
  upcomingSets: string[] | null;
  remainingSetCounts: Record<string, number> | null;
  setVotingState: SetVotingState | null;
  currentLot: {
    playerId: string;
    lotNumber: number;
    totalLots?: number;
    lotIndexInSet?: number;
    totalLotsInSet?: number;
    highestBidLakhs: number;
    highestBidderId: string | null;
    highestBidderTeam: string | null;
    highestBidderName: string | null;
    timerRemaining: number;
    lotEndsAt?: number | null;
    status: 'BIDDING' | 'SOLD' | 'UNSOLD';
    skipVotes?: string[];
  } | null;
  remainingLotIds?: string[] | null;
  teamRosters: Record<string, CompactTeamRoster>;
  soldLog: CompactSoldLogEntry[];
  teamRatings?: TeamRatingResult[] | null;
}

export interface RoomDocument {
  _id: string;
  code: string;
  hostId: string;
  status: RoomPhase;
  instanceId: string;
  version: number;
  config: AuctionConfig;
  participants: CompactParticipantRecord[];
  teamAssignments: Record<string, string>;
  snapshot: CompactAuctionSnapshot;
  createdAt: Date;
  updatedAt: Date;
  finishedAt: Date | null;
  expiresAt: Date;
}

export interface PastRoomSummary {
  roomCode: string;
  timestamp: number;
  teamCode: string;
  teamName: string;
  startingPurseCr: number;
  purseRemainingLakhs: number;
  players: Array<{ player: Player; priceLakhs: number }>;
}

export interface IRoomsRepository {
  createRoom(doc: RoomDocument): Promise<void>;
  saveSnapshotIfNewer(doc: RoomDocument): Promise<boolean>;
  deleteByCode(code: string): Promise<void>;
  findByCode(code: string): Promise<RoomDocument | null>;
  findRestorableRooms(params: { currentInstanceId: string; staleThresholdMs: number }): Promise<RoomDocument[]>;
  claimOwnership(code: string, newInstanceId: string, version: number): Promise<void>;
  findActiveRoomForUser(userId: string): Promise<RoomDocument | null>;
  findPastRoomsForUser(userId: string, limit?: number): Promise<PastRoomSummary[]>;
}

export function serializeRoomStateToDocument(params: {
  state: RoomState;
  version: number;
  instanceId: string;
  createdAt: Date;
  finishedAt: Date | null;
  remainingLotIds?: string[] | null;
  now?: Date;
}): RoomDocument {
  const { state, version, instanceId, createdAt, finishedAt, remainingLotIds } = params;
  const now = params.now ?? new Date();

  const participants: CompactParticipantRecord[] = Object.values(state.participants).map((p) => ({
    userId: p.userId,
    username: p.username,
    ...(p.avatarUrl ? { avatarUrl: p.avatarUrl } : {}),
    role: p.role,
    teamCode: p.teamCode,
    teamName: p.teamName,
    isHost: p.isHost,
    isReady: p.isReady,
    joinedAt: p.joinedAt,
  }));

  const teamRosters: Record<string, CompactTeamRoster> = {};
  for (const [code, roster] of Object.entries(state.teamRosters)) {
    teamRosters[code] = {
      teamCode: roster.teamCode,
      purseRemainingLakhs: roster.purseRemainingLakhs,
      players: roster.players.map((item) => ({
        playerId: item.player.id,
        priceLakhs: item.priceLakhs,
      })),
    };
  }

  const soldLog: CompactSoldLogEntry[] = state.soldLog.map((entry) => ({
    playerId: entry.player.id,
    teamCode: entry.teamCode,
    priceLakhs: entry.priceLakhs,
    status: entry.status,
  }));

  const currentLot = state.currentLot
    ? {
        playerId: state.currentLot.player.id,
        lotNumber: state.currentLot.lotNumber,
        totalLots: state.currentLot.totalLots,
        lotIndexInSet: state.currentLot.lotIndexInSet,
        totalLotsInSet: state.currentLot.totalLotsInSet,
        highestBidLakhs: state.currentLot.highestBidLakhs,
        highestBidderId: state.currentLot.highestBidderId,
        highestBidderTeam: state.currentLot.highestBidderTeam,
        highestBidderName: state.currentLot.highestBidderName,
        timerRemaining: state.currentLot.timerRemaining,
        lotEndsAt: state.currentLot.lotEndsAt ?? null,
        status: state.currentLot.status,
        skipVotes: state.currentLot.skipVotes,
      }
    : null;

  const expiresAt =
    state.phase === 'COMPLETED' && finishedAt
      ? new Date(finishedAt.getTime() + getFinishedRoomRetentionMs())
      : new Date(now.getTime() + getInactiveRoomRetentionMs());

  return {
    _id: state.roomId,
    code: state.roomCode,
    hostId: state.hostId,
    status: state.phase,
    instanceId,
    version,
    config: state.config,
    participants,
    teamAssignments: state.teamAssignments,
    snapshot: {
      currentLotIndex: state.currentLotIndex,
      isPaused: Boolean(state.isPaused),
      pausedRemainingMs: state.pausedRemainingMs ?? null,
      lastTimerConfigUpdatedAt: state.lastTimerConfigUpdatedAt ?? null,
      queuedNextSet: state.queuedNextSet ?? null,
      upcomingSets: state.upcomingSets ?? null,
      remainingSetCounts: state.remainingSetCounts ?? null,
      setVotingState: state.setVotingState ?? null,
      currentLot,
      ...(state.phase === 'AUCTION' && remainingLotIds ? { remainingLotIds } : {}),
      teamRosters,
      soldLog,
      ...(state.phase === 'COMPLETED' && state.teamRatings ? { teamRatings: state.teamRatings } : {}),
    },
    createdAt,
    updatedAt: now,
    finishedAt,
    expiresAt,
  };
}

export function deserializeDocumentToRoomState(doc: RoomDocument): RoomState {
  const participants: Record<string, Participant> = {};
  for (const p of doc.participants) {
    participants[p.userId] = {
      userId: p.userId,
      username: p.username,
      avatarUrl: p.avatarUrl,
      role: p.role,
      teamCode: p.teamCode,
      teamName: p.teamName,
      isHost: p.isHost,
      isReady: p.isReady,
      connected: false,
      joinedAt: p.joinedAt,
    };
  }

  const teamRosters: Record<string, TeamRoster> = {};
  for (const [code, roster] of Object.entries(doc.snapshot.teamRosters || {})) {
    teamRosters[code] = {
      teamCode: roster.teamCode,
      purseRemainingLakhs: roster.purseRemainingLakhs,
      players: roster.players
        .map((entry) => {
          const player = PLAYER_BY_ID.get(entry.playerId);
          return player ? { player, priceLakhs: entry.priceLakhs } : null;
        })
        .filter((x): x is { player: Player; priceLakhs: number } => Boolean(x)),
    };
  }

  const soldLog = (doc.snapshot.soldLog || [])
    .map((entry) => {
      const player = PLAYER_BY_ID.get(entry.playerId);
      return player
        ? {
            player,
            teamCode: entry.teamCode,
            priceLakhs: entry.priceLakhs,
            status: entry.status,
          }
        : null;
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  let currentLot: RoomState['currentLot'] | undefined;
  if (doc.snapshot.currentLot) {
    const lotPlayer = PLAYER_BY_ID.get(doc.snapshot.currentLot.playerId);
    if (lotPlayer) {
      const remainingMs =
        doc.status === 'AUCTION'
          ? Math.max(
              5000,
              doc.snapshot.pausedRemainingMs ??
                (doc.snapshot.currentLot.lotEndsAt
                  ? Math.max(0, doc.snapshot.currentLot.lotEndsAt - doc.updatedAt.getTime())
                  : (doc.snapshot.currentLot.timerRemaining || doc.config.bidTimerSeconds) * 1000)
            )
          : 0;

      currentLot = {
        player: lotPlayer,
        lotNumber: doc.snapshot.currentLot.lotNumber,
        totalLots: doc.snapshot.currentLot.totalLots,
        lotIndexInSet: doc.snapshot.currentLot.lotIndexInSet,
        totalLotsInSet: doc.snapshot.currentLot.totalLotsInSet,
        highestBidLakhs: doc.snapshot.currentLot.highestBidLakhs,
        highestBidderId: doc.snapshot.currentLot.highestBidderId,
        highestBidderTeam: doc.snapshot.currentLot.highestBidderTeam,
        highestBidderName: doc.snapshot.currentLot.highestBidderName,
        timerRemaining:
          doc.status === 'AUCTION'
            ? Math.max(1, Math.ceil(remainingMs / 1000))
            : doc.snapshot.currentLot.timerRemaining,
        lotEndsAt: null,
        status: doc.snapshot.currentLot.status,
        skipVotes: doc.snapshot.currentLot.skipVotes || [],
      };
    }
  }

  const pausedMs =
    doc.status === 'AUCTION' && currentLot?.status === 'BIDDING'
      ? Math.max(
          5000,
          doc.snapshot.pausedRemainingMs ??
            (doc.snapshot.currentLot?.lotEndsAt
              ? Math.max(0, doc.snapshot.currentLot.lotEndsAt - doc.updatedAt.getTime())
              : doc.config.bidTimerSeconds * 1000)
        )
      : null;

  return {
    roomId: doc._id,
    roomCode: doc.code,
    phase: doc.status,
    hostId: doc.hostId,
    config: doc.config,
    participants,
    teamAssignments: doc.teamAssignments || {},
    teamRosters,
    currentLotIndex: doc.snapshot.currentLotIndex,
    currentLot,
    isPaused: doc.status === 'AUCTION' ? true : Boolean(doc.snapshot.isPaused),
    restoredPauseNotice: doc.status === 'AUCTION' ? true : false,
    pausedRemainingMs: pausedMs,
    lastTimerConfigUpdatedAt: doc.snapshot.lastTimerConfigUpdatedAt ?? null,
    setVotingState: doc.snapshot.setVotingState ?? null,
    queuedNextSet: doc.snapshot.queuedNextSet ?? null,
    upcomingSets: doc.snapshot.upcomingSets ?? undefined,
    remainingSetCounts: doc.snapshot.remainingSetCounts ?? undefined,
    teamRatings: doc.snapshot.teamRatings ?? undefined,
    soldLog,
  };
}

export function extractPastRoomSummary(doc: RoomDocument, userId: string): PastRoomSummary | null {
  const participant = doc.participants.find((p) => p.userId === userId && p.role !== 'SPECTATOR');
  const teamCode = participant?.teamCode;
  if (!teamCode) return null;

  const roster = doc.snapshot.teamRosters?.[teamCode];
  const players = (roster?.players || [])
    .map((item) => {
      const player = PLAYER_BY_ID.get(item.playerId);
      return player ? { player, priceLakhs: item.priceLakhs } : null;
    })
    .filter((x): x is { player: Player; priceLakhs: number } => Boolean(x));

  return {
    roomCode: doc.code,
    timestamp: (doc.finishedAt || doc.updatedAt).getTime(),
    teamCode,
    teamName: participant.teamName || teamCode,
    startingPurseCr: doc.config.startingPurseCr,
    purseRemainingLakhs: roster?.purseRemainingLakhs ?? doc.config.startingPurseCr * 100,
    players,
  };
}

export class MongoRoomsRepository implements IRoomsRepository {
  private readonly col: Collection<RoomDocument>;

  constructor(db: Db) {
    this.col = db.collection<RoomDocument>('rooms');
  }

  public async createRoom(doc: RoomDocument): Promise<void> {
    await this.col.insertOne(doc);
  }

  public async saveSnapshotIfNewer(doc: RoomDocument): Promise<boolean> {
    const res = await this.col.updateOne(
      {
        code: doc.code,
        $or: [{ version: { $lt: doc.version } }, { version: { $exists: false } }],
      },
      {
        $set: {
          hostId: doc.hostId,
          status: doc.status,
          instanceId: doc.instanceId,
          version: doc.version,
          config: doc.config,
          participants: doc.participants,
          teamAssignments: doc.teamAssignments,
          snapshot: doc.snapshot,
          updatedAt: doc.updatedAt,
          finishedAt: doc.finishedAt,
          expiresAt: doc.expiresAt,
        },
      }
    );
    return res.matchedCount > 0;
  }

  public async deleteByCode(code: string): Promise<void> {
    await this.col.deleteOne({ code: code.trim().toUpperCase() });
  }

  public async findByCode(code: string): Promise<RoomDocument | null> {
    return this.col.findOne({ code: code.trim().toUpperCase() });
  }

  public async findRestorableRooms(params: { currentInstanceId: string; staleThresholdMs: number }): Promise<RoomDocument[]> {
    const staleCutoff = new Date(Date.now() - Math.max(0, params.staleThresholdMs));
    return this.col
      .find({
        status: { $in: ['LOBBY', 'AUCTION'] },
        $or: [
          { instanceId: params.currentInstanceId },
          { updatedAt: { $lte: staleCutoff } },
        ],
      })
      .toArray();
  }

  public async claimOwnership(code: string, newInstanceId: string, version: number): Promise<void> {
    const now = new Date();
    const nextExpiresAt = new Date(now.getTime() + getInactiveRoomRetentionMs());
    await this.col.updateOne(
      { code, version: { $lte: version }, status: { $in: ['LOBBY', 'AUCTION'] } },
      {
        $set: {
          instanceId: newInstanceId,
          version,
          updatedAt: now,
          expiresAt: nextExpiresAt,
        },
      }
    );
  }

  public async findActiveRoomForUser(userId: string): Promise<RoomDocument | null> {
    // Uses index `rooms_participants_userId_status` ({ 'participants.userId': 1, status: 1 })
    const matches = await this.col
      .find({
        'participants.userId': userId,
        status: { $in: ['LOBBY', 'AUCTION'] },
      })
      .sort({ updatedAt: -1 })
      .limit(5)
      .toArray();

    for (const doc of matches) {
      const p = doc.participants.find((item) => item.userId === userId);
      if (p && p.role !== 'SPECTATOR') {
        return doc;
      }
    }
    return null;
  }

  public async findPastRoomsForUser(userId: string, limit = 20): Promise<PastRoomSummary[]> {
    const docs = await this.col
      .find({
        'participants.userId': userId,
        status: 'COMPLETED',
      })
      .sort({ finishedAt: -1, updatedAt: -1 })
      .limit(limit)
      .toArray();

    return docs
      .map((doc) => extractPastRoomSummary(doc, userId))
      .filter((item): item is PastRoomSummary => Boolean(item));
  }
}

export class MemoryRoomsRepository implements IRoomsRepository {
  private readonly docs = new Map<string, RoomDocument>();

  public async createRoom(doc: RoomDocument): Promise<void> {
    if (this.docs.has(doc.code)) {
      throw new Error(`Duplicate room code ${doc.code}`);
    }
    this.docs.set(doc.code, structuredClone(doc));
  }

  public async saveSnapshotIfNewer(doc: RoomDocument): Promise<boolean> {
    const existing = this.docs.get(doc.code);
    if (!existing || existing.version >= doc.version) {
      return false;
    }
    this.docs.set(doc.code, {
      ...structuredClone(doc),
      createdAt: existing.createdAt,
    });
    return true;
  }

  public async deleteByCode(code: string): Promise<void> {
    this.docs.delete(code.trim().toUpperCase());
  }

  public async findByCode(code: string): Promise<RoomDocument | null> {
    const doc = this.docs.get(code.trim().toUpperCase());
    return doc ? structuredClone(doc) : null;
  }

  public async findRestorableRooms(params: { currentInstanceId: string; staleThresholdMs: number }): Promise<RoomDocument[]> {
    const cutoff = Date.now() - Math.max(0, params.staleThresholdMs);
    const out: RoomDocument[] = [];
    for (const doc of this.docs.values()) {
      if (doc.status !== 'LOBBY' && doc.status !== 'AUCTION') continue;
      if (doc.instanceId === params.currentInstanceId || doc.updatedAt.getTime() <= cutoff) {
        out.push(structuredClone(doc));
      }
    }
    return out;
  }

  public async claimOwnership(code: string, newInstanceId: string, version: number): Promise<void> {
    const doc = this.docs.get(code);
    if (doc && doc.version <= version && doc.status !== 'COMPLETED') {
      const now = new Date();
      doc.instanceId = newInstanceId;
      doc.version = version;
      doc.updatedAt = now;
      doc.expiresAt = new Date(now.getTime() + getInactiveRoomRetentionMs());
    }
  }

  public async findActiveRoomForUser(userId: string): Promise<RoomDocument | null> {
    const matches = Array.from(this.docs.values())
      .filter((d) => (d.status === 'LOBBY' || d.status === 'AUCTION') && d.participants.some((p) => p.userId === userId && p.role !== 'SPECTATOR'))
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
    return matches[0] ? structuredClone(matches[0]) : null;
  }

  public async findPastRoomsForUser(userId: string, limit = 20): Promise<PastRoomSummary[]> {
    return Array.from(this.docs.values())
      .filter((d) => d.status === 'COMPLETED' && d.participants.some((p) => p.userId === userId && p.role !== 'SPECTATOR'))
      .sort((a, b) => (b.finishedAt || b.updatedAt).getTime() - (a.finishedAt || a.updatedAt).getTime())
      .slice(0, limit)
      .map((doc) => extractPastRoomSummary(doc, userId))
      .filter((item): item is PastRoomSummary => Boolean(item));
  }
}
