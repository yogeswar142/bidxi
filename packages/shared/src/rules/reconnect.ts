const RECONNECT_SCHEDULE_MS = [150, 400, 1000, 2000, 4000, 8000];

/**
 * Computes reconnect retry delay with a fast first retry (150ms) and exponential backoff capped at 8s.
 */
export function computeReconnectDelayMs(attempt: number, jitterRatio = 0): number {
  const idx = Math.max(0, Math.min(RECONNECT_SCHEDULE_MS.length - 1, Math.floor(attempt)));
  const base = RECONNECT_SCHEDULE_MS[idx];
  if (jitterRatio <= 0) return base;
  return Math.round(base * (1 + jitterRatio * 0.25));
}
