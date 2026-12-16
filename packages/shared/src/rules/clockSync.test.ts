import { ClockSyncTracker } from './clockSync';

describe('ClockSyncTracker', () => {
  test('selects offset from fastest round trip during connect ping burst', () => {
    const tracker = new ClockSyncTracker();

    // True server offset = +2500ms
    // Ping 1: slow (RTT 200ms) with asymmetric jitter (+60ms) -> noisy offset
    tracker.recordSample({
      clientSentAt: 1000,
      clientRecvAt: 1200,
      serverTime: 3660, // midpoint=1100, offset=+2560
    });
    expect(tracker.getBestRttMs()).toBe(200);
    expect(tracker.getOffsetMs()).toBe(2560);

    // Ping 2: fastest (RTT 40ms) -> cleaner offset (+2500)
    tracker.recordSample({
      clientSentAt: 2000,
      clientRecvAt: 2040,
      serverTime: 4520, // midpoint=2020, offset=+2500
    });
    expect(tracker.getBestRttMs()).toBe(40);
    expect(tracker.getOffsetMs()).toBe(2500);

    // Ping 3: slower (RTT 120ms) -> ignored during initial burst
    tracker.recordSample({
      clientSentAt: 3000,
      clientRecvAt: 3120,
      serverTime: 5620,
    });
    expect(tracker.getBestRttMs()).toBe(40);
    expect(tracker.getOffsetMs()).toBe(2500);
    expect(tracker.getServerNow(10_000)).toBe(12_500);
  });

  test('refreshes offset on clean heartbeat while ignoring isolated RTT spikes', () => {
    const tracker = new ClockSyncTracker();

    tracker.recordSample({
      clientSentAt: 1000,
      clientRecvAt: 1040,
      serverTime: 3520, // RTT=40, offset=+2500
    });

    // Spike heartbeat (RTT 300ms > 1.25x & <45s old) -> ignored
    tracker.recordSample({
      clientSentAt: 16_000,
      clientRecvAt: 16_300,
      serverTime: 19_000,
      isHeartbeat: true,
    });
    expect(tracker.getOffsetMs()).toBe(2500);

    // Clean heartbeat within envelope (RTT 45ms <= 40 + 25) -> refreshes offset
    tracker.recordSample({
      clientSentAt: 31_000,
      clientRecvAt: 31_045,
      serverTime: 33_542.5, // midpoint=31022.5, offset=+2520
      isHeartbeat: true,
    });
    expect(tracker.getOffsetMs()).toBe(2520);
  });
});
