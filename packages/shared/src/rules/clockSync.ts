export interface ClockSyncSampleInput {
  clientSentAt: number;
  clientRecvAt: number;
  serverTime: number;
  isHeartbeat?: boolean;
}

/**
 * Tracks client-to-server clock offset (serverNow - localNow) using
 * fastest-RTT selection during initial connect bursts and outlier-guarded
 * refreshes on periodic heartbeats.
 */
export class ClockSyncTracker {
  private bestRttMs = Infinity;
  private clockOffsetMs = 0;
  private lastUpdatedAt = 0;
  private sampleCount = 0;

  public reset(): void {
    this.bestRttMs = Infinity;
    this.clockOffsetMs = 0;
    this.lastUpdatedAt = 0;
    this.sampleCount = 0;
  }

  public recordSample(input: ClockSyncSampleInput): number {
    const rttMs = Math.max(0, input.clientRecvAt - input.clientSentAt);
    const offsetMs = input.serverTime - (input.clientSentAt + rttMs / 2);
    this.sampleCount += 1;

    if (this.sampleCount === 1 || rttMs <= this.bestRttMs) {
      this.bestRttMs = rttMs;
      this.clockOffsetMs = offsetMs;
      this.lastUpdatedAt = input.clientRecvAt;
      return this.clockOffsetMs;
    }

    if (input.isHeartbeat) {
      // Gently relax baseline over long sessions in case network conditions permanently shift,
      // while rejecting isolated RTT spikes (> 1.25x best RTT).
      const ageMs = input.clientRecvAt - this.lastUpdatedAt;
      const withinEnvelope = rttMs <= Math.max(this.bestRttMs * 1.25, this.bestRttMs + 25);
      if (withinEnvelope || (ageMs >= 45_000 && rttMs <= 1500)) {
        this.clockOffsetMs = offsetMs;
        this.lastUpdatedAt = input.clientRecvAt;
        if (rttMs > this.bestRttMs && ageMs >= 45_000) {
          this.bestRttMs = Math.round(this.bestRttMs * 0.7 + rttMs * 0.3);
        }
      }
    }

    return this.clockOffsetMs;
  }

  public getOffsetMs(): number {
    return this.clockOffsetMs;
  }

  public getBestRttMs(): number {
    return this.bestRttMs;
  }

  public getServerNow(localNow = Date.now()): number {
    return localNow + this.clockOffsetMs;
  }
}
