import crypto from 'node:crypto';
import { IRoomsRepository, RoomDocument } from './roomsRepository.js';

export interface PersistenceWriteStats {
  totalWritesAttempted: number;
  totalWritesSucceeded: number;
  totalWritesFailed: number;
  totalRetriesScheduled: number;
  writesByReason: Record<string, number>;
}

interface PendingWrite {
  kind: 'CREATE' | 'UPDATE' | 'DELETE';
  roomCode: string;
  reason: string;
  doc?: RoomDocument;
}

export interface RoomPersistenceOptions {
  instanceId?: string;
  debounceMs?: number;
  activityDebounceMs?: number;
  baseRetryMs?: number;
  maxRetryMs?: number;
}

export class RoomPersistenceQueue {
  public readonly instanceId: string;
  private repo: IRoomsRepository | null;
  private readonly debounceMs: number;
  private readonly activityDebounceMs: number;
  private readonly baseRetryMs: number;
  private readonly maxRetryMs: number;

  private readonly pendingByRoom = new Map<string, PendingWrite>();
  private readonly inFlightRooms = new Set<string>();
  private readonly debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly debounceDelayByRoom = new Map<string, number>();
  private readonly retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly retryAttempts = new Map<string, number>();
  private readonly lastFlushedVersion = new Map<string, number>();
  private readonly createdRooms = new Set<string>();

  private readonly stats: PersistenceWriteStats = {
    totalWritesAttempted: 0,
    totalWritesSucceeded: 0,
    totalWritesFailed: 0,
    totalRetriesScheduled: 0,
    writesByReason: {},
  };

  constructor(repo: IRoomsRepository | null, options: RoomPersistenceOptions = {}) {
    this.repo = repo;
    this.instanceId = options.instanceId || `inst_${process.pid}_${crypto.randomBytes(6).toString('hex')}`;
    this.debounceMs = options.debounceMs ?? 5000;
    this.activityDebounceMs = options.activityDebounceMs ?? 60_000;
    this.baseRetryMs = options.baseRetryMs ?? 500;
    this.maxRetryMs = options.maxRetryMs ?? 15_000;
  }

  public setRepository(repo: IRoomsRepository | null): void {
    this.repo = repo;
    if (repo) {
      // Trigger flush for any pending rooms that accumulated while disconnected
      for (const roomCode of this.pendingByRoom.keys()) {
        this.kickWorker(roomCode);
      }
    }
  }

  public getRepository(): IRoomsRepository | null {
    return this.repo;
  }

  public getStats(): PersistenceWriteStats {
    return {
      ...this.stats,
      writesByReason: { ...this.stats.writesByReason },
    };
  }

  public enqueueCreate(doc: RoomDocument, reason = 'room_created'): void {
    if (!this.repo) return;
    this.clearTimersForRoom(doc.code);
    this.pendingByRoom.set(doc.code, {
      kind: 'CREATE',
      roomCode: doc.code,
      reason,
      doc,
    });
    this.kickWorker(doc.code);
  }

  public enqueueImmediate(doc: RoomDocument, reason: string): void {
    if (!this.repo) return;
    const debounceTimer = this.debounceTimers.get(doc.code);
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      this.debounceTimers.delete(doc.code);
      this.debounceDelayByRoom.delete(doc.code);
    }

