import {
  RoomState,
  Participant,
  AuctionConfig,
  ClientMessage,
  ServerMessage,
  TeamRoster,
  CANONICAL_PLAYERS,
  Player,
  buildAuctionLotSequence,
  AUCTION_SET_MAP,
} from '@ipl-mock-auction/shared';
import { sendAuctionSummaryDMs } from '../discord/dmService.js';

export interface RoomConnection {
  userId: string;
  send: (msg: ServerMessage) => void;
}

const IPL_TEAMS = ['CSK', 'MI', 'RCB', 'KKR', 'RR', 'SRH', 'GT', 'LSG', 'DC', 'PK'];

export class MemoryRoom {
  public state: RoomState;
  private connections: Map<string, RoomConnection> = new Map();
  private timerInterval: any = null;
  private lotTransitionTimeout: any = null;
  private setVotingTimerInterval: any = null;
  private auctionLots: Player[] = [];

  constructor(roomId: string, roomCode: string, hostId: string, config?: Partial<AuctionConfig>) {
    const purseCr = config?.startingPurseCr ?? 100;
    const initialRosters: Record<string, TeamRoster> = {};
    for (const code of IPL_TEAMS) {
      initialRosters[code] = {
        teamCode: code,
        purseRemainingLakhs: purseCr * 100, // 100 Cr = 10,000 Lakhs
        players: [],
      };
    }

    this.state = {
      roomId,
      roomCode,
      phase: 'LOBBY',
      hostId,
      config: {
        startingPurseCr: purseCr,
        bidTimerSeconds: 15,
        minSquadSize: 18,
        maxSquadSize: 25,
        maxOverseas: 8,
        bidIncrementLakhs: 20,
        ...config,
      },
      participants: {},
      teamAssignments: {},
      teamRosters: initialRosters,
      currentLotIndex: 0,
      soldLog: [],
    };
  }

  public addConnection(userId: string, conn: RoomConnection) {
    this.connections.set(userId, conn);
    if (this.state.participants[userId]) {
      this.state.participants[userId].connected = true;
      this.broadcastParticipantUpdate();
    }
  }

  public removeConnection(userId: string) {
    this.connections.delete(userId);

    // If in LOBBY phase and the HOST disconnects/leaves, discard the room for all players
    if (this.state.phase === 'LOBBY' && this.state.hostId === userId) {
      console.log(`[ROOM] Host ${userId} left lobby. Discarding room ${this.state.roomCode}`);
      this.discardRoom('Host left the lobby before auction started');
      return;
    }

    // If non-host leaves in lobby, free their claimed team & remove participant
    if (this.state.phase === 'LOBBY') {
      const participant = this.state.participants[userId];
      if (participant && participant.teamCode) {
        delete this.state.teamAssignments[participant.teamCode];
      }
      delete this.state.participants[userId];
      this.broadcastParticipantUpdate();
      return;
    }

    // In AUCTION phase, just mark disconnected so they can reconnect!
    if (this.state.participants[userId]) {
      this.state.participants[userId].connected = false;
      this.broadcastParticipantUpdate();
    }
  }

  public discardRoom(reason: string) {
    this.broadcast({
      type: 'ROOM_DISCARDED',
      reason,
    });
    // Terminate any timers
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    if (this.lotTransitionTimeout) {
      clearTimeout(this.lotTransitionTimeout);
      this.lotTransitionTimeout = null;
    }
    if (this.setVotingTimerInterval) {
      clearInterval(this.setVotingTimerInterval);
      this.setVotingTimerInterval = null;
    }
    // Delete room from RoomManager
    RoomManager.getInstance().deleteRoom(this.state.roomCode);
  }

