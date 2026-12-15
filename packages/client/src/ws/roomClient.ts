import { ClientMessage, ServerMessage, RoomState, AuctionConfig } from '@ipl-mock-auction/shared';
import { isRunningInDiscord } from '../discord/sdk';

export interface RoomClientCallbacks {
  onStateUpdate: (state: RoomState) => void;
  onError?: (message: string) => void;
  onAuctionStarted?: () => void;
  onAuctionCompleted?: (summary: any) => void;
  onRoomDiscarded?: (reason: string) => void;
  onConnected?: () => void;
  onDisconnected?: () => void;
}

export class RoomClient {
  private ws: WebSocket | null = null;
  private roomCode: string;
  private user: { id: string; username: string; avatarUrl?: string };
  private callbacks: RoomClientCallbacks;
  private initialConfig?: Partial<AuctionConfig>;
  private reconnectTimer: any = null;
  private heartbeatTimer: any = null;
  private isExplicitlyClosed = false;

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

    // Inside Discord Activity, connect relative so Discord URL Mapping proxies /api -> backend cleanly.
    // On standalone web (e.g. Vercel frontend + Render backend), use VITE_API_URL if configured.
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

    const wsUrl = `${wsBase}/api/ws?roomCode=${encodeURIComponent(this.roomCode)}&userId=${encodeURIComponent(this.user.id)}`;

    try {
      this.ws = new WebSocket(wsUrl);

      this.ws.onopen = () => {
        console.log(`[WS CLIENT] Connected to room ${this.roomCode}`);

        // 1. Send JOIN_ROOM message immediately on connection with initialConfig
        this.send({
          type: 'JOIN_ROOM',
          roomCode: this.roomCode,
          user: this.user,
          initialConfig: this.initialConfig,
        });

        // 2. Notify onConnected listener
        this.callbacks.onConnected?.();

        // 3. Start heartbeat ping
        this.startHeartbeat();
      };

      this.ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as ServerMessage;
          this.handleServerMessage(msg);
        } catch (e) {
          console.error('[WS CLIENT] Parse error:', e);
        }
      };

      this.ws.onclose = () => {
        console.warn(`[WS CLIENT] Disconnected from room ${this.roomCode}`);
        this.stopHeartbeat();
        this.callbacks.onDisconnected?.();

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

  public updateConfig(config: any) {
    this.send({ type: 'UPDATE_CONFIG', config });
  }

  public placeBid(amountLakhs: number) {
    this.send({ type: 'PLACE_BID', amountLakhs });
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
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  private handleServerMessage(msg: ServerMessage) {
    switch (msg.type) {
      case 'ROOM_STATE_SNAPSHOT':
        this.callbacks.onStateUpdate(msg.state);
        break;

      case 'PARTICIPANT_UPDATE':
        this.callbacks.onStateUpdate({
          participants: msg.participants,
          teamAssignments: msg.teamAssignments,
        } as any);
        break;

      case 'BID_UPDATE':
        this.callbacks.onStateUpdate({
          currentLot: {
            highestBidLakhs: msg.highestBidLakhs,
            highestBidderId: msg.highestBidderId,
            highestBidderTeam: msg.highestBidderTeam,
            highestBidderName: msg.highestBidderName,
            timerRemaining: msg.timerRemaining,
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
          },
        } as any);
        break;

      case 'LOT_UNSOLD':
        this.callbacks.onStateUpdate({
          currentLot: {
            status: 'UNSOLD',
          },
        } as any);
        break;

      case 'BID_REJECTED':
        this.callbacks.onError?.(msg.reason);
        break;

      case 'AUCTION_STARTED':
        this.callbacks.onAuctionStarted?.();
        break;

      case 'AUCTION_COMPLETED':
        this.callbacks.onAuctionCompleted?.(msg.summary);
        break;

      case 'ROOM_DISCARDED':
        this.isExplicitlyClosed = true;
        this.disconnect();
        this.callbacks.onRoomDiscarded?.(msg.reason);
        break;

      case 'ERROR':
        this.callbacks.onError?.(msg.message);
        break;
    }
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      this.send({ type: 'HEARTBEAT' });
    }, 15000);
  }

  private stopHeartbeat() {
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
        console.log('[WS CLIENT] Attempting reconnect...');
        this.connect();
      }
    }, 3000);
  }
}
