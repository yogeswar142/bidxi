import { Collection, Db } from 'mongodb';
import {
  AuctionConfig,
  BallEvent,
  BattingTactic,
  BowlingPlacement,
  CANONICAL_PLAYERS,
  MatchPublicState,
  MatchSimState,
  MatchTossDecision,
  MatchTurnState,
  Participant,
  ParticipantRole,
  PitchType,
  Player,
  RoomPhase,
  RoomState,
  RoomTournamentEligibilityResult,
  SetVotingState,
  TeamRatingResult,
  TeamRoster,
  TeamXIWarning,
  TournamentFixtureRound,
  TournamentState,
  UnsoldVotingState,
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

export interface CompactActiveMatchPersistence {
  matchId: string;
  roundNumber: number;
  round: TournamentFixtureRound;
  label: string;
  teamACode: string;
  teamBCode: string;
  turnId: number;
  turnState: MatchTurnState;
  isPlayoff: boolean;
  xiPrepEndsAt: number | null;
  turnEndsAt: number | null;
  pausedRemainingMs: number | null;
  submittedXIs: Record<string, string[]>;
  pitch?: PitchType | null;
  dewSecondInnings?: boolean;
  tossWinnerCode?: string | null;
  tossDecision?: MatchTossDecision | null;
  battingLock: { turnId: number; tactic: BattingTactic; nextBatterId?: string } | null;
  bowlingLock: { turnId: number; bowlerId: string; placement: BowlingPlacement } | null;
  autoPlayVotes: string[];
  simState: MatchSimState | null;
  recentBalls: BallEvent[];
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
  unsoldVotingState?: UnsoldVotingState | null;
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
  teamWarnings?: Record<string, TeamXIWarning> | null;
  tournamentEligibility?: RoomTournamentEligibilityResult | null;
  tournament?: TournamentState | null;
  activeMatchSims?: Record<string, CompactActiveMatchPersistence> | null;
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
  config?: AuctionConfig;
  teamAssignments?: Record<string, string>;
  teamRosters?: Record<string, TeamRoster>;
  teamRatings?: TeamRatingResult[];
  hasTournament?: boolean;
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
  activeMatchSims?: Record<string, CompactActiveMatchPersistence> | null;
  now?: Date;
}): RoomDocument {
  const { state, version, instanceId, createdAt, finishedAt, remainingLotIds, activeMatchSims } = params;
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
      ...(state.unsoldVotingState !== undefined ? { unsoldVotingState: state.unsoldVotingState } : {}),
      currentLot,
      ...(state.phase === 'AUCTION' && remainingLotIds ? { remainingLotIds } : {}),
      teamRosters,
      soldLog,
      ...(state.phase === 'COMPLETED' && state.teamRatings ? { teamRatings: state.teamRatings } : {}),
      ...(state.teamWarnings ? { teamWarnings: state.teamWarnings } : {}),
      ...(state.tournamentEligibility ? { tournamentEligibility: state.tournamentEligibility } : {}),
      ...(state.tournament ? { tournament: state.tournament } : {}),
      ...(state.phase === 'TOURNAMENT' && activeMatchSims ? { activeMatchSims } : {}),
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

  let activeMatches: Record<string, MatchPublicState> | undefined;
  if (doc.status === 'TOURNAMENT' && doc.snapshot.activeMatchSims) {
    activeMatches = {};
    for (const [matchId, persisted] of Object.entries(doc.snapshot.activeMatchSims)) {
      const sim = persisted.simState;
      const deadline = persisted.turnState === 'XI_PREP' ? persisted.xiPrepEndsAt : persisted.turnEndsAt;
      const restoredRemMs =
        persisted.turnState === 'COMPLETED'
          ? null
          : Math.max(
              5000,
              persisted.pausedRemainingMs ?? (deadline ? Math.max(0, deadline - doc.updatedAt.getTime()) : 15_000)
            );
      const toPublicInnings = (inn: MatchSimState['innings1'] | null) => {
        if (!inn) return null;
        const { currentOverTactic: _t, currentOverPlacement: _p, ...rest } = inn;
        return rest;
      };
      activeMatches[matchId] = {
        matchId: persisted.matchId,
        roundNumber: persisted.roundNumber,
        round: persisted.round,
        label: persisted.label,
        teamACode: persisted.teamACode,
        teamBCode: persisted.teamBCode,
        turnId: persisted.turnId,
        turnState: persisted.turnState,
        phase: sim ? sim.phase : persisted.turnState === 'TOSS' ? 'TOSS' : 'XI_PREP',
        isPlayoff: persisted.isPlayoff,
        pitch: sim ? sim.pitch : persisted.pitch ?? null,
        dewSecondInnings: sim ? sim.dewSecondInnings : Boolean(persisted.dewSecondInnings),
        tossWinnerCode: persisted.tossWinnerCode ?? null,
        tossDecision: persisted.tossDecision ?? null,
        battingFirstCode: sim ? sim.battingFirstCode : null,
        bowlingFirstCode: sim ? sim.bowlingFirstCode : null,
        xiPrepEndsAt: null,
        turnEndsAt: null,
        pausedRemainingMs: restoredRemMs,
        xiSubmitted: {
          teamA: Boolean(persisted.submittedXIs[persisted.teamACode]),
          teamB: Boolean(persisted.submittedXIs[persisted.teamBCode]),
        },
        submittedXIs: persisted.turnState === 'XI_PREP' ? {} : persisted.submittedXIs,
        battingLocked: Boolean(persisted.battingLock && persisted.battingLock.turnId === persisted.turnId),
        bowlingLocked: Boolean(persisted.bowlingLock && persisted.bowlingLock.turnId === persisted.turnId),
        autoPlayVotes: persisted.autoPlayVotes || [],
        innings1: sim ? toPublicInnings(sim.innings1) : null,
        innings2: sim?.innings2 ? toPublicInnings(sim.innings2) : null,
        superOverCount: sim ? sim.superOverCount : 0,
        superOver1: sim?.superOver1 ? toPublicInnings(sim.superOver1) : null,
        superOver2: sim?.superOver2 ? toPublicInnings(sim.superOver2) : null,
        overSummaries: sim ? sim.overSummaries : [],
        recentBalls: persisted.recentBalls || [],
        result: null,
      };
    }
  }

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
    isPaused: doc.status === 'AUCTION' || doc.status === 'TOURNAMENT' ? true : Boolean(doc.snapshot.isPaused),
    restoredPauseNotice: doc.status === 'AUCTION' || doc.status === 'TOURNAMENT',
    pausedRemainingMs: pausedMs,
    lastTimerConfigUpdatedAt: doc.snapshot.lastTimerConfigUpdatedAt ?? null,
    setVotingState: doc.snapshot.setVotingState ?? null,
    ...(doc.snapshot.unsoldVotingState !== undefined ? { unsoldVotingState: doc.snapshot.unsoldVotingState } : {}),
    queuedNextSet: doc.snapshot.queuedNextSet ?? null,
    upcomingSets: doc.snapshot.upcomingSets ?? undefined,
    remainingSetCounts: doc.snapshot.remainingSetCounts ?? undefined,
    teamRatings: doc.snapshot.teamRatings ?? undefined,
    ...(doc.snapshot.teamWarnings ? { teamWarnings: doc.snapshot.teamWarnings } : {}),
    ...(doc.snapshot.tournamentEligibility !== undefined
      ? { tournamentEligibility: doc.snapshot.tournamentEligibility }
      : {}),
    ...(doc.snapshot.tournament !== undefined ? { tournament: doc.snapshot.tournament } : {}),
    ...(activeMatches ? { activeMatches } : {}),
    soldLog,
  };
}