  public handleMessage(userId: string, msg: ClientMessage) {
    switch (msg.type) {
      case 'LEAVE_ROOM': {
        this.removeConnection(userId);
        break;
      }
      case 'JOIN_ROOM': {
        const isHost = this.state.hostId === msg.user.id || Object.keys(this.state.participants).length === 0;
        if (isHost && !this.state.hostId) {
          this.state.hostId = msg.user.id;
        }

        // Apply initialConfig immediately if provided by host on joining lobby
        if (isHost && msg.initialConfig && this.state.phase === 'LOBBY') {
          this.state.config = { ...this.state.config, ...msg.initialConfig };
          if (msg.initialConfig.startingPurseCr !== undefined) {
            const purseLakhs = msg.initialConfig.startingPurseCr * 100;
            for (const teamCode of Object.keys(this.state.teamRosters)) {
              this.state.teamRosters[teamCode].purseRemainingLakhs = purseLakhs;
            }
          }
        }

        const existing = this.state.participants[msg.user.id];
        this.state.participants[msg.user.id] = {
          userId: msg.user.id,
          username: msg.user.username,
          avatarUrl: msg.user.avatarUrl,
          teamCode: existing ? existing.teamCode : null,
          teamName: existing ? existing.teamName : null,
          isHost,
          isReady: existing ? existing.isReady : isHost,
          connected: true,
        };

        // Send full snapshot to joining user
        this.sendToUser(msg.user.id, {
          type: 'ROOM_STATE_SNAPSHOT',
          state: this.state,
        });

        // Broadcast roster update to everyone else
        this.broadcastParticipantUpdate();
        break;
      }

      case 'CLAIM_TEAM': {
        const participant = this.state.participants[userId];
        if (!participant) return;

        const currentOwner = this.state.teamAssignments[msg.teamCode];
        if (currentOwner && currentOwner !== userId) {
          this.sendToUser(userId, {
            type: 'ERROR',
            message: `${msg.teamCode} is already claimed by another manager.`,
          });
          return;
        }

        // Release previously held team if any
        if (participant.teamCode && participant.teamCode !== msg.teamCode) {
          delete this.state.teamAssignments[participant.teamCode];
        }

        participant.teamCode = msg.teamCode;
        participant.teamName = msg.teamCode;
        this.state.teamAssignments[msg.teamCode] = userId;

        this.broadcast({
          type: 'TEAM_CLAIMED',
          teamCode: msg.teamCode,
          userId,
        });

        this.broadcastParticipantUpdate();
        break;
      }

      case 'UNCLAIM_TEAM': {
        const participant = this.state.participants[userId];
        if (!participant || !participant.teamCode) return;

        const oldTeam = participant.teamCode;
        delete this.state.teamAssignments[oldTeam];
        participant.teamCode = null;
        participant.teamName = null;

        this.broadcast({
          type: 'TEAM_UNCLAIMED',
          teamCode: oldTeam,
        });

        this.broadcastParticipantUpdate();
        break;
      }

      case 'TOGGLE_READY': {
        const participant = this.state.participants[userId];
        if (!participant) return;
        participant.isReady = !participant.isReady;
        this.broadcastParticipantUpdate();
        break;
      }

      case 'START_AUCTION': {
        if (this.state.hostId !== userId) {
          this.sendToUser(userId, {
            type: 'ERROR',
            message: 'Only the room host can start the auction.',
          });
          return;
        }

        // Authoritative guard: ignore if auction has already started or finished!
        if (this.state.phase === 'AUCTION') {
          console.warn(`[ROOM ${this.state.roomCode}] Auction already in progress. Ignoring duplicate start.`);
          return;
        }
        if (this.state.phase === 'COMPLETED') {
          console.warn(`[ROOM ${this.state.roomCode}] Auction already completed. Ignoring duplicate start.`);
          return;
        }

        this.startAuction();
        break;
      }

      case 'PLACE_BID': {
        this.handlePlaceBid(userId, msg.amountLakhs);
        break;
      }

      case 'VOTE_SKIP': {
        this.handleVoteSkip(userId);
        break;
      }

      case 'FORCE_SKIP_LOT': {
        if (this.state.hostId !== userId && Object.keys(this.state.participants).length > 1) {
          this.sendToUser(userId, {
            type: 'ERROR',
            message: 'Only the auction host can force advance the lot.',
          });
          return;
        }
        if (!this.state.currentLot || this.state.currentLot.status !== 'BIDDING') {
          return;
        }
        console.log(`[ROOM ${this.state.roomCode}] Host force-advanced lot #${this.state.currentLot.lotNumber}`);
        if (this.timerInterval) {
          clearInterval(this.timerInterval);
          this.timerInterval = null;
        }
        this.finalizeLot(true);
        break;
      }

      case 'VOTE_NEXT_SET': {
        this.handleVoteNextSet(userId, msg.setCode);
        break;
      }

      case 'SELECT_NEXT_SET': {
        if (this.state.hostId !== userId && Object.keys(this.state.participants).length > 1) {
          this.sendToUser(userId, {
            type: 'ERROR',
            message: 'Only the auction host can queue the next set.',
          });
          return;
        }
        this.state.queuedNextSet = msg.setCode;
        console.log(`[ROOM ${this.state.roomCode}] Host queued next set: ${msg.setCode}`);
        this.broadcast({
          type: 'NEXT_SET_QUEUED',
          setCode: msg.setCode,
        });
        this.broadcastStateSnapshot();
        break;
      }

      case 'UPDATE_CONFIG': {
        if (!this.state.hostId || Object.keys(this.state.participants).length <= 1) {
          this.state.hostId = userId;
        }
        if (this.state.hostId !== userId) return;
        this.state.config = { ...this.state.config, ...msg.config };
        if (msg.config.startingPurseCr !== undefined && this.state.phase === 'LOBBY') {
          const purseLakhs = msg.config.startingPurseCr * 100;
          for (const teamCode of Object.keys(this.state.teamRosters)) {
            this.state.teamRosters[teamCode].purseRemainingLakhs = purseLakhs;
          }
        }
        this.broadcast({
          type: 'ROOM_STATE_SNAPSHOT',
          state: this.state,
        });
        break;
      }

      case 'END_AUCTION': {
        if (this.state.hostId !== userId) {
          this.sendToUser(userId, {
            type: 'ERROR',
            message: 'Only the room host can end or close the auction.',
          });
          return;
        }
        console.log(`[ROOM] Host ${userId} ended the auction for room ${this.state.roomCode}`);
        this.endAuction();
        break;
      }

      case 'HEARTBEAT': {
        break;
      }
    }
  }

