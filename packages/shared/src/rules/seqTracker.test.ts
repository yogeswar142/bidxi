import { RoomSequenceTracker } from './seqTracker';

describe('RoomSequenceTracker', () => {
  test('applies contiguous events, ignores duplicates, and detects gaps for resync', () => {
    const tracker = new RoomSequenceTracker();
    tracker.onSnapshot(5);

    expect(tracker.onEvent(5)).toBe('IGNORE_DUPLICATE');
    expect(tracker.onEvent(4)).toBe('IGNORE_DUPLICATE');
    expect(tracker.onEvent(6)).toBe('APPLY');
    expect(tracker.onEvent(7)).toBe('APPLY');

    // Dropped seq 8 -> seq 9 triggers GAP_DETECTED and blocks further deltas until snapshot
    expect(tracker.onEvent(9)).toBe('GAP_DETECTED');
    expect(tracker.isResyncInFlight()).toBe(true);
    expect(tracker.onEvent(10)).toBe('IGNORE_DUPLICATE');

    // Resync snapshot restores watermark
    tracker.onSnapshot(10);
    expect(tracker.isResyncInFlight()).toBe(false);
    expect(tracker.onEvent(11)).toBe('APPLY');
  });
});
