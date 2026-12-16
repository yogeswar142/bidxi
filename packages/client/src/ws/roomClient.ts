import {
  ClientMessage,
  ServerMessage,
  RoomState,
  AuctionConfig,
  ClockSyncTracker,
  hydrateWireRoomState,
  hydrateWireTeamRosters,
} from '@ipl-mock-auction/shared';
import { isRunningInDiscord } from '../discord/sdk';
import { getActiveSessionToken } from '../auth/authClient';
import { recordClientMessageReceive } from '../utils/syncDebug';

export interface RoomClientCallbacks {
  onStateUpdate: (state: RoomState) => void;
  onError?: (message: string, code?: string) => void;
  onAuctionStarted?: () => void;
  onAuctionCompleted?: (summary: any) => void;
  onRoomDiscarded?: (reason: string) => void;
  onConnected?: () => void;
  onDisconnected?: () => void;
}

export function buildApiUrl(path: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  if (isRunningInDiscord) {
    return cleanPath;
  }
  const configured = import.meta.env.VITE_API_URL?.trim().replace(/\/+$/, '');
  return configured ? `${configured}${cleanPath}` : cleanPath;
}

const FATAL_CLOSE_CODES = new Set([4000, 4001, 4003, 4004]);

export class RoomClient {
  private ws: WebSocket | null = null;
  private roomCode: string;
  private user: { id: string; username: string; avatarUrl?: string };
  private callbacks: RoomClientCallbacks;
  private initialConfig?: Partial<AuctionConfig>;
  private reconnectTimer: any = null;
  private heartbeatTimer: any = null;
  private syncBurstTimers: Array<ReturnType<typeof setTimeout>> = [];
  private isExplicitlyClosed = false;
  private currentLotNumber: number | null = null;
  private clockSync = new ClockSyncTracker();
  private hasInitialSync = false;

  public getClockOffsetMs(): number {
    return this.clockSync.getOffsetMs();
  }

  public getServerNow(localNow = Date.now()): number {
    return this.clockSync.getServerNow(localNow);
  }

  constructor(
    roomCode: string,
    user: { id: string; username: string; avatarUrl?: string },
    callbacks: RoomClientCallbacks,
    initialConfig?: Partial<AuctionConfig>
  ) {
    this.roomCode = roomCode.toUpperCase();
    this.user = user;
    this.callbacks = callbacks;
    this.initialConfig = initialConfig;
  }

  public connect() {
    this.isExplicitlyClosed = false;

    const configuredApiUrl = !isRunningInDiscord
      ? import.meta.env.VITE_API_URL?.trim().replace(/\/+$/, '')
      : '';

    let wsBase: string;
    if (configuredApiUrl) {
      wsBase = configuredApiUrl.replace(/^http/i, 'ws');
    } else {
      const isSecure = window.location.protocol === 'https:';
      const wsProto = isSecure ? 'wss:' : 'ws:';
      wsBase = `${wsProto}//${window.location.host}`;
    }

    const wsUrl = `${wsBase}/api/ws?roomCode=${encodeURIComponent(this.roomCode)}`;
    const sessionToken = getActiveSessionToken();

    try {
      this.ws = new WebSocket(wsUrl);

      this.ws.onopen = () => {
        if (!sessionToken) {
          this.isExplicitlyClosed = true;
          this.ws?.close(4001, 'Missing session token');
          this.callbacks.onError?.('Your session expired. Please sign in again.', 'AUTH_REQUIRED');
          return;
        }

        // Security rule: send AUTH with signed token as first frame; NEVER put token in URL
        this.send({
          type: 'AUTH',
          token: sessionToken,
        });
      };

      this.ws.onmessage = (event) => {
        try {
          const receiveAtMs = Date.now();
          const rawStr = typeof event.data === 'string' ? event.data : '';
          const bytes = rawStr ? new TextEncoder().encode(rawStr).length : 0;
          const msg = JSON.parse(event.data) as ServerMessage;
          recordClientMessageReceive({
            type: msg.type,
            bytes,
            receiveAtMs,
            serverTime: msg.serverTime,
            clockOffsetMs: this.getClockOffsetMs(),
            lotNumber:
              msg.type === 'BID_UPDATE'
                ? msg.lotNumber
                : msg.type === 'ROOM_STATE_SNAPSHOT'
                ? msg.state.currentLot?.lotNumber
                : undefined,
          });
          this.handleServerMessage(msg, receiveAtMs);
        } catch (e) {
          console.error('[WS CLIENT] Parse error:', e);
        }
      };

      this.ws.onclose = (event) => {
        console.warn(`[WS CLIENT] Disconnected from room ${this.roomCode} (code=${event.code})`);
        this.stopHeartbeat();
        this.callbacks.onDisconnected?.();

        if (FATAL_CLOSE_CODES.has(event.code)) {
          this.isExplicitlyClosed = true;
          if (event.code === 4004) {
            this.callbacks.onRoomDiscarded?.(event.reason || 'Room not found or has ended.');
          }
          return;
        }

        if (!this.isExplicitlyClosed) {
          this.scheduleReconnect();
        }
      };

      this.ws.onerror = (err) => {
        console.error('[WS CLIENT] WebSocket error:', err);
      };
    } catch (err: any) {
      console.error('[WS CLIENT] Connection setup failed:', err);
      this.scheduleReconnect();
    }
  }