  // --- Real Server Authoritative Auction Engine ---

  public endAuction() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    if (this.lotTransitionTimeout) {
      clearTimeout(this.lotTransitionTimeout);
      this.lotTransitionTimeout = null;
    }
    if (this.setVotingTimerInterval) {
      clearInterval(this.setVotingTimerInterval);
      this.setVotingTimerInterval = null;
    }

    this.state.phase = 'COMPLETED';

    const summary = {
      totalPlayersSold: this.state.soldLog.filter((s) => s.status === 'SOLD').length,
      teamRosters: this.state.teamRosters,
      participants: this.state.participants,
    };

    this.broadcast({
      type: 'AUCTION_COMPLETED',
      summary,
    });

    this.broadcastStateSnapshot();

    // Dispatch squad summary DMs to all managers via Discord REST API
    sendAuctionSummaryDMs(this.state).catch((err) => {
      console.error('[ROOM] Error dispatching squad summary DMs:', err);
    });
  }

  private startAuction() {
    this.state.phase = 'AUCTION';
    this.state.currentLotIndex = 0;

    // In Fast Auction Mode (5-player squad target or <=60 Cr purse),
    // use the rapid blitz interleaving across all core roles (M1 -> BAT1 -> AR1 -> WK1 -> FAST1 -> SPIN1)
    const isFastMode = (this.state.config.maxSquadSize || 18) <= 5 || (this.state.config.startingPurseCr || 100) <= 60;
    this.auctionLots = buildAuctionLotSequence(CANONICAL_PLAYERS, {
      seed: this.state.roomCode,
      isFastMode,
    });
    console.log(`[ROOM ${this.state.roomCode}] Auction started in ${isFastMode ? '⚡ FAST BLITZ' : '🏏 STANDARD'} mode with ${this.auctionLots.length} player lots.`);

    this.broadcast({
      type: 'AUCTION_STARTED',
    });

    this.startLot(0);
  }

  private startLot(index: number) {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    if (this.lotTransitionTimeout) {
      clearTimeout(this.lotTransitionTimeout);
      this.lotTransitionTimeout = null;
    }

    if (this.auctionLots.length === 0) {
      const isFastMode = (this.state.config.maxSquadSize || 18) <= 5 || (this.state.config.startingPurseCr || 100) <= 60;
      this.auctionLots = buildAuctionLotSequence(CANONICAL_PLAYERS, {
        seed: this.state.roomCode,
        isFastMode,
      });
    }

    if (index >= this.auctionLots.length) {
      this.endAuction();
      return;
    }

    const player = this.auctionLots[index];
    const currentSetCode = player.auctionSet || 'ACCEL';

    // Authoritative calculation of lot index in current set and total lots in set
    const setLots = this.auctionLots.filter((p) => (p.auctionSet || 'ACCEL') === currentSetCode);
    const setIndex = this.auctionLots.slice(0, index + 1).filter((p) => (p.auctionSet || 'ACCEL') === currentSetCode).length;

    // Remaining upcoming sets starting from next lot onwards
    const upcomingSets = Array.from(
      new Set(
        this.auctionLots
          .slice(index + 1)
          .map((p) => p.auctionSet || 'ACCEL')
          .filter((s) => s !== currentSetCode)
      )
    );

    this.state.currentLotIndex = index;
    this.state.upcomingSets = upcomingSets;
    this.state.currentLot = {
      player,
      lotNumber: index + 1,
      totalLots: this.auctionLots.length,
      lotIndexInSet: Math.max(1, setIndex),
      totalLotsInSet: Math.max(1, setLots.length),
      highestBidLakhs: player.auction.basePriceLakhs,
      highestBidderId: null,
      highestBidderTeam: null,
      highestBidderName: null,
      timerRemaining: this.state.config.bidTimerSeconds,
      status: 'BIDDING',
      skipVotes: [],
    };

    this.broadcastStateSnapshot();
    this.startCountdown();
  }

  private startCountdown() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
    }

    this.timerInterval = setInterval(() => {
      if (!this.state.currentLot || this.state.currentLot.status !== 'BIDDING') {
        clearInterval(this.timerInterval);
        return;
      }

      this.state.currentLot.timerRemaining -= 1;

      if (this.state.currentLot.timerRemaining <= 0) {
        clearInterval(this.timerInterval);
        this.timerInterval = null;
        this.finalizeLot();
      } else {
        // Send lightweight timer/bid tick
        this.broadcast({
          type: 'BID_UPDATE',
          lotNumber: this.state.currentLot.lotNumber,
          totalLots: this.auctionLots.length,
          highestBidLakhs: this.state.currentLot.highestBidLakhs,
          highestBidderId: this.state.currentLot.highestBidderId || '',
          highestBidderTeam: this.state.currentLot.highestBidderTeam,
          highestBidderName: this.state.currentLot.highestBidderName,
          timerRemaining: this.state.currentLot.timerRemaining,
          skipVotes: this.state.currentLot.skipVotes,
        });
      }
    }, 1000);
  }

  private handleVoteSkip(userId: string) {
    if (!this.state.currentLot || this.state.currentLot.status !== 'BIDDING') {
      return;
    }

    const participant = this.state.participants[userId];
    if (!participant) return;

    const activeClaimed = Object.values(this.state.participants).filter(
      (p) => p.connected && p.teamCode
    );
    const pool = activeClaimed.length > 0
      ? activeClaimed
      : Object.values(this.state.participants).filter((p) => p.connected);

    // If testing alone (or no other active counter-bidders in room) and user holds highest bid:
    // Drop the hammer immediately and award the lot!
    if (this.state.currentLot.highestBidderId === userId) {
      const others = pool.filter((p) => p.userId !== userId);
      if (others.length === 0) {
        console.log(`[ROOM ${this.state.roomCode}] Single bidder ${userId} requested instant hammer. SOLD immediately!`);
        if (this.timerInterval) {
          clearInterval(this.timerInterval);
          this.timerInterval = null;
        }
        this.finalizeLot(true);
        return;
      }

      this.sendToUser(userId, {
        type: 'ERROR',
        message: 'You currently hold the highest bid. Waiting for other managers to pass or outbid.',
      });
      return;
    }

    this.state.currentLot.skipVotes = this.state.currentLot.skipVotes || [];
    if (!this.state.currentLot.skipVotes.includes(userId)) {
      this.state.currentLot.skipVotes.push(userId);
    }

    // Case 1: No active bid placed on player yet
    if (!this.state.currentLot.highestBidderId) {
      const allSkipped = pool.length === 0 || pool.every((p) => this.state.currentLot!.skipVotes!.includes(p.userId));
      if (allSkipped) {
        console.log(`[ROOM ${this.state.roomCode}] All participants skipped lot #${this.state.currentLot.lotNumber}. Marking UNSOLD immediately.`);
        if (this.timerInterval) {
          clearInterval(this.timerInterval);
          this.timerInterval = null;
        }
        this.finalizeLot(true);
        return;
      }
    } else {
      // Case 2: One player has placed a bid, and all other participants skipped
      const others = pool.filter((p) => p.userId !== this.state.currentLot!.highestBidderId);
      const allOthersSkipped = others.length === 0 || others.every((p) => this.state.currentLot!.skipVotes!.includes(p.userId));
      if (allOthersSkipped) {
        console.log(`[ROOM ${this.state.roomCode}] All other participants skipped lot #${this.state.currentLot.lotNumber}. Instant SOLD to ${this.state.currentLot.highestBidderName}!`);
        if (this.timerInterval) {
          clearInterval(this.timerInterval);
          this.timerInterval = null;
        }
        this.finalizeLot(true);
        return;
      }
    }

    // Broadcast updated skip votes to all clients
    this.broadcast({
      type: 'BID_UPDATE',
      lotNumber: this.state.currentLot.lotNumber,
      highestBidLakhs: this.state.currentLot.highestBidLakhs,
      highestBidderId: this.state.currentLot.highestBidderId || '',
      highestBidderTeam: this.state.currentLot.highestBidderTeam,
      highestBidderName: this.state.currentLot.highestBidderName,
      timerRemaining: this.state.currentLot.timerRemaining,
      skipVotes: this.state.currentLot.skipVotes,
    });
    this.broadcastStateSnapshot();
  }

  private handlePlaceBid(userId: string, bidAmountLakhs: number) {
    if (!this.state.currentLot || this.state.currentLot.status !== 'BIDDING') {
      this.sendToUser(userId, { type: 'BID_REJECTED', reason: 'No active bidding lot' });
      return;
    }

    const participant = this.state.participants[userId];
    if (!participant || !participant.teamCode) {
      this.sendToUser(userId, { type: 'BID_REJECTED', reason: 'You must select a team in the lobby to bid' });
      return;
    }

    const team = participant.teamCode;
    const roster = this.state.teamRosters[team];

    // Cannot outbid yourself
    if (this.state.currentLot.highestBidderId === userId) {
      this.sendToUser(userId, { type: 'BID_REJECTED', reason: 'You already hold the highest bid' });
      return;
    }

    // Must be higher than current highest bid
    if (bidAmountLakhs <= this.state.currentLot.highestBidLakhs && this.state.currentLot.highestBidderId !== null) {
      this.sendToUser(userId, { type: 'BID_REJECTED', reason: 'Bid must be higher than current highest bid' });
      return;
    }

    // Validate Purse
    if (roster.purseRemainingLakhs < bidAmountLakhs) {
      this.sendToUser(userId, {
        type: 'BID_REJECTED',
        reason: `Insufficient purse! Remaining: ₹${(roster.purseRemainingLakhs / 100).toFixed(2)} Cr`,
      });
      return;
    }

    // Validate Squad Size Limit (e.g. 5 in Fast Mode)
    const targetSquadSize = this.state.config.maxSquadSize || this.state.config.minSquadSize || 25;
    if (roster.players.length >= targetSquadSize) {
      this.sendToUser(userId, {
        type: 'BID_REJECTED',
        reason: `Squad limit reached (${targetSquadSize} players maximum)`,
      });
      return;
    }

    // Validate Overseas Limit
    const isOverseas = this.state.currentLot.player.isOverseas;
    const currentOverseasCount = roster.players.filter((p) => p.player.isOverseas).length;
    if (isOverseas && currentOverseasCount >= this.state.config.maxOverseas) {
      this.sendToUser(userId, {
        type: 'BID_REJECTED',
        reason: `Max overseas players reached (${this.state.config.maxOverseas})`,
      });
      return;
    }

    // Valid Bid Accepted! Update lot and reset timer
    this.state.currentLot.highestBidLakhs = bidAmountLakhs;
    this.state.currentLot.highestBidderId = userId;
    this.state.currentLot.highestBidderTeam = team;
    this.state.currentLot.highestBidderName = participant.username;
    this.state.currentLot.skipVotes = []; // Reset skip votes on each new bid

    // Reset timer on counter-bid: in fast mode (<=6s timer), reset to exact configured timer; otherwise max(12, config)
    this.state.currentLot.timerRemaining = this.state.config.bidTimerSeconds <= 6
      ? this.state.config.bidTimerSeconds
      : Math.max(12, this.state.config.bidTimerSeconds);

    this.broadcast({
      type: 'BID_UPDATE',
      lotNumber: this.state.currentLot.lotNumber,
      highestBidLakhs: this.state.currentLot.highestBidLakhs,
      highestBidderId: userId,
      highestBidderTeam: team,
      highestBidderName: participant.username,
      timerRemaining: this.state.currentLot.timerRemaining,
      skipVotes: [],
    });
  }

  private finalizeLot(fastTransition = false) {
    if (!this.state.currentLot) return;

    const lot = this.state.currentLot;
    const player = lot.player;

    if (lot.highestBidderId && lot.highestBidderTeam) {
      // SOLD!
      lot.status = 'SOLD';
      const roster = this.state.teamRosters[lot.highestBidderTeam];
      roster.purseRemainingLakhs -= lot.highestBidLakhs;
      roster.players.push({
        player,
        priceLakhs: lot.highestBidLakhs,
      });

      this.state.soldLog.push({
        player,
        teamCode: lot.highestBidderTeam,
        priceLakhs: lot.highestBidLakhs,
        status: 'SOLD',
      });

      this.broadcast({
        type: 'LOT_SOLD',
        player,
        winnerId: lot.highestBidderId,
        priceLakhs: lot.highestBidLakhs,
      });
    } else {
      // UNSOLD!
      lot.status = 'UNSOLD';
      this.state.soldLog.push({
        player,
        teamCode: null,
        priceLakhs: lot.highestBidLakhs,
        status: 'UNSOLD',
      });

      this.broadcast({
        type: 'LOT_UNSOLD',
        player,
      });
    }

    this.broadcastStateSnapshot();

    // Check if all claimed teams have completed their squad target (e.g. 5 in Fast Mode)
    const claimedTeams = Object.keys(this.state.teamAssignments);
    const targetSize = this.state.config.maxSquadSize || this.state.config.minSquadSize || 25;
    const allTeamsFull =
      claimedTeams.length > 0 &&
      claimedTeams.every((teamCode) => {
        const r = this.state.teamRosters[teamCode];
        return r && r.players.length >= targetSize;
      });

    if (allTeamsFull) {
      console.log(`[ROOM ${this.state.roomCode}] All claimed teams have filled their squads (${targetSize} players). Concluding auction!`);
      this.lotTransitionTimeout = setTimeout(() => {
        this.endAuction();
      }, fastTransition ? 1200 : 3000);
      return;
    }

    const nextLotIndex = this.state.currentLotIndex + 1;
    if (nextLotIndex >= this.auctionLots.length) {
      this.lotTransitionTimeout = setTimeout(() => {
        this.endAuction();
      }, fastTransition ? 1200 : 3000);
      return;
    }

    const celebrationMs = fastTransition
      ? (this.state.config.bidTimerSeconds <= 6 ? 900 : 1200)
      : (this.state.config.bidTimerSeconds <= 6 ? 2000 : 3500);

    // Check if the current set has completed!
    const currentSet = lot.player.auctionSet;
    const nextPlayer = this.auctionLots[nextLotIndex];
    const nextSet = nextPlayer?.auctionSet;

    // Remaining sets from next lot onwards
    const remainingSets: string[] = Array.from(
      new Set(
        this.auctionLots
          .slice(nextLotIndex)
          .map((p) => p.auctionSet)
          .filter((s): s is string => typeof s === 'string' && s.length > 0)
      )
    );

    // If host has queued a specific next set, reorder lots to bring that set forward immediately!
    if (this.state.queuedNextSet && currentSet && nextSet && currentSet !== nextSet) {
      const selectedSet = this.state.queuedNextSet;
      this.state.queuedNextSet = null;

      const setPlayers = this.auctionLots.slice(nextLotIndex).filter((p) => p.auctionSet === selectedSet);
      const otherPlayers = this.auctionLots.slice(nextLotIndex).filter((p) => p.auctionSet !== selectedSet);

      if (setPlayers.length > 0) {
        this.auctionLots = [
          ...this.auctionLots.slice(0, nextLotIndex),
          ...setPlayers,
          ...otherPlayers,
        ];
        console.log(`[ROOM ${this.state.roomCode}] Host queued set ${selectedSet} activated. ${setPlayers.length} players moved to front.`);
      }

      this.lotTransitionTimeout = setTimeout(() => {
        this.startLot(nextLotIndex);
      }, celebrationMs);
      return;
    }

    // If set finished and multiple remaining sets exist, initiate democratic set voting!
    if (currentSet && nextSet && currentSet !== nextSet && remainingSets.length > 1) {
      console.log(`[ROOM ${this.state.roomCode}] Set ${currentSet} completed. Starting voting for next set among [${remainingSets.join(', ')}]`);
      this.lotTransitionTimeout = setTimeout(() => {
        this.startSetVoting(currentSet, remainingSets, nextLotIndex);
      }, celebrationMs);
    } else {
      this.lotTransitionTimeout = setTimeout(() => {
        this.startLot(nextLotIndex);
      }, celebrationMs);
    }
  }

  private startSetVoting(currentSetFinished: string, eligibleSets: string[], nextLotIndex: number) {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    if (this.setVotingTimerInterval) {
      clearInterval(this.setVotingTimerInterval);
      this.setVotingTimerInterval = null;
    }

    this.state.setVotingState = {
      currentSetFinished,
      timerRemaining: 10, // 10s voting window
      eligibleSets,
      votes: {},
      winningSet: null,
      hasMajority: false,
      status: 'VOTING',
    };

    this.broadcast({
      type: 'SET_VOTING_STATE',
      setVotingState: this.state.setVotingState,
    });
    this.broadcastStateSnapshot();

    this.setVotingTimerInterval = setInterval(() => {
      if (!this.state.setVotingState || this.state.setVotingState.status !== 'VOTING') {
        clearInterval(this.setVotingTimerInterval);
        this.setVotingTimerInterval = null;
        return;
      }

      this.state.setVotingState.timerRemaining -= 1;

      if (this.state.setVotingState.timerRemaining <= 0) {
        clearInterval(this.setVotingTimerInterval);
        this.setVotingTimerInterval = null;
        this.resolveSetVoting(nextLotIndex);
      } else {
        this.broadcast({
          type: 'SET_VOTING_STATE',
          setVotingState: this.state.setVotingState,
        });
        this.broadcastStateSnapshot();
      }
    }, 1000);
  }

  private handleVoteNextSet(userId: string, setCode: string) {
    if (!this.state.setVotingState || this.state.setVotingState.status !== 'VOTING') {
      return;
    }
    if (!this.state.setVotingState.eligibleSets.includes(setCode)) {
      return;
    }

    this.state.setVotingState.votes[userId] = setCode;

    this.broadcast({
      type: 'SET_VOTING_STATE',
      setVotingState: this.state.setVotingState,
    });
    this.broadcastStateSnapshot();

    // If all active managers have cast their vote, resolve immediately!
    const activeClaimed = Object.values(this.state.participants).filter((p) => p.connected && p.teamCode);
    const pool = activeClaimed.length > 0 ? activeClaimed : Object.values(this.state.participants).filter((p) => p.connected);
    if (pool.length > 0 && pool.every((p) => this.state.setVotingState!.votes[p.userId])) {
      if (this.setVotingTimerInterval) {
        clearInterval(this.setVotingTimerInterval);
        this.setVotingTimerInterval = null;
      }
      this.resolveSetVoting(this.state.currentLotIndex + 1);
    }
  }

  private resolveSetVoting(nextLotIndex: number) {
    if (!this.state.setVotingState) return;

    const { votes, eligibleSets } = this.state.setVotingState;
    const activeClaimed = Object.values(this.state.participants).filter((p) => p.connected && p.teamCode);
    const pool = activeClaimed.length > 0 ? activeClaimed : Object.values(this.state.participants).filter((p) => p.connected);
    const totalVoters = Math.max(1, pool.length);
    const requiredMajority = Math.floor(totalVoters / 2) + 1; // Strict majority (> 50%)

    // Tally votes
    const tally: Record<string, number> = {};
    for (const set of Object.values(votes)) {
      tally[set] = (tally[set] || 0) + 1;
    }

    let topSet: string | null = null;
    let topVotes = 0;
    let isTie = false;

    for (const [set, count] of Object.entries(tally)) {
      if (count > topVotes) {
        topVotes = count;
        topSet = set;
        isTie = false;
      } else if (count === topVotes) {
        isTie = true;
      }
    }

    const defaultNextSet = eligibleSets[0];

    let winningSet: string;
    let hasMajority = false;

    if (topSet && !isTie && topVotes >= requiredMajority) {
      winningSet = topSet;
      hasMajority = true;
      console.log(`[ROOM ${this.state.roomCode}] Set voting result: Set ${winningSet} won with MAJORITY (${topVotes}/${totalVoters} votes).`);
    } else {
      winningSet = defaultNextSet;
      hasMajority = false;
      console.log(`[ROOM ${this.state.roomCode}] Set voting result: No majority achieved. Continuing with default set ${winningSet}.`);
    }

    this.state.setVotingState.status = 'RESOLVED';
    this.state.setVotingState.winningSet = winningSet;
    this.state.setVotingState.hasMajority = hasMajority;

    this.broadcast({
      type: 'SET_VOTING_STATE',
      setVotingState: this.state.setVotingState,
    });
    this.broadcastStateSnapshot();

    // If a non-default set won with a majority, re-order remaining lots!
    if (hasMajority && winningSet !== defaultNextSet) {
      const finishedLots = this.auctionLots.slice(0, nextLotIndex);
      const remainingLots = this.auctionLots.slice(nextLotIndex);
      const chosenLots = remainingLots.filter((p) => p.auctionSet === winningSet);
      const otherLots = remainingLots.filter((p) => p.auctionSet !== winningSet);

      this.auctionLots = [...finishedLots, ...chosenLots, ...otherLots];
    }

    // Hold resolution announcement for 2.5s, then advance to next lot
    setTimeout(() => {
      this.state.setVotingState = null;
      this.broadcast({
        type: 'SET_VOTING_STATE',
        setVotingState: null,
      });
      this.broadcastStateSnapshot();
      this.startLot(nextLotIndex);
    }, 2500);
  }

  public broadcast(msg: ServerMessage) {
    for (const conn of this.connections.values()) {
      try {
        conn.send(msg);
      } catch (e) {
        console.error('Error broadcasting to connection:', e);
      }
    }
  }

  public broadcastStateSnapshot() {
    this.broadcast({
      type: 'ROOM_STATE_SNAPSHOT',
      state: this.state,
    });
  }

  public broadcastParticipantUpdate() {
    this.broadcast({
      type: 'PARTICIPANT_UPDATE',
      participants: this.state.participants,
      teamAssignments: this.state.teamAssignments,
    });
  }

  public sendToUser(userId: string, msg: ServerMessage) {
    const conn = this.connections.get(userId);
    if (conn) {
      try {
        conn.send(msg);
      } catch (e) {
        console.error(`Error sending to user ${userId}:`, e);
      }
    }
  }
}