export function extractPastRoomSummary(doc: RoomDocument, userId: string): PastRoomSummary | null {
  const participant = doc.participants.find((p) => p.userId === userId && p.role !== 'SPECTATOR');
  const teamCode = participant?.teamCode;
  if (!teamCode) return null;

  const teamRosters: Record<string, TeamRoster> = {};
  for (const [code, compactRoster] of Object.entries(doc.snapshot.teamRosters || {})) {
    const hydratedPlayers = (compactRoster?.players || [])
      .map((item) => {
        const player = PLAYER_BY_ID.get(item.playerId);
        return player ? { player, priceLakhs: item.priceLakhs } : null;
      })
      .filter((x): x is { player: Player; priceLakhs: number } => Boolean(x));
    teamRosters[code] = {
      teamCode: code,
      purseRemainingLakhs: compactRoster?.purseRemainingLakhs ?? doc.config.startingPurseCr * 100,
      players: hydratedPlayers,
    };
  }

  const ownRoster = teamRosters[teamCode];
  return {
    roomCode: doc.code,
    timestamp: (doc.finishedAt || doc.updatedAt).getTime(),
    teamCode,
    teamName: participant.teamName || teamCode,
    startingPurseCr: doc.config.startingPurseCr,
    purseRemainingLakhs: ownRoster?.purseRemainingLakhs ?? doc.config.startingPurseCr * 100,
    players: ownRoster?.players || [],
    config: doc.config,
    teamAssignments: doc.teamAssignments || {},
    teamRosters,
    ...(doc.snapshot.teamRatings ? { teamRatings: doc.snapshot.teamRatings } : {}),
    hasTournament: Boolean(doc.snapshot.tournament),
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
        $and: [
          {
            $or: [
              { status: { $in: ['LOBBY', 'AUCTION', 'TOURNAMENT'] } },
              {
                status: 'COMPLETED',
                'snapshot.tournamentEligibility.eligible': true,
                $or: [{ 'snapshot.tournament': null }, { 'snapshot.tournament': { $exists: false } }],
              },
            ],
          },
          {
            $or: [{ instanceId: params.currentInstanceId }, { updatedAt: { $lte: staleCutoff } }],
          },
        ],
      })
      .toArray();
  }

  public async claimOwnership(code: string, newInstanceId: string, version: number): Promise<void> {
    const now = new Date();
    const nextExpiresAt = new Date(now.getTime() + getInactiveRoomRetentionMs());
    const res = await this.col.updateOne(
      { code, version: { $lte: version }, status: { $in: ['LOBBY', 'AUCTION', 'TOURNAMENT'] } },
      {
        $set: {
          instanceId: newInstanceId,
          version,
          updatedAt: now,
          expiresAt: nextExpiresAt,
        },
      }
    );
    if (res.matchedCount === 0) {
      // Preserve finishedAt + 7d expiresAt on finished auctions awaiting optional tournament start
      await this.col.updateOne(
        {
          code,
          version: { $lte: version },
          status: 'COMPLETED',
          'snapshot.tournamentEligibility.eligible': true,
        },
        {
          $set: {
            instanceId: newInstanceId,
            version,
            updatedAt: now,
          },
        }
      );
    }
  }

  public async findActiveRoomForUser(userId: string): Promise<RoomDocument | null> {
    // Uses index `rooms_participants_userId_status` ({ 'participants.userId': 1, status: 1 })
    const matches = await this.col
      .find({
        'participants.userId': userId,
        status: { $in: ['LOBBY', 'AUCTION', 'TOURNAMENT', 'COMPLETED'] },
      })
      .sort({ updatedAt: -1 })
      .limit(10)
      .toArray();

    for (const doc of matches) {
      if (
        doc.status === 'COMPLETED' &&
        (!doc.snapshot?.tournamentEligibility?.eligible || Boolean(doc.snapshot?.tournament))
      ) {
        continue;
      }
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
      const isActiveStatus = doc.status === 'LOBBY' || doc.status === 'AUCTION' || doc.status === 'TOURNAMENT';
      const isPendingTournament =
        doc.status === 'COMPLETED' &&
        Boolean(doc.snapshot?.tournamentEligibility?.eligible) &&
        !doc.snapshot?.tournament;
      if (!isActiveStatus && !isPendingTournament) continue;
      if (doc.instanceId === params.currentInstanceId || doc.updatedAt.getTime() <= cutoff) {
        out.push(structuredClone(doc));
      }
    }
    return out;
  }

  public async claimOwnership(code: string, newInstanceId: string, version: number): Promise<void> {
    const doc = this.docs.get(code);
    if (!doc || doc.version > version) return;
    const isPendingTournament =
      doc.status === 'COMPLETED' && Boolean(doc.snapshot?.tournamentEligibility?.eligible);
    if (doc.status !== 'COMPLETED' || isPendingTournament) {
      const now = new Date();
      doc.instanceId = newInstanceId;
      doc.version = version;
      doc.updatedAt = now;
      if (doc.status !== 'COMPLETED') {
        doc.expiresAt = new Date(now.getTime() + getInactiveRoomRetentionMs());
      }
    }
  }

  public async findActiveRoomForUser(userId: string): Promise<RoomDocument | null> {
    const matches = Array.from(this.docs.values())
      .filter((d) => {
        const activeStatus = d.status === 'LOBBY' || d.status === 'AUCTION' || d.status === 'TOURNAMENT';
        const pendingTournament =
          d.status === 'COMPLETED' &&
          Boolean(d.snapshot?.tournamentEligibility?.eligible) &&
          !d.snapshot?.tournament;
        return (
          (activeStatus || pendingTournament) &&
          d.participants.some((p) => p.userId === userId && p.role !== 'SPECTATOR')
        );
      })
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
