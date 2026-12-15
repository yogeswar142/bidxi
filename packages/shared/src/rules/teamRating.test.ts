import { CANONICAL_PLAYERS, RoomState } from '../index';
import { evaluateRoomTeamRatings } from './teamRating';

function pickPlayers(ids: string[], priceEachLakhs = 200) {
  const byId = new Map(CANONICAL_PLAYERS.map((p) => [p.id, p]));
  return ids.map((id) => {
    const player = byId.get(id);
    if (!player) throw new Error(`Missing canonical test player: ${id}`);
    return { player, priceLakhs: priceEachLakhs };
  });
}

function makeRoom(overrides: Partial<RoomState> = {}): RoomState {
  return {
    roomId: 'room_test',
    roomCode: 'XI-RATE1',
    phase: 'COMPLETED',
    hostId: 'u1',
    config: {
      startingPurseCr: 100,
      bidTimerSeconds: 15,
      minSquadSize: 18,
      maxSquadSize: 18,
      maxOverseas: 8,
      bidIncrementLakhs: 20,
    },
    participants: {
      u1: {
        userId: 'u1',
        username: 'HostAce',
        role: 'HOST',
        teamCode: 'CSK',
        teamName: 'CSK',
        isHost: true,
        isReady: true,
        connected: true,
        joinedAt: 1,
      },
      u2: {
        userId: 'u2',
        username: 'Challenger',
        role: 'OWNER',
        teamCode: 'MI',
        teamName: 'MI',
        isHost: false,
        isReady: true,
        connected: true,
        joinedAt: 2,
      },
    },
    teamAssignments: {
      CSK: 'u1',
      MI: 'u2',
    },
    teamRosters: {
      CSK: { teamCode: 'CSK', purseRemainingLakhs: 10000, players: [] },
      MI: { teamCode: 'MI', purseRemainingLakhs: 10000, players: [] },
      RCB: { teamCode: 'RCB', purseRemainingLakhs: 10000, players: [] },
    },
    currentLotIndex: 0,
    soldLog: [],
    ...overrides,
  };
}