// In-memory Room Registry for active rooms
export class RoomManager {
  private static instance: RoomManager;
  private roomsByCode: Map<string, MemoryRoom> = new Map();
  private roomsById: Map<string, MemoryRoom> = new Map();

  private constructor() {}

  public static getInstance(): RoomManager {
    if (!RoomManager.instance) {
      RoomManager.instance = new RoomManager();
    }
    return RoomManager.instance;
  }

  public createRoom(hostId: string, roomCode?: string, config?: Partial<AuctionConfig>): MemoryRoom {
    const code = (roomCode || `XI-${Math.floor(1000 + Math.random() * 9000)}`).toUpperCase();
    const id = `room_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const room = new MemoryRoom(id, code, hostId, config);

    this.roomsByCode.set(code, room);
    this.roomsById.set(id, room);
    return room;
  }

  public getRoomByCode(code: string): MemoryRoom | undefined {
    return this.roomsByCode.get(code.toUpperCase());
  }

  public deleteRoom(code: string) {
    const clean = code.toUpperCase();
    const room = this.roomsByCode.get(clean);
    if (room) {
      this.roomsById.delete(room.state.roomId);
      this.roomsByCode.delete(clean);
      console.log(`[ROOM REGISTRY] Deleted room ${clean}`);
    }
  }

  public findOngoingRoomForUser(userId: string): MemoryRoom | undefined {
    // Find any room currently in AUCTION phase where this user is a participant
    for (const room of this.roomsByCode.values()) {
      if (room.state.phase === 'AUCTION') {
        const participant = room.state.participants[userId];
        if (participant) {
          return room;
        }
      }
    }
    return undefined;
  }

  public getOrCreateRoom(code: string, hostId: string = ''): MemoryRoom {
    const cleanCode = code.toUpperCase();
    const existing = this.roomsByCode.get(cleanCode);
    if (existing) return existing;
    return this.createRoom(hostId, cleanCode);
  }
}
