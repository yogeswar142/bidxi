export type SeqCheckOutcome = 'APPLY' | 'IGNORE_DUPLICATE' | 'GAP_DETECTED';

/**
 * Tracks monotonic room broadcast sequence numbers (`seq`).
 * Snapshots reset the expected watermark; gaps trigger a resync request.
 */
export class RoomSequenceTracker {
  private lastSeq: number | null = null;
  private resyncInFlight = false;

  public reset(): void {
    this.lastSeq = null;
    this.resyncInFlight = false;
  }

  public isResyncInFlight(): boolean {
    return this.resyncInFlight;
  }

  public clearResyncPending(): void {
    this.resyncInFlight = false;
  }

  public onSnapshot(seq?: number): void {
    this.lastSeq = typeof seq === 'number' ? seq : null;
    this.resyncInFlight = false;
  }

  public onEvent(seq?: number): SeqCheckOutcome {
    if (typeof seq !== 'number') {
      return 'APPLY';
    }
    if (this.resyncInFlight) {
      return 'IGNORE_DUPLICATE';
    }
    if (this.lastSeq !== null) {
      if (seq <= this.lastSeq) {
        return 'IGNORE_DUPLICATE';
      }
      if (seq > this.lastSeq + 1) {
        this.resyncInFlight = true;
        return 'GAP_DETECTED';
      }
    }
    this.lastSeq = seq;
    return 'APPLY';
  }
}