    const existingPending = this.pendingByRoom.get(doc.code);
    const kind = existingPending?.kind === 'CREATE' && !this.createdRooms.has(doc.code) ? 'CREATE' : 'UPDATE';
    this.pendingByRoom.set(doc.code, {
      kind,
      roomCode: doc.code,
      reason,
      doc,
    });
    this.kickWorker(doc.code);
  }

  public scheduleDebounced(
    roomCode: string,
    buildLatestDoc: () => RoomDocument | null,
    reason = 'live_snapshot',
    delayOverrideMs?: number
  ): void {
    if (!this.repo) return;
    const targetDelayMs = delayOverrideMs ?? this.debounceMs;
    const existingTimer = this.debounceTimers.get(roomCode);
    if (existingTimer) {
      const existingDelay = this.debounceDelayByRoom.get(roomCode) ?? targetDelayMs;
      if (existingDelay <= targetDelayMs) {
        // Already scheduled within same or tighter window — coalesce without resetting timer
        return;
      }
      clearTimeout(existingTimer);
      this.debounceTimers.delete(roomCode);
      this.debounceDelayByRoom.delete(roomCode);
    }

    const timer = setTimeout(() => {
      this.debounceTimers.delete(roomCode);
      this.debounceDelayByRoom.delete(roomCode);
      const doc = buildLatestDoc();
      if (!doc) return;
      this.enqueueImmediate(doc, reason);
    }, targetDelayMs);
    timer.unref?.();
    this.debounceTimers.set(roomCode, timer);
    this.debounceDelayByRoom.set(roomCode, targetDelayMs);
  }

  public scheduleActivity(
    roomCode: string,
    buildLatestDoc: () => RoomDocument | null,
    reason = 'room_activity'
  ): void {
    this.scheduleDebounced(roomCode, buildLatestDoc, reason, this.activityDebounceMs);
  }

  public enqueueDelete(roomCode: string, reason = 'room_discarded'): void {
    if (!this.repo) return;
    this.clearTimersForRoom(roomCode);
    this.pendingByRoom.set(roomCode, {
      kind: 'DELETE',
      roomCode,
      reason,
    });
    this.kickWorker(roomCode);
  }

  public cancelDebounceOnly(roomCode: string): void {
    const t = this.debounceTimers.get(roomCode);
    if (t) {
      clearTimeout(t);
      this.debounceTimers.delete(roomCode);
    }
    this.debounceDelayByRoom.delete(roomCode);
  }

  private clearTimersForRoom(roomCode: string): void {
    this.cancelDebounceOnly(roomCode);
    const rt = this.retryTimers.get(roomCode);
    if (rt) {
      clearTimeout(rt);
      this.retryTimers.delete(roomCode);
    }
  }

  private kickWorker(roomCode: string): void {
    if (!this.repo || this.inFlightRooms.has(roomCode)) {
      return;
    }
    const task = this.pendingByRoom.get(roomCode);
    if (!task) return;

    this.pendingByRoom.delete(roomCode);
    this.inFlightRooms.add(roomCode);
    void this.executeWrite(task);
  }

  private async executeWrite(task: PendingWrite): Promise<void> {
    const repo = this.repo;
    if (!repo) {
      this.inFlightRooms.delete(task.roomCode);
      this.pendingByRoom.set(task.roomCode, task);
      return;
    }

    try {
      this.stats.totalWritesAttempted += 1;
      this.stats.writesByReason[task.reason] = (this.stats.writesByReason[task.reason] || 0) + 1;

      if (task.kind === 'DELETE') {
        await repo.deleteByCode(task.roomCode);
        this.createdRooms.delete(task.roomCode);
        this.lastFlushedVersion.delete(task.roomCode);
      } else if (task.kind === 'CREATE' && task.doc) {
        try {
          await repo.createRoom(task.doc);
        } catch (err: any) {
          // If doc already exists after a partial retry, fall back cleanly to conditional snapshot update
          if (err?.code === 11000 || String(err?.message || '').includes('Duplicate')) {
            await repo.saveSnapshotIfNewer(task.doc);
          } else {
            throw err;
          }
        }
        this.createdRooms.add(task.roomCode);
        this.lastFlushedVersion.set(task.roomCode, task.doc.version);
      } else if (task.doc) {
        const flushed = this.lastFlushedVersion.get(task.roomCode) ?? 0;
        if (task.doc.version > flushed) {
          const matched = await repo.saveSnapshotIfNewer(task.doc);
          if (!matched) {
            const existing = await repo.findByCode(task.roomCode);
            if (!existing) {
              await repo.createRoom(task.doc);
              this.createdRooms.add(task.roomCode);
            }
          }
          this.lastFlushedVersion.set(task.roomCode, task.doc.version);
        }
      }

      this.stats.totalWritesSucceeded += 1;
      this.retryAttempts.delete(task.roomCode);
      this.inFlightRooms.delete(task.roomCode);

      // Process any coalesced snapshot that queued while this write was in flight
      if (this.pendingByRoom.has(task.roomCode)) {
        this.kickWorker(task.roomCode);
      }
    } catch (err: any) {
      this.stats.totalWritesFailed += 1;
      this.inFlightRooms.delete(task.roomCode);

      // Coalesce: keep newer snapshot if one arrived while this write failed
      const newer = this.pendingByRoom.get(task.roomCode);
      if (!newer) {
        this.pendingByRoom.set(task.roomCode, task);
      }

      const attempt = (this.retryAttempts.get(task.roomCode) ?? 0) + 1;
      this.retryAttempts.set(task.roomCode, attempt);
      const delayMs = Math.min(this.maxRetryMs, this.baseRetryMs * Math.pow(2, Math.min(attempt - 1, 6)));
      this.stats.totalRetriesScheduled += 1;

      console.error(
        `[PERSISTENCE] Write error for room ${task.roomCode} (${task.reason}, retry #${attempt} in ${delayMs}ms): ${err?.message || 'Unknown error'}`
      );

      if (!this.retryTimers.has(task.roomCode)) {
        const retryTimer = setTimeout(() => {
          this.retryTimers.delete(task.roomCode);
          this.kickWorker(task.roomCode);
        }, delayMs);
        retryTimer.unref?.();
        this.retryTimers.set(task.roomCode, retryTimer);
      }
    }
  }

  public async flushPending(
    buildMissingDocs?: Map<string, () => RoomDocument | null>,
    timeoutMs = 5000
  ): Promise<void> {
    if (!this.repo) return;

    // Convert any scheduled debounced writes into immediate pending writes
    for (const [roomCode, timer] of Array.from(this.debounceTimers.entries())) {
      clearTimeout(timer);
      this.debounceTimers.delete(roomCode);
      this.debounceDelayByRoom.delete(roomCode);
      const builder = buildMissingDocs?.get(roomCode);
      const doc = builder?.();
      if (doc) {
        this.enqueueImmediate(doc, 'shutdown_flush');
      }
    }

    // Clear retry backoff timers so queued writes attempt immediately
    for (const [roomCode, rt] of Array.from(this.retryTimers.entries())) {
      clearTimeout(rt);
      this.retryTimers.delete(roomCode);
      this.kickWorker(roomCode);
    }

    const start = Date.now();
    while ((this.inFlightRooms.size > 0 || this.pendingByRoom.size > 0) && Date.now() - start < timeoutMs) {
      await new Promise((r) => setTimeout(r, 30));
    }
  }
}
