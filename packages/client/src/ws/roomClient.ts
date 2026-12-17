import {
  ClientMessage,
  ServerMessage,
  RoomState,
  AuctionConfig,
  BattingTactic,
  BowlingPlacement,
  MatchTossDecision,
  ClockSyncTracker,
  RoomSequenceTracker,
  applyRoomServerEvent,
  computeReconnectDelayMs,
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
  onTournamentStarted?: () => void;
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
  private localState: RoomState | null = null;
  private seqTracker = new RoomSequenceTracker();
  private resyncTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;

  public getClockOffsetMs(): number {
    return this.clockSync.getOffsetMs();
  }

  public getServerNow(localNow = Date.now()): number {
    return this.clockSync.getServerNow(localNow);
  }

  public isConnected(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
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
    this.seqTracker.reset();
    if (this.resyncTimer) {
      clearTimeout(this.resyncTimer);
      this.resyncTimer = null;
    }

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
              msg.type === 'BID_UPDATE' || msg.type === 'LOT_STARTED' || msg.type === 'LOT_SOLD' || msg.type === 'LOT_UNSOLD'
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

  public voteUnsoldRedo(choice: 'YES' | 'NO') {
    this.send({ type: 'VOTE_UNSOLD_REDO', choice });
  }

  public triggerUnsoldVoting() {
    this.send({ type: 'TRIGGER_UNSOLD_VOTING' });
  }

  public selectNextSet(setCode: string) {
    this.send({ type: 'SELECT_NEXT_SET', setCode });
  }

  public endAuction() {
    this.send({ type: 'END_AUCTION' });
  }

  public startTournament() {
    this.send({ type: 'START_TOURNAMENT' });
  }

  public submitMatchXI(matchId: string, turnId: number, playerIds: string[]) {
    this.send({ type: 'SUBMIT_MATCH_XI', matchId, turnId, playerIds });
  }

  public submitTossDecision(matchId: string, turnId: number, decision: MatchTossDecision) {
    this.send({ type: 'SUBMIT_TOSS_DECISION', matchId, turnId, decision });
  }

  public submitBattingTactic(matchId: string, turnId: number, tactic: BattingTactic, nextBatterId?: string) {
    this.send({ type: 'SUBMIT_BATTING_TACTIC', matchId, turnId, tactic, ...(nextBatterId ? { nextBatterId } : {}) });
  }

  public submitBowlingPlan(matchId: string, turnId: number, bowlerId: string, placement: BowlingPlacement) {
    this.send({ type: 'SUBMIT_BOWLING_PLAN', matchId, turnId, bowlerId, placement });
  }

  public submitNextBatter(matchId: string, turnId: number, playerId: string) {
    this.send({ type: 'SUBMIT_NEXT_BATTER', matchId, turnId, playerId });
  }

  public autoPlayMatch(matchId: string, decline = false) {
    this.send({ type: 'AUTO_PLAY_MATCH', matchId, ...(decline ? { decline: true } : {}) });
  }

  public pauseTournament() {
    this.send({ type: 'PAUSE_TOURNAMENT' });
  }

  public resumeTournament() {
    this.send({ type: 'RESUME_TOURNAMENT' });
  }

  public leaveRoom() {
    this.send({ type: 'LEAVE_ROOM' });
    this.disconnect();
  }

  public disconnect() {
    this.isExplicitlyClosed = true;
    this.reconnectAttempt = 0;
    this.stopHeartbeat();
    this.stopSyncBurst();
    if (this.resyncTimer) {
      clearTimeout(this.resyncTimer);
      this.resyncTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close(1000, 'Client disconnect');
      this.ws = null;
    }
  }

  private triggerResync() {
    this.send({ type: 'REQUEST_RESYNC' });
    if (this.resyncTimer) clearTimeout(this.resyncTimer);
    this.resyncTimer = setTimeout(() => {
      this.resyncTimer = null;
      this.seqTracker.clearResyncPending();
    }, 2000);
  }

  private handleServerMessage(msg: ServerMessage, receiveAtMs = Date.now()) {
    const msgSeq = typeof (msg as any).seq === 'number' ? ((msg as any).seq as number) : undefined;

    if (msg.type === 'ROOM_STATE_SNAPSHOT') {
      this.seqTracker.onSnapshot(msgSeq);
      if (this.resyncTimer) {
        clearTimeout(this.resyncTimer);
        this.resyncTimer = null;
      }
    } else if (msgSeq !== undefined) {
      const outcome = this.seqTracker.onEvent(msgSeq);
      if (outcome === 'IGNORE_DUPLICATE') {
        return;
      }
      if (outcome === 'GAP_DETECTED') {
        this.triggerResync();
        return;
      }
    }

    switch (msg.type) {
      case 'AUTH_OK':
        this.reconnectAttempt = 0;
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

      case 'ROOM_STATE_SNAPSHOT':
      case 'PARTICIPANT_UPDATE':
      case 'TEAM_CLAIMED':
      case 'TEAM_UNCLAIMED':
      case 'HOST_CHANGED':
      case 'SET_VOTING_STATE':
      case 'UNSOLD_VOTING_STATE':
      case 'NEXT_SET_QUEUED':
      case 'LOT_STARTED':
      case 'LOT_SOLD':
      case 'LOT_UNSOLD':
      case 'TEAM_XI_WARNING':
      case 'TOURNAMENT_ROUND_STARTED':
      case 'MATCH_XI_LOCKED':
      case 'MATCH_TOSS_READY':
      case 'MATCH_STARTED':
      case 'MATCH_TURN_LOCKED':
      case 'MATCH_OVER_RESULT':
      case 'MATCH_AUTO_PLAY_VOTED':
      case 'TOURNAMENT_MATCH_COMPLETED':
      case 'TOURNAMENT_COMPLETED':
      case 'TOURNAMENT_PAUSED':
      case 'TOURNAMENT_RESUMED': {
        this.localState = applyRoomServerEvent(this.localState, msg);
        if (this.localState) {
          this.currentLotNumber = this.localState.currentLot?.lotNumber ?? null;
          this.callbacks.onStateUpdate(this.localState);
        }
        break;
      }

      case 'TOURNAMENT_STARTED':
        this.localState = applyRoomServerEvent(this.localState, msg);
        if (this.localState) {
          this.callbacks.onStateUpdate(this.localState);
        }
        this.callbacks.onTournamentStarted?.();
        break;

      case 'BID_UPDATE':
        if (this.currentLotNumber && msg.lotNumber && msg.lotNumber !== this.currentLotNumber) {
          return;
        }
        this.localState = applyRoomServerEvent(this.localState, msg);
        if (this.localState) {
          this.callbacks.onStateUpdate(this.localState);
        }
        break;

      case 'BID_REJECTED':
        this.callbacks.onError?.(msg.reason, msg.code);
        break;

      case 'AUCTION_STARTED':
        this.localState = applyRoomServerEvent(this.localState, msg);
        if (this.localState) {
          this.callbacks.onStateUpdate(this.localState);
        }
        this.callbacks.onAuctionStarted?.();
        break;

      case 'AUCTION_COMPLETED':
        this.localState = applyRoomServerEvent(this.localState, msg);
        if (this.localState) {
          this.callbacks.onStateUpdate(this.localState);
        }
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
    const delayMs = computeReconnectDelayMs(this.reconnectAttempt, Math.random());
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.isExplicitlyClosed) {
        console.log(`[WS CLIENT] Attempting reconnect to ${this.roomCode} (attempt ${this.reconnectAttempt}, delay ${delayMs}ms)...`);
        this.connect();
      }
    }, delayMs);
  }
}
