import { computeReconnectDelayMs } from './reconnect';

describe('computeReconnectDelayMs', () => {
  test('uses fast 150ms first retry and exponential backoff capped at 8s', () => {
    expect(computeReconnectDelayMs(0)).toBe(150);
    expect(computeReconnectDelayMs(1)).toBe(400);
    expect(computeReconnectDelayMs(2)).toBe(1000);
    expect(computeReconnectDelayMs(3)).toBe(2000);
    expect(computeReconnectDelayMs(4)).toBe(4000);
    expect(computeReconnectDelayMs(5)).toBe(8000);
    expect(computeReconnectDelayMs(10)).toBe(8000);
  });
});
