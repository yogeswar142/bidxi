import { Participant, RoomState, ServerMessage } from './protocol';
import { fromWirePlayerRef, hydrateWireRoomState, hydrateWireTeamRosters } from './wireState';

function syncParticipantRole(p: Participant): Participant {
  if (p.role === 'SPECTATOR') {
    return { ...p, isHost: false, teamCode: null, teamName: null };
  }
  return {
    ...p,
    role: p.isHost ? 'HOST' : p.teamCode ? 'OWNER' : 'PARTICIPANT',
  };
}

/**
 * Pure client-side state reducer applying authoritative server events and snapshots.
 * Used both by RoomClient and parity tests comparing event-driven state vs snapshot state.
 */
export function applyRoomServerEvent(prev: RoomState | null, msg: ServerMessage): RoomState | null {
  switch (msg.type) {
    case 'ROOM_STATE_SNAPSHOT':
      return hydrateWireRoomState(msg.state) as RoomState;

    case 'PARTICIPANT_UPDATE': {
      if (!prev) return prev;
      return {
        ...prev,
        participants: msg.participants,
        teamAssignments: msg.teamAssignments,
      };
    }

    case 'TEAM_CLAIMED': {
      if (!prev) return prev;
      const nextAssignments = { ...prev.teamAssignments };
      const existing = prev.participants[msg.userId];
      if (existing?.teamCode && existing.teamCode !== msg.teamCode) {
        delete nextAssignments[existing.teamCode];
      }
      nextAssignments[msg.teamCode] = msg.userId;

      const nextParticipants = { ...prev.participants };
      if (existing) {
        nextParticipants[msg.userId] = syncParticipantRole({
          ...existing,
          teamCode: msg.teamCode,
          teamName: msg.teamCode,
        });
      }

      return {
        ...prev,
        teamAssignments: nextAssignments,
        participants: nextParticipants,
      };
    }

    case 'TEAM_UNCLAIMED': {
      if (!prev) return prev;
      const ownerId = prev.teamAssignments[msg.teamCode];
      const nextAssignments = { ...prev.teamAssignments };
      delete nextAssignments[msg.teamCode];

      const nextParticipants = { ...prev.participants };
      if (ownerId && nextParticipants[ownerId]) {
        nextParticipants[ownerId] = syncParticipantRole({
          ...nextParticipants[ownerId],
          teamCode: null,
          teamName: null,
        });
      }

      return {
        ...prev,
        teamAssignments: nextAssignments,
        participants: nextParticipants,
      };
    }

    case 'HOST_CHANGED': {
      if (!prev) return prev;
      const nextParticipants: Record<string, Participant> = {};
      for (const [uid, p] of Object.entries(prev.participants)) {
        if (uid === prev.hostId) {
          nextParticipants[uid] = syncParticipantRole({ ...p, isHost: false });
        } else if (uid === msg.newHostId) {
          nextParticipants[uid] = syncParticipantRole({ ...p, isHost: true, isReady: true });
        } else {
          nextParticipants[uid] = p;
        }
      }
      return {
        ...prev,
        hostId: msg.newHostId,
        participants: nextParticipants,
      };
    }

    case 'AUCTION_STARTED': {
      if (!prev) return prev;
      return {
        ...prev,
        phase: 'AUCTION',
        isPaused: false,
        restoredPauseNotice: false,
        pausedRemainingMs: null,
        currentLotIndex: 0,
      };
    }

    case 'LOT_STARTED': {
      if (!prev) return prev;
      const player = fromWirePlayerRef({ playerId: msg.playerId, player: msg.player });
      if (!player) return prev;

      return {
        ...prev,
        phase: 'AUCTION',
        currentLotIndex: msg.lotIndex,
        upcomingSets: msg.upcomingSets,
        remainingSetCounts: msg.remainingSetCounts,
        queuedNextSet: msg.queuedNextSet,
        ...(prev.setVotingState !== undefined ? { setVotingState: null } : {}),
        isPaused: msg.isPaused,
        restoredPauseNotice: msg.restoredPauseNotice,
        pausedRemainingMs: msg.pausedRemainingMs,
        currentLot: {
          player,
          lotNumber: msg.lotNumber,
          totalLots: msg.totalLots,
          lotIndexInSet: msg.lotIndexInSet,
          totalLotsInSet: msg.totalLotsInSet,
          highestBidLakhs: msg.basePriceLakhs,
          highestBidderId: null,
          highestBidderTeam: null,
          highestBidderName: null,
          timerRemaining: msg.timerRemaining,
          lotEndsAt: msg.lotEndsAt,
          revealAt: msg.revealAt ?? null,
          status: 'BIDDING',
          skipVotes: [],
        },
      };
    }

    case 'BID_UPDATE': {
      if (!prev?.currentLot) return prev;
      if (msg.lotNumber && prev.currentLot.lotNumber !== msg.lotNumber) {
        return prev;
      }
      return {
        ...prev,
        currentLot: {
          ...prev.currentLot,
          ...(msg.totalLots !== undefined ? { totalLots: msg.totalLots } : {}),
          highestBidLakhs: msg.highestBidLakhs,
          highestBidderId: msg.highestBidderId || null,
          highestBidderTeam: msg.highestBidderTeam,
          highestBidderName: msg.highestBidderName,
          timerRemaining: msg.timerRemaining,
          ...(msg.lotEndsAt !== undefined ? { lotEndsAt: msg.lotEndsAt } : {}),
          ...(msg.skipVotes !== undefined ? { skipVotes: msg.skipVotes } : {}),
        },
      };
    }

    case 'LOT_SOLD': {
      if (!prev) return prev;
      const player = fromWirePlayerRef({ playerId: msg.playerId, player: msg.player }) ?? prev.currentLot?.player;
      if (!player) return prev;

      const alreadyFinalized =
        prev.currentLot?.lotNumber === msg.lotNumber && prev.currentLot.status !== 'BIDDING';

      const prevRoster = prev.teamRosters[msg.winnerTeam] ?? {
        teamCode: msg.winnerTeam,
        purseRemainingLakhs: msg.purseRemainingLakhs,
        players: [],
      };

      const nextRosters = alreadyFinalized
        ? prev.teamRosters
        : {
            ...prev.teamRosters,
            [msg.winnerTeam]: {
              ...prevRoster,
              purseRemainingLakhs: msg.purseRemainingLakhs,
              players: [...prevRoster.players, { player, priceLakhs: msg.priceLakhs }],
            },
          };

      const nextSoldLog = alreadyFinalized
        ? prev.soldLog
        : [
            ...prev.soldLog,
            {
              player,
              teamCode: msg.winnerTeam,
              priceLakhs: msg.priceLakhs,
              status: 'SOLD' as const,
            },
          ];

      return {
        ...prev,
        teamRosters: nextRosters,
        soldLog: nextSoldLog,
        ...(prev.currentLot
          ? {
              currentLot: {
                ...prev.currentLot,
                status: 'SOLD',
                lotEndsAt: null,
                revealAt: null,
                highestBidderId: msg.winnerId,
                highestBidderTeam: msg.winnerTeam,
                highestBidderName: msg.winnerName,
                highestBidLakhs: msg.priceLakhs,
              },
            }
          : {}),
      };
    }

    case 'LOT_UNSOLD': {
      if (!prev) return prev;
      const player = fromWirePlayerRef({ playerId: msg.playerId, player: msg.player }) ?? prev.currentLot?.player;
      if (!player) return prev;

      const alreadyFinalized =
        prev.currentLot?.lotNumber === msg.lotNumber && prev.currentLot.status !== 'BIDDING';

      const nextSoldLog = alreadyFinalized
        ? prev.soldLog
        : [
            ...prev.soldLog,
            {
              player,
              teamCode: null,
              priceLakhs: msg.priceLakhs,
              status: 'UNSOLD' as const,
            },
          ];

      return {
        ...prev,
        soldLog: nextSoldLog,
        ...(prev.currentLot
          ? {
              currentLot: {
                ...prev.currentLot,
                status: 'UNSOLD',
                lotEndsAt: null,
                revealAt: null,
              },
            }
          : {}),
      };
    }

    case 'SET_VOTING_STATE': {
      if (!prev) return prev;
      return {
        ...prev,
        setVotingState: msg.setVotingState,
      };
    }

    case 'NEXT_SET_QUEUED': {
      if (!prev) return prev;
      return {
        ...prev,
        queuedNextSet: msg.setCode,
      };
    }

    case 'AUCTION_COMPLETED': {
      if (!prev) return prev;
      const summary = msg.summary;
      return {
        ...prev,
        phase: 'COMPLETED',
        isPaused: false,
        restoredPauseNotice: false,
        pausedRemainingMs: null,
        ...(prev.currentLot
          ? {
              currentLot: {
                ...prev.currentLot,
                lotEndsAt: null,
              },
            }
          : {}),
        ...(summary?.teamRatings ? { teamRatings: summary.teamRatings } : {}),
        ...(summary?.teamRosters ? { teamRosters: hydrateWireTeamRosters(summary.teamRosters) } : {}),
        ...(summary?.participants ? { participants: summary.participants } : {}),
      };
    }

    default:
      return prev;
  }
}
