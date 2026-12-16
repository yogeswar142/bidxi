export interface SyncReceiveEvent {
  type: string;
  bytes: number;
  receiveAtMs: number;
  serverTime?: number;
  clockOffsetMs: number;
  lotNumber?: number;
}

interface PendingPaintMarker {
  type: string;
  receiveAtMs: number;
  serverTime?: number;
  bytes: number;
}

let lastTransitionMarker: PendingPaintMarker | null = null;

export function isSyncDebugEnabled(): boolean {
  try {
    const metaEnv = (import.meta as any)?.env;
    if (metaEnv?.VITE_DEBUG_SYNC === '1' || metaEnv?.VITE_DEBUG_SYNC === 'true') {
      return true;
    }
  } catch {
    // ignore
  }
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('debugSync') === '1') return true;
    return window.localStorage?.getItem('bidxi_debug_sync') === '1';
  } catch {
    return false;
  }
}

export function recordClientMessageReceive(evt: SyncReceiveEvent): void {
  if (
    evt.type === 'ROOM_STATE_SNAPSHOT' ||
    evt.type === 'LOT_SOLD' ||
    evt.type === 'LOT_UNSOLD' ||
    evt.type === 'LOT_STARTED' ||
    evt.type === 'BID_UPDATE' ||
    evt.type === 'SET_VOTING_STATE'
  ) {
    lastTransitionMarker = {
      type: evt.type,
      receiveAtMs: evt.receiveAtMs,
      serverTime: evt.serverTime,
      bytes: evt.bytes,
    };
  }

  if (!isSyncDebugEnabled()) return;

  const correctedRecvMs = evt.receiveAtMs + evt.clockOffsetMs;
  const transitMs = evt.serverTime !== undefined ? Math.round(correctedRecvMs - evt.serverTime) : null;
  console.log(
    `[SYNC_TIMING][CLIENT_RECV] type=${evt.type} bytes=${evt.bytes} recvAt=${evt.receiveAtMs}` +
      (evt.serverTime !== undefined ? ` serverTime=${evt.serverTime} transitMs=${transitMs}` : '') +
      ` offsetMs=${Math.round(evt.clockOffsetMs)}` +
      (evt.lotNumber !== undefined ? ` lot=${evt.lotNumber}` : '')
  );
}

export function logClientPaintTiming(params: {
  lotNumber: number;
  playerId: string;
  status: string;
  clockOffsetMs: number;
}): void {
  if (!isSyncDebugEnabled()) return;
  const marker = lastTransitionMarker;
  const clockOffsetMs = params.clockOffsetMs;

  if (typeof requestAnimationFrame !== 'function') return;
  requestAnimationFrame(() => {
    const paintAtMs = Date.now();
    const correctedPaintMs = paintAtMs + clockOffsetMs;
    const recvToPaintMs = marker ? paintAtMs - marker.receiveAtMs : null;
    const serverToPaintMs =
      marker?.serverTime !== undefined ? Math.round(correctedPaintMs - marker.serverTime) : null;
    console.log(
      `[SYNC_TIMING][CLIENT_PAINT] lot=${params.lotNumber} player=${params.playerId} status=${params.status}` +
        ` paintAt=${paintAtMs} offsetMs=${Math.round(clockOffsetMs)}` +
        (marker ? ` trigger=${marker.type} bytes=${marker.bytes} recvToPaintMs=${recvToPaintMs}` : '') +
        (serverToPaintMs !== null ? ` serverToPaintMs=${serverToPaintMs}` : '')
    );
  });
}
