import { CANONICAL_PLAYERS } from '../index';
import { Player } from './player';
import { RoomState } from './protocol';
import { compactRoomStateForWire, hydrateWireRoomState } from './wireState';

describe('wireState snapshot compaction & hydration', () => {
  const canonical = CANONICAL_PLAYERS[0];
  const customPlayer: Player = {
    ...canonical,
    id: 'custom-star-ind',
    name: 'Custom Superstar',
    auction: {
      ...canonical.auction,
      basePriceLakhs: 150,
      overallRating: 91,
    },
  };

  test('replaces canonical Player objects with playerId while preserving custom players verbatim', () => {
    const state: RoomState = {
      roomId: 'room_1',
      roomCode: 'XI-TEST',
      phase: 'AUCTION',
      hostId: 'u1',
      config: {
        startingPurseCr: 100,
        bidTimerSeconds: 15,
        minSquadSize: 18,
        maxSquadSize: 25,
        maxOverseas: 8,
        bidIncrementLakhs: 20,
      },
      participants: {},
      teamAssignments: { CSK: 'u1' },
      teamRosters: {
        CSK: {
          teamCode: 'CSK',
          purseRemainingLakhs: 9500,
          players: [
            { player: canonical, priceLakhs: 300 },
            { player: customPlayer, priceLakhs: 200 },
          ],
        },
      },
      currentLotIndex: 2,
      currentLot: {
        player: canonical,
        lotNumber: 3,
        highestBidLakhs: 200,
        highestBidderId: null,
        highestBidderTeam: null,
        highestBidderName: null,
        timerRemaining: 15,
        lotEndsAt: 123456789,
        status: 'BIDDING',
      },
      soldLog: [
        { player: canonical, teamCode: 'CSK', priceLakhs: 300, status: 'SOLD' },
        { player: customPlayer, teamCode: 'CSK', priceLakhs: 200, status: 'SOLD' },
      ],
    };

    const wire = compactRoomStateForWire(state);
    expect(wire.currentLot?.playerId).toBe(canonical.id);
    expect(wire.currentLot?.player).toBeUndefined();
    expect(wire.teamRosters.CSK.players[0]).toEqual({ playerId: canonical.id, priceLakhs: 300 });
    expect(wire.teamRosters.CSK.players[1]).toEqual({ player: customPlayer, priceLakhs: 200 });
    expect(wire.soldLog[0]).toEqual({ playerId: canonical.id, teamCode: 'CSK', priceLakhs: 300, status: 'SOLD' });
    expect(wire.soldLog[1]).toEqual({ player: customPlayer, teamCode: 'CSK', priceLakhs: 200, status: 'SOLD' });

    const hydrated = hydrateWireRoomState(wire);
    expect(hydrated).toEqual(state);
  });
});