describe('Team Rating & Leaderboard Engine (All Modes)', () => {
  test('ignores unclaimed AI teams and ranks only human-owned franchises', () => {
    const state = makeRoom({
      config: {
        startingPurseCr: 60,
        bidTimerSeconds: 5,
        minSquadSize: 5,
        maxSquadSize: 5,
        maxOverseas: 2,
        bidIncrementLakhs: 20,
      },
      teamRosters: {
        CSK: {
          teamCode: 'CSK',
          purseRemainingLakhs: 1200,
          players: pickPlayers([
            'virat-kohli-ind',
            'k-l-rahul-ind',
            'ravindra-jadeja-ind',
            'jasprit-bumrah-ind',
            'rashid-khan-afg',
          ]),
        },
        MI: {
          teamCode: 'MI',
          purseRemainingLakhs: 4000,
          players: pickPlayers(['rohit-sharma-ind', 'suryakumar-yadav-ind']),
        },
        RCB: {
          teamCode: 'RCB',
          purseRemainingLakhs: 10000,
          players: [],
        },
      },
    });

    const rankings = evaluateRoomTeamRatings(state);
    assert(rankings.length === 2);
    expect(rankings.map((r) => r.teamCode)).toEqual(['CSK', 'MI']);
    expect(rankings[0].rank).toBe(1);
    expect(rankings[0].qualified).toBe(true);
    expect(rankings[0].supportScore).toBeNull();
    expect(rankings[1].qualified).toBe(false);
    expect(rankings[1].grade).toBe('INC');
    expect(rankings[1].emptySlots).toBe(3);
  });

  test('balanced XI with WK, Spin, Pace & depth beats batter-heavy XI and disqualifies incomplete superstar squads', () => {
    // CSK: well-formed 18-man squad (WK + Top/Mid Batters + ARs + Pace + Spin + balanced support)
    const cskBalanced18 = pickPlayers([
      'virat-kohli-ind',
      'ruturaj-gaikwad-ind',
      'suryakumar-yadav-ind',
      'k-l-rahul-ind',
      'hardik-pandya-ind',
      'ravindra-jadeja-ind',
      'andre-russell-wi',
      'rashid-khan-afg',
      'jasprit-bumrah-ind',
      'mohammad-shami-ind',
      'yuzvendra-chahal-ind',
      // balanced 7 support backups
      'ishan-kishan-ind',
      'shubman-gill-ind',
      'axar-patel-ind',
      'pat-cummins-aus',
      'josh-hazlewood-aus',
      'ravi-bishnoi-ind',
      'tushar-deshpande-ind',
    ], 480);

    // MI: 18 batters/WKs with NO bowlers & heavy redundancy -> severe formation penalty
    const battersOnlyIds = CANONICAL_PLAYERS.filter((p) => p.role === 'BATTER').slice(0, 15).map((p) => p.id);
    const extraWks = CANONICAL_PLAYERS.filter((p) => p.role === 'WICKET_KEEPER').slice(0, 3).map((p) => p.id);
    const miAllBatters18 = pickPlayers([...battersOnlyIds, ...extraWks], 480);

    // RCB (added as 3rd user): incomplete 14/18 squad even with superstars
    const rcbIncomplete14 = pickPlayers(cskBalanced18.slice(0, 14).map((x) => x.player.id), 450);

    const state = makeRoom({
      participants: {
        u1: { userId: 'u1', username: 'BalancedMgr', role: 'HOST', teamCode: 'CSK', teamName: 'CSK', isHost: true, isReady: true, connected: true, joinedAt: 1 },
        u2: { userId: 'u2', username: 'BatterSpam', role: 'OWNER', teamCode: 'MI', teamName: 'MI', isHost: false, isReady: true, connected: true, joinedAt: 2 },
        u3: { userId: 'u3', username: 'IncompleteMgr', role: 'OWNER', teamCode: 'RCB', teamName: 'RCB', isHost: false, isReady: true, connected: true, joinedAt: 3 },
      },
      teamAssignments: { CSK: 'u1', MI: 'u2', RCB: 'u3' },
      teamRosters: {
        CSK: { teamCode: 'CSK', purseRemainingLakhs: 1360, players: cskBalanced18 },
        MI: { teamCode: 'MI', purseRemainingLakhs: 1360, players: miAllBatters18 },
        RCB: { teamCode: 'RCB', purseRemainingLakhs: 3700, players: rcbIncomplete14 },
      },
    });

    const rankings = evaluateRoomTeamRatings(state);
    expect(rankings.map((r) => r.teamCode)).toEqual(['CSK', 'MI', 'RCB']);

    const csk = rankings[0];
    const mi = rankings[1];
    const rcb = rankings[2];

    expect(csk.qualified).toBe(true);
    expect(csk.overallScore).toBeGreaterThan(mi.overallScore + 15);
    expect(csk.formationScore).toBeGreaterThanOrEqual(95);
    expect(csk.pros.length).toBeGreaterThan(0);
    expect(csk.headlineSummary.length).toBeGreaterThan(10);

    expect(mi.qualified).toBe(true);
    expect(mi.cons.some((c) => /bowling depth/i.test(c))).toBe(true);
    expect(mi.cons.some((c) => /Spin/i.test(c))).toBe(true);

    expect(rcb.qualified).toBe(false);
    expect(rcb.grade).toBe('INC');
    expect(rcb.rank).toBe(3);
    expect(rcb.cons.some((c) => /4 empty spot/i.test(c))).toBe(true);
  });

  test('detects extra strong support trapped outside 4-OS limit while weak domestic players start in Core XI', () => {
    // 8 elite Overseas players (only 4 can play in Core XI -> 4 elite OS stranded on Support Bench!) + 10 weak low-rated domestic players
    const eliteOS = CANONICAL_PLAYERS.filter((p) => p.isOverseas && p.auction.overallRating >= 70)
      .slice(0, 8)
      .map((p) => p.id);
    const weakDomestic = CANONICAL_PLAYERS.filter((p) => !p.isOverseas && p.auction.overallRating <= 52)
      .slice(0, 10)
      .map((p) => p.id);

    const state = makeRoom({
      teamAssignments: { CSK: 'u1' },
      teamRosters: {
        CSK: {
          teamCode: 'CSK',
          purseRemainingLakhs: 1000,
          players: pickPlayers([...eliteOS, ...weakDomestic], 500),
        },
      },
    });

    const [res] = evaluateRoomTeamRatings(state);
    expect(res.qualified).toBe(true);
    expect(res.imbalancePenalty).toBeGreaterThan(0);
    expect(res.cons.some((c) => /Bench stronger than Core/i.test(c) || /stranded outside 4-OS/i.test(c))).toBe(true);
    expect(res.headlineSummary.toLowerCase()).toContain('imbalance');
  });

  test('ranks diverse 11-player (Playing XI mode) squads with distinct scores and dynamic 1-line verdicts', () => {
    const lowTailIds = CANONICAL_PLAYERS.filter(
      (p) => !p.isOverseas && p.auction.overallRating === 50 && p.role !== 'WICKET_KEEPER'
    )
      .slice(0, 7)
      .map((p) => p.id);

    const state = makeRoom({
      config: {
        startingPurseCr: 80,
        bidTimerSeconds: 15,
        minSquadSize: 11,
        maxSquadSize: 11,
        maxOverseas: 4,
        bidIncrementLakhs: 20,
      },
      participants: {
        u1: { userId: 'u1', username: 'Aarav', role: 'HOST', teamCode: 'CSK', teamName: 'CSK', isHost: true, isReady: true, connected: true, joinedAt: 1 },
        u2: { userId: 'u2', username: 'Vikram', role: 'OWNER', teamCode: 'MI', teamName: 'MI', isHost: false, isReady: true, connected: true, joinedAt: 2 },
        u3: { userId: 'u3', username: 'Rohan', role: 'OWNER', teamCode: 'RCB', teamName: 'RCB', isHost: false, isReady: true, connected: true, joinedAt: 3 },
        u4: { userId: 'u4', username: 'Kabir', role: 'OWNER', teamCode: 'KKR', teamName: 'KKR', isHost: false, isReady: true, connected: true, joinedAt: 4 },
      },
      teamAssignments: { CSK: 'u1', MI: 'u2', RCB: 'u3', KKR: 'u4' },
      teamRosters: {
        // 1. Balanced 11: WK (KL Rahul), Batters, ARs (Jadeja, Hardik, Russell), Pace (Bumrah, Shami), Spin (Rashid, Chahal)
        CSK: {
          teamCode: 'CSK',
          purseRemainingLakhs: 650,
          players: pickPlayers([
            'virat-kohli-ind',
            'ruturaj-gaikwad-ind',
            'suryakumar-yadav-ind',
            'k-l-rahul-ind',
            'hardik-pandya-ind',
            'ravindra-jadeja-ind',
            'andre-russell-wi',
            'rashid-khan-afg',
            'jasprit-bumrah-ind',
            'mohammad-shami-ind',
            'yuzvendra-chahal-ind',
          ], 668),
        },
        // 2. Pace & Batters 11, NO specialist WK and NO Spinner
        MI: {
          teamCode: 'MI',
          purseRemainingLakhs: 900,
          players: pickPlayers([
            'rohit-sharma-ind',
            'shubman-gill-ind',
            'shreyas-iyer-ind',
            'david-warner-aus',
            'shikhar-dhawan-ind',
            'mayank-agarwal-ind',
            'dwayne-bravo-wi',
            'shardul-thakur-ind',
            'anrich-nortje-sa',
            'lockie-ferguson-nz',
            'khaleel-ahmed-ind',
          ], 645),
        },
        // 3. Top-heavy 11: 4 stars + 7 weakest 50-OVR fillers
        RCB: {
          teamCode: 'RCB',
          purseRemainingLakhs: 2100,
          players: pickPlayers([
            'jos-buttler-eng',
            'ms-dhoni-ind',
            'quinton-de-kock-sa',
            'kagiso-rabada-sa',
            ...lowTailIds,
          ].slice(0, 11), 530),
        },
        // 4. Incomplete 9/11 (2 empty slots)
        KKR: {
          teamCode: 'KKR',
          purseRemainingLakhs: 2600,
          players: pickPlayers([
            'rishabh-pant-ind',
            'sanju-samson-ind',
            'axar-patel-ind',
            'sunil-narine-wi',
            'varun-chakaravarthy-ind',
            'kuldeep-yadav-ind',
            'tushar-deshpande-ind',
            'mukesh-choudhary-ind',
            'chetan-sakariya-ind',
          ], 600),
        },
      },
    });

    const rankings = evaluateRoomTeamRatings(state);
    expect(rankings.map((r) => r.teamCode)).toEqual(['CSK', 'MI', 'RCB', 'KKR']);
    expect(rankings[0].qualified).toBe(true);
    expect(rankings[0].overallScore).toBeGreaterThan(rankings[1].overallScore);
    expect(rankings[1].cons.some((c) => /Wicketkeeper/i.test(c))).toBe(true);
    expect(rankings[1].cons.some((c) => /Spin/i.test(c))).toBe(true);
    expect(rankings[3].qualified).toBe(false);
    expect(rankings[3].emptySlots).toBe(2);
    expect(rankings[3].grade).toBe('INC');
  });
});

function assert(cond: boolean) {
  if (!cond) throw new Error('Assertion failed');
}
