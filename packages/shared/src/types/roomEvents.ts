import {
  MatchInningsPublicState,
  Participant,
  RoomState,
  ServerMessage,
} from './protocol';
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
        ...(msg.upcomingPlayerIds !== undefined ? { upcomingPlayerIds: msg.upcomingPlayerIds } : {}),
        remainingSetCounts: msg.remainingSetCounts,
        queuedNextSet: msg.queuedNextSet,
        ...(prev.setVotingState !== undefined ? { setVotingState: null } : {}),
        ...(prev.unsoldVotingState !== undefined ? { unsoldVotingState: null } : {}),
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

    case 'UNSOLD_VOTING_STATE': {
      if (!prev) return prev;
      if (msg.unsoldVotingState && prev.phase === 'COMPLETED') {
        return {
          ...prev,
          phase: 'AUCTION',
          isPaused: false,
          restoredPauseNotice: false,
          pausedRemainingMs: null,
          teamRatings: undefined,
          tournamentEligibility: undefined,
          unsoldVotingState: msg.unsoldVotingState,
        };
      }
      return {
        ...prev,
        unsoldVotingState: msg.unsoldVotingState,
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
        upcomingPlayerIds: [],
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
        ...(prev.unsoldVotingState !== undefined ? { unsoldVotingState: null } : {}),
        ...(summary?.teamRatings ? { teamRatings: summary.teamRatings } : {}),
        ...(summary?.tournamentEligibility !== undefined
          ? { tournamentEligibility: summary.tournamentEligibility }
          : {}),
        ...(summary?.teamRosters ? { teamRosters: hydrateWireTeamRosters(summary.teamRosters) } : {}),
        ...(summary?.participants ? { participants: summary.participants } : {}),
      };
    }

    case 'TEAM_XI_WARNING': {
      if (!prev) return prev;
      return {
        ...prev,
        teamWarnings: {
          ...(prev.teamWarnings || {}),
          [msg.teamCode]: { blocked: msg.blocked, messages: msg.messages },
        },
      };
    }

    case 'TOURNAMENT_STARTED': {
      if (!prev) return prev;
      return {
        ...prev,
        phase: 'TOURNAMENT',
        isPaused: false,
        restoredPauseNotice: false,
        pausedRemainingMs: null,
        tournament: msg.tournament,
        activeMatches: msg.activeMatches,
      };
    }

    case 'TOURNAMENT_ROUND_STARTED': {
      if (!prev || !prev.tournament) return prev;
      const startedIds = new Set(Object.keys(msg.activeMatches));
      return {
        ...prev,
        tournament: {
          ...prev.tournament,
          phase: msg.phase,
          fixtures: prev.tournament.fixtures.map((f) =>
            startedIds.has(f.matchId) ? { ...f, status: 'IN_PROGRESS' } : f
          ),
        },
        activeMatches: msg.activeMatches,
      };
    }

    case 'MATCH_XI_LOCKED': {
      const m = prev?.activeMatches?.[msg.matchId];
      if (!prev || !m) return prev;
      return {
        ...prev,
        activeMatches: {
          ...prev.activeMatches,
          [msg.matchId]: {
            ...m,
            xiSubmitted: msg.xiSubmitted,
          },
        },
      };
    }

    case 'MATCH_TOSS_READY':
    case 'MATCH_STARTED': {
      if (!prev) return prev;
      return {
        ...prev,
        ...(prev.tournament
          ? {
              tournament: {
                ...prev.tournament,
                fixtures: prev.tournament.fixtures.map((f) =>
                  f.matchId === msg.matchId ? { ...f, status: 'IN_PROGRESS' } : f
                ),
              },
            }
          : {}),
        activeMatches: {
          ...(prev.activeMatches || {}),
          [msg.matchId]: msg.match,
        },
      };
    }

    case 'MATCH_TURN_LOCKED': {
      const m = prev?.activeMatches?.[msg.matchId];
      if (!prev || !m || m.turnId !== msg.turnId) return prev;
      return {
        ...prev,
        activeMatches: {
          ...prev.activeMatches,
          [msg.matchId]: {
            ...m,
            battingLocked: msg.battingLocked,
            bowlingLocked: msg.bowlingLocked,
          },
        },
      };
    }

    case 'MATCH_OVER_RESULT': {
      const m = prev?.activeMatches?.[msg.matchId];
      if (!prev || !m) return prev;

      const delta = msg.inningsDelta;
      const existingInnings = m[delta.inningsKey] as MatchInningsPublicState | null;
      const updatedInnings: MatchInningsPublicState | null = existingInnings
        ? {
            ...existingInnings,
            runs: delta.runs,
            wickets: delta.wickets,
            legalBalls: delta.legalBalls,
            extras: delta.extras,
            strikerId: delta.strikerId,
            nonStrikerId: delta.nonStrikerId,
            activeBowlerId: delta.activeBowlerId,
            lastOverBowlerId: delta.lastOverBowlerId,
            currentOverLegalBalls: delta.currentOverLegalBalls,
            currentOverRuns: delta.currentOverRuns,
            currentOverWickets: delta.currentOverWickets,
            currentOverExtras: delta.currentOverExtras,
            freeHitNextBall: delta.freeHitNextBall,
            consecutiveDots: delta.consecutiveDots,
            partnershipRuns: delta.partnershipRuns,
            partnershipBalls: delta.partnershipBalls,
            batters: { ...existingInnings.batters, ...delta.updatedBatters },
            bowlers: { ...existingInnings.bowlers, ...delta.updatedBowlers },
            unusedBatterIds: delta.unusedBatterIds,
            completed: delta.completed,
          }
        : null;

      const sameOverPrev =
        msg.balls.length > 0 &&
        m.recentBalls.length > 0 &&
        m.recentBalls[0].innings === msg.balls[0].innings &&
        Boolean(m.recentBalls[0].isSuperOver) === Boolean(msg.balls[0].isSuperOver) &&
        m.recentBalls[0].over === msg.balls[0].over;
      const nextRecentBalls = sameOverPrev ? [...m.recentBalls, ...msg.balls] : msg.balls;

      return {
        ...prev,
        activeMatches: {
          ...prev.activeMatches,
          [msg.matchId]: {
            ...m,
            turnId: msg.nextTurnId,
            turnState: msg.turnState,
            phase: msg.phase,
            turnEndsAt: msg.turnEndsAt,
            ...(msg.revealEndsAt !== undefined ? { revealEndsAt: msg.revealEndsAt } : { revealEndsAt: null }),
            revealBallCount: msg.revealBallCount ?? msg.balls.length,
            battingLocked: msg.battingLocked,
            bowlingLocked: msg.bowlingLocked,
            [delta.inningsKey]: updatedInnings,
            ...(msg.newInnings
              ? {
                  [msg.newInnings.key]: msg.newInnings.state,
                  ...(msg.newInnings.key === 'superOver1' ? { superOver2: null } : {}),
                  ...(msg.newInnings.superOverCount !== undefined
                    ? { superOverCount: msg.newInnings.superOverCount }
                    : {}),
                }
              : {}),
            overSummaries: msg.overSummary
              ? [...m.overSummaries, msg.overSummary]
              : m.overSummaries,
            recentBalls: nextRecentBalls,
          },
        },
      };
    }

    case 'MATCH_AUTO_PLAY_VOTED': {
      const m = prev?.activeMatches?.[msg.matchId];
      if (!prev || !m) return prev;
      return {
        ...prev,
        activeMatches: {
          ...prev.activeMatches,
          [msg.matchId]: {
            ...m,
            autoPlayVotes: msg.autoPlayVotes,
          },
        },
      };
    }

    case 'TOURNAMENT_MATCH_COMPLETED': {
      if (!prev) return prev;
      const updatedMap = new Map(msg.updatedFixtures.map((f) => [f.matchId, f]));
      let nextActiveMatches = prev.activeMatches;
      if (prev.activeMatches && prev.activeMatches[msg.matchId]) {
        nextActiveMatches = { ...prev.activeMatches };
        delete nextActiveMatches[msg.matchId];
      }

      return {
        ...prev,
        ...(prev.tournament
          ? {
              tournament: {
                ...prev.tournament,
                phase: msg.phase,
                standings: msg.standings,
                championTeamCode: msg.championTeamCode,
                runnerUpTeamCode: msg.runnerUpTeamCode,
                fixtures: prev.tournament.fixtures.map((f) => updatedMap.get(f.matchId) ?? f),
              },
            }
          : {}),
        ...(nextActiveMatches ? { activeMatches: nextActiveMatches } : {}),
      };
    }

    case 'TOURNAMENT_COMPLETED': {
      if (!prev) return prev;
      return {
        ...prev,
        phase: 'COMPLETED',
        upcomingPlayerIds: [],
        isPaused: false,
        restoredPauseNotice: false,
        pausedRemainingMs: null,
        tournament: msg.tournament,
        activeMatches: {},
      };
    }

    case 'TOURNAMENT_PAUSED': {
      if (!prev) return prev;
      const nextMatches = { ...(prev.activeMatches || {}) };
      for (const [id, remMs] of Object.entries(msg.pausedRemainingByMatch)) {
        if (nextMatches[id]) {
          nextMatches[id] = {
            ...nextMatches[id],
            turnEndsAt: null,
            xiPrepEndsAt: null,
            revealEndsAt: null,
            pausedRemainingMs: remMs,
          };
        }
      }
      return {
        ...prev,
        isPaused: true,
        restoredPauseNotice: false,
        activeMatches: nextMatches,
      };
    }

    case 'TOURNAMENT_RESUMED': {
      if (!prev) return prev;
      const nextMatches = { ...(prev.activeMatches || {}) };
      for (const [id, deadlines] of Object.entries(msg.turnDeadlinesByMatch)) {
        if (nextMatches[id]) {
          nextMatches[id] = {
            ...nextMatches[id],
            xiPrepEndsAt: deadlines.xiPrepEndsAt,
            turnEndsAt: deadlines.turnEndsAt,
            ...(deadlines.revealEndsAt !== undefined ? { revealEndsAt: deadlines.revealEndsAt } : { revealEndsAt: null }),
            pausedRemainingMs: null,
          };
        }
      }
      return {
        ...prev,
        isPaused: false,
        restoredPauseNotice: false,
        activeMatches: nextMatches,
      };
    }

    default:
      return prev;
  }
}