  public send(msg: ClientMessage) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public claimTeam(teamCode: string) {
    this.send({ type: 'CLAIM_TEAM', teamCode });
  }

  public unclaimTeam() {
    this.send({ type: 'UNCLAIM_TEAM' });
  }

  public toggleReady() {
    this.send({ type: 'TOGGLE_READY' });
  }

  public startAuction() {
    this.send({ type: 'START_AUCTION' });
  }

  public pauseAuction() {
    this.send({ type: 'PAUSE_AUCTION' });
  }

  public resumeAuction() {
    this.send({ type: 'RESUME_AUCTION' });
  }

  public advanceLot() {
    this.send({ type: 'ADVANCE_LOT' });
  }

  public resetAuction() {
    this.send({ type: 'RESET_AUCTION' });
  }

  public updateConfig(config: Partial<AuctionConfig>) {
    this.send({ type: 'UPDATE_CONFIG', config });
  }

  public placeBid(amountLakhs: number, lotNumber?: number) {
    this.send({ type: 'PLACE_BID', amountLakhs, lotNumber });
  }

  public voteSkip() {
    this.send({ type: 'VOTE_SKIP' });
  }

  public forceSkipLot() {
    this.send({ type: 'FORCE_SKIP_LOT' });
  }

  public voteNextSet(setCode: string) {
    this.send({ type: 'VOTE_NEXT_SET', setCode });
  }

  public selectNextSet(setCode: string) {
    this.send({ type: 'SELECT_NEXT_SET', setCode });
  }

  public endAuction() {
    this.send({ type: 'END_AUCTION' });
  }

  public leaveRoom() {
    this.send({ type: 'LEAVE_ROOM' });
    this.disconnect();
  }

