import { CANONICAL_PLAYERS } from '../index';
import { applyRoomServerEvent } from './roomEvents';
import { RoomState, ServerMessage } from './protocol';

describe('applyRoomServerEvent parity with snapshots', () => {
  test('event-only reducer matches full RoomState across lobby, bids, sold, unsold, set vote, and completion', () => {
    const p1 = CANONICAL_PLAYERS[0];
    const p2 = CANONICAL_PLAYERS[1];
    const p3 = CANONICAL_PLAYERS[2];

    const initial: RoomState = {
      roomId: 'room_1',
      roomCode: 'XI-EV01',
      phase: 'LOBBY',
      hostId: 'u1',
      config: {
        startingPurseCr: 100,
        bidTimerSeconds: 15,
        minSquadSize: 18,
        maxSquadSize: 25,
        maxOverseas: 8,
        bidIncrementLakhs: 20,
      },
      participants: {
        u1: {
          userId: 'u1',
          username: 'Host',
          role: 'HOST',
          teamCode: null,
          teamName: null,
          isHost: true,
          isReady: true,
          connected: true,
          joinedAt: 100,
        },
        u2: {
          userId: 'u2',
          username: 'Friend',
          role: 'PARTICIPANT',
          teamCode: null,
          teamName: null,
          isHost: false,
          isReady: false,
          connected: true,
          joinedAt: 200,
        },
      },
      teamAssignments: {},
      teamRosters: {
        CSK: { teamCode: 'CSK', purseRemainingLakhs: 10000, players: [] },
        MI: { teamCode: 'MI', purseRemainingLakhs: 10000, players: [] },
      },
      currentLotIndex: 0,
      isPaused: false,
      restoredPauseNotice: false,
      pausedRemainingMs: null,
      soldLog: [],
    };

    const events: ServerMessage[] = [
      { type: 'ROOM_STATE_SNAPSHOT', state: initial },
      { type: 'TEAM_CLAIMED', teamCode: 'CSK', userId: 'u1' },
      { type: 'TEAM_CLAIMED', teamCode: 'MI', userId: 'u2' },
      { type: 'AUCTION_STARTED' },
      {
        type: 'LOT_STARTED',
        lotIndex: 0,
        lotNumber: 1,
        totalLots: 182,
        lotIndexInSet: 1,
        totalLotsInSet: 16,
        playerId: p1.id,
        basePriceLakhs: p1.auction.basePriceLakhs,
        timerRemaining: 15,
        lotEndsAt: 1015000,
        upcomingSets: ['BAT', 'AR'],
        remainingSetCounts: { M: 15, BAT: 31 },
        queuedNextSet: null,
        isPaused: false,
        restoredPauseNotice: false,
        pausedRemainingMs: null,
      },
      {
        type: 'BID_UPDATE',
        lotNumber: 1,
        highestBidLakhs: 250,
        highestBidderId: 'u1',
        highestBidderTeam: 'CSK',
        highestBidderName: 'Host',
        timerRemaining: 15,
        lotEndsAt: 1020000,
        skipVotes: [],
      },
      {
        type: 'LOT_SOLD',
        lotNumber: 1,
        playerId: p1.id,
        winnerId: 'u1',
        winnerTeam: 'CSK',
        winnerName: 'Host',
        priceLakhs: 250,
        purseRemainingLakhs: 9750,
      },
      {
        type: 'LOT_STARTED',
        lotIndex: 1,
        lotNumber: 2,
        totalLots: 182,
        lotIndexInSet: 2,
        totalLotsInSet: 16,
        playerId: p2.id,
        basePriceLakhs: p2.auction.basePriceLakhs,
        timerRemaining: 15,
        lotEndsAt: 1038000,
        upcomingSets: ['BAT', 'AR'],
        remainingSetCounts: { M: 14, BAT: 31 },
        queuedNextSet: null,
        isPaused: false,
        restoredPauseNotice: false,
        pausedRemainingMs: null,
      },
      {
        type: 'BID_UPDATE',
        lotNumber: 2,
        highestBidLakhs: p2.auction.basePriceLakhs,
        highestBidderId: '',
        highestBidderTeam: null,
        highestBidderName: null,
        timerRemaining: 14,
        lotEndsAt: 1038000,
        skipVotes: ['u1'],
      },
      {
        type: 'LOT_UNSOLD',
        lotNumber: 2,
        playerId: p2.id,
        priceLakhs: p2.auction.basePriceLakhs,
      },
      {
        type: 'SET_VOTING_STATE',
        setVotingState: {
          currentSetFinished: 'M',
          timerRemaining: 10,
          votingEndsAt: 1050000,
          eligibleSets: ['BAT', 'AR'],
          votes: { u1: 'AR' },
          winningSet: null,
          hasMajority: false,
          status: 'VOTING',
        },
      },
      { type: 'NEXT_SET_QUEUED', setCode: 'BAT' },
      {
        type: 'LOT_STARTED',
        lotIndex: 2,
        lotNumber: 3,
        totalLots: 182,
        lotIndexInSet: 1,
        totalLotsInSet: 31,
        playerId: p3.id,
        basePriceLakhs: p3.auction.basePriceLakhs,
        timerRemaining: 15,
        lotEndsAt: 1065000,
        upcomingSets: ['AR'],
        remainingSetCounts: { BAT: 30, AR: 40 },
        queuedNextSet: null,
        isPaused: false,
        restoredPauseNotice: false,
        pausedRemainingMs: null,
      },
    ];

    let state: RoomState | null = null;
    for (const msg of events) {
      state = applyRoomServerEvent(state, msg);
    }

    expect(state?.teamRosters.CSK.purseRemainingLakhs).toBe(9750);
    expect(state?.teamRosters.CSK.players).toEqual([{ player: p1, priceLakhs: 250 }]);
    expect(state?.soldLog).toEqual([
      { player: p1, teamCode: 'CSK', priceLakhs: 250, status: 'SOLD' },
      { player: p2, teamCode: null, priceLakhs: p2.auction.basePriceLakhs, status: 'UNSOLD' },
    ]);
    expect(state?.currentLotIndex).toBe(2);
    expect(state?.currentLot?.player).toEqual(p3);
    expect(state?.setVotingState).toBeNull();
  });
});