  public disconnect() {
    this.isExplicitlyClosed = true;
    this.stopHeartbeat();
    this.stopSyncBurst();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close(1000, 'Client disconnect');
      this.ws = null;
    }
  }

  private handleServerMessage(msg: ServerMessage, receiveAtMs = Date.now()) {
    switch (msg.type) {
      case 'AUTH_OK':
        this.clockSync.reset();
        this.hasInitialSync = false;
        this.startSyncBurst();
        this.send({
          type: 'JOIN_ROOM',
          roomCode: this.roomCode,
          user: this.user,
          initialConfig: this.initialConfig,
        });
        this.callbacks.onConnected?.();
        this.startHeartbeat();
        break;

      case 'HEARTBEAT_ACK':
        if (typeof msg.clientSentAt === 'number') {
          this.clockSync.recordSample({
            clientSentAt: msg.clientSentAt,
            clientRecvAt: receiveAtMs,
            serverTime: msg.serverTime,
            isHeartbeat: this.hasInitialSync,
          });
        }
        break;

      case 'ROOM_STATE_SNAPSHOT': {
        const hydrated = hydrateWireRoomState(msg.state) as RoomState;
        this.currentLotNumber = hydrated.currentLot?.lotNumber ?? null;
        this.callbacks.onStateUpdate(hydrated);
        break;
      }

      case 'PARTICIPANT_UPDATE':
        this.callbacks.onStateUpdate({
          participants: msg.participants,
          teamAssignments: msg.teamAssignments,
        } as any);
        break;

      case 'HOST_CHANGED':
        // Followed immediately by snapshot; keep hook ready
        break;

      case 'BID_UPDATE':
        if (this.currentLotNumber && msg.lotNumber && msg.lotNumber !== this.currentLotNumber) {
          return;
        }
        this.callbacks.onStateUpdate({
          currentLot: {
            highestBidLakhs: msg.highestBidLakhs,
            highestBidderId: msg.highestBidderId,
            highestBidderTeam: msg.highestBidderTeam,
            highestBidderName: msg.highestBidderName,
            timerRemaining: msg.timerRemaining,
            lotEndsAt: msg.lotEndsAt,
            skipVotes: msg.skipVotes,
            totalLots: msg.totalLots,
          },
        } as any);
        break;

      case 'SET_VOTING_STATE':
        this.callbacks.onStateUpdate({
          setVotingState: msg.setVotingState,
        } as any);
        break;

      case 'NEXT_SET_QUEUED':
        this.callbacks.onStateUpdate({
          queuedNextSet: msg.setCode,
        } as any);
        break;

      case 'LOT_SOLD':
        this.callbacks.onStateUpdate({
          currentLot: {
            status: 'SOLD',
            highestBidderId: msg.winnerId,
            highestBidLakhs: msg.priceLakhs,
            lotEndsAt: null,
          },
        } as any);
        break;

      case 'LOT_UNSOLD':
        this.callbacks.onStateUpdate({
          currentLot: {
            status: 'UNSOLD',
            lotEndsAt: null,
          },
        } as any);
        break;

      case 'BID_REJECTED':
        this.callbacks.onError?.(msg.reason, msg.code);
        break;

      case 'AUCTION_STARTED':
        this.callbacks.onAuctionStarted?.();
        break;

      case 'AUCTION_COMPLETED':
        this.callbacks.onAuctionCompleted?.(
          msg.summary?.teamRosters
            ? { ...msg.summary, teamRosters: hydrateWireTeamRosters(msg.summary.teamRosters) }
            : msg.summary
        );
        break;

      case 'ROOM_DISCARDED':
        this.isExplicitlyClosed = true;
        this.disconnect();
        this.callbacks.onRoomDiscarded?.(msg.reason);
        break;

      case 'ERROR':
        this.callbacks.onError?.(msg.message, msg.code);
        break;
    }
  }

  private startSyncBurst() {
    this.stopSyncBurst();
    const offsets = [0, 100, 200, 300, 400];
    offsets.forEach((delay, idx) => {
      const t = setTimeout(() => {
        if (idx === offsets.length - 1) {
          this.hasInitialSync = true;
        }
        this.send({ type: 'HEARTBEAT', clientSentAt: Date.now() });
      }, delay);
      this.syncBurstTimers.push(t);
    });
  }

  private stopSyncBurst() {
    for (const t of this.syncBurstTimers) {
      clearTimeout(t);
    }
    this.syncBurstTimers = [];
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      this.send({ type: 'HEARTBEAT', clientSentAt: Date.now() });
    }, 15000);
  }

  private stopHeartbeat() {
    this.stopSyncBurst();
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.isExplicitlyClosed) {
        console.log(`[WS CLIENT] Attempting reconnect to ${this.roomCode}...`);
        this.connect();
      }
    }, 2000);
  }
}
