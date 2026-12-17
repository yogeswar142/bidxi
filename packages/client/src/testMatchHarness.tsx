import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/barlow-condensed/800.css';
import '@fontsource/barlow/400.css';
import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import '@fontsource/barlow/700.css';
import './styles/global.css';
import {
  BallEvent,
  CANONICAL_PLAYERS,
  MatchInningsPublicState,
  MatchPublicState,
  MatchSimState,
  RoomState,
  SeededRng,
  autoSelectNextBatter,
  buildOptimalLegalXI,
  chooseAiOverDecisions,
  createMatchSimulation,
  createTournamentState,
  extractMatchFixtureResult,
  extractMatchScorecardSnapshot,
  getActiveInnings,
  getTeamSetup,
  recordTournamentMatchResult,
  simulateOverSegment,
  startSecondInnings,
} from '@ipl-mock-auction/shared';
import { TournamentStage } from './components/TournamentStage';
import type { AuthenticatedUser } from './discord/sdk';

function pickSquad(teamCode: string) {
  const own = CANONICAL_PLAYERS.filter((p) => p.iplTeams.includes(teamCode));
  if (own.length >= 15) return own.slice(0, 15);
  const used = new Set(own.map((p) => p.id));
  return [...own, ...CANONICAL_PLAYERS.filter((p) => !used.has(p.id)).slice(0, 15 - own.length)];
}

function toPublicInnings(inn: MatchSimState['innings1'] | null): MatchInningsPublicState | null {
  if (!inn) return null;
  const { currentOverTactic: _t, currentOverPlacement: _p, ...rest } = inn;
  return {
    ...rest,
    extras: { ...rest.extras },
    batters: { ...rest.batters },
    bowlers: { ...rest.bowlers },
    unusedBatterIds: [...rest.unusedBatterIds],
  };
}

const cskSquad = pickSquad('CSK');
const miSquad = pickSquad('MI');
const rcbSquad = pickSquad('RCB');
const kkrSquad = pickSquad('KKR');

const cskXI = buildOptimalLegalXI(cskSquad, 4);
const miXI = buildOptimalLegalXI(miSquad, 4);
const rcbXI = buildOptimalLegalXI(rcbSquad, 4);
const kkrXI = buildOptimalLegalXI(kkrSquad, 4);

// Simulate a real match & capture snapshots at each phase
const sim = createMatchSimulation({
  matchId: 'TEST-T1-M1',
  seed: 'BIDXI-TEST-MATCH-2026',
  teamA: { teamCode: 'CSK', xi: cskXI },
  teamB: { teamCode: 'MI', xi: miXI },
  battingFirstCode: 'CSK',
  pitch: 'SPIN_FRIENDLY',
  dewSecondInnings: true,
});

const aiRng = new SeededRng('BIDXI-TEST-AI-2026');
const cloneSim = (s: MatchSimState): MatchSimState => JSON.parse(JSON.stringify(s));

const simOpeners = cloneSim(sim);
let simMid: MatchSimState | null = null;
let midBalls: BallEvent[] = [];
let simWicket: MatchSimState | null = null;
let wicketBalls: BallEvent[] = [];
let simInningsBreak: MatchSimState | null = null;
let fourBall: BallEvent | null = null;
let sixBall: BallEvent | null = null;
let fourSnapshot: MatchSimState | null = null;
let sixSnapshot: MatchSimState | null = null;

let guard = 0;
while (sim.phase !== 'COMPLETED' && guard < 250) {
  guard++;
  if (sim.phase === 'INNINGS_BREAK' || sim.phase === 'SUPER_OVER_PREP') {
    if (sim.phase === 'INNINGS_BREAK' && !simInningsBreak) simInningsBreak = cloneSim(sim);
    startSecondInnings(sim);
    continue;
  }
  const inn = getActiveInnings(sim);
  if (!inn) break;
  const dec = chooseAiOverDecisions(sim, inn, aiRng);
  const bt = getTeamSetup(sim, inn.battingTeamCode);
  const nextBatterId =
    inn.strikerId && inn.nonStrikerId ? undefined : autoSelectNextBatter(inn, bt) ?? undefined;
  const step = simulateOverSegment(sim, { ...dec, nextBatterId });

  for (const b of step.balls) {
    if (b.isBoundary && !b.isSix && !fourBall) {
      fourBall = b;
      fourSnapshot = cloneSim(sim);
    }
    if (b.isSix && !sixBall) {
      sixBall = b;
      sixSnapshot = cloneSim(sim);
    }
  }
  if (step.needsNextBatter && !simWicket) {
    simWicket = cloneSim(sim);
    wicketBalls = step.balls;
  }
  if (sim.phase === 'FIRST_INNINGS' && inn.legalBalls >= 84 && !simMid && !step.needsNextBatter) {
    simMid = cloneSim(sim);
    midBalls = step.balls;
  }
}

const match1Result = extractMatchFixtureResult(sim);

// Build 4-team tournament with Match 1 completed, Match 2 completed, Match 3 live
let trn = createTournamentState({
  tournamentId: 'TEST-T1',
  teamCodes: ['CSK', 'RCB', 'KKR', 'MI'],
});
trn = recordTournamentMatchResult(trn, trn.fixtures[0].matchId, match1Result, extractMatchScorecardSnapshot(sim));

const fx1 = trn.fixtures[1];
const xiMap: Record<string, typeof cskXI> = { CSK: cskXI, MI: miXI, RCB: rcbXI, KKR: kkrXI };
const sim2 = createMatchSimulation({
  matchId: fx1.matchId,
  seed: 'BIDXI-TEST-M2',
  teamA: { teamCode: fx1.teamACode!, xi: xiMap[fx1.teamACode!] },
  teamB: { teamCode: fx1.teamBCode!, xi: xiMap[fx1.teamBCode!] },
  battingFirstCode: fx1.teamACode!,
  pitch: 'BALANCED',
});
while (sim2.phase !== 'COMPLETED') {
  if (sim2.phase === 'INNINGS_BREAK' || sim2.phase === 'SUPER_OVER_PREP') {
    startSecondInnings(sim2);
    continue;
  }
  const inn = getActiveInnings(sim2)!;
  const dec = chooseAiOverDecisions(sim2, inn, aiRng);
  const bt = getTeamSetup(sim2, inn.battingTeamCode);
  const nb = inn.strikerId && inn.nonStrikerId ? undefined : autoSelectNextBatter(inn, bt) ?? undefined;
  simulateOverSegment(sim2, { ...dec, nextBatterId: nb });
}
trn = recordTournamentMatchResult(trn, fx1.matchId, extractMatchFixtureResult(sim2), extractMatchScorecardSnapshot(sim2));
trn.fixtures[2].status = 'IN_PROGRESS';

const fx2 = trn.fixtures[2];
const sim3Live = createMatchSimulation({
  matchId: fx2.matchId,
  seed: 'BIDXI-TEST-M3',
  teamA: { teamCode: fx2.teamACode!, xi: xiMap[fx2.teamACode!] },
  teamB: { teamCode: fx2.teamBCode!, xi: xiMap[fx2.teamBCode!] },
  battingFirstCode: fx2.teamACode!,
  pitch: 'FLAT',
});
for (let o = 0; o < 5; o++) {
  const inn = getActiveInnings(sim3Live)!;
  const dec = chooseAiOverDecisions(sim3Live, inn, aiRng);
  const bt = getTeamSetup(sim3Live, inn.battingTeamCode);
  const nb = inn.strikerId && inn.nonStrikerId ? undefined : autoSelectNextBatter(inn, bt) ?? undefined;
  simulateOverSegment(sim3Live, { ...dec, nextBatterId: nb });
}

function makePublicMatch(
  s: MatchSimState,
  overrides: Partial<MatchPublicState> = {}
): MatchPublicState {
  return {
    matchId: s.matchId,
    roundNumber: 1,
    round: 'LEAGUE',
    label: 'Match 1',
    teamACode: s.teamA.teamCode,
    teamBCode: s.teamB.teamCode,
    turnId: 5,
    turnState: 'OVER_LOCK',
    phase: s.phase,
    isPlayoff: false,
    pitch: s.pitch,
    dewSecondInnings: s.dewSecondInnings,
    tossWinnerCode: s.battingFirstCode,
    tossDecision: 'BAT',
    battingFirstCode: s.battingFirstCode,
    bowlingFirstCode: s.bowlingFirstCode,
    xiPrepEndsAt: null,
    turnEndsAt: Date.now() + 14000,
    revealEndsAt: null,
    revealBallCount: 0,
    pausedRemainingMs: null,
    xiSubmitted: { teamA: true, teamB: true },
    submittedXIs: {
      [s.teamA.teamCode]: s.teamA.xi.map((p) => p.id),
      [s.teamB.teamCode]: s.teamB.xi.map((p) => p.id),
    },
    battingLocked: false,
    bowlingLocked: false,
    autoPlayVotes: [],
    innings1: toPublicInnings(s.innings1),
    innings2: toPublicInnings(s.innings2),
    superOverCount: 0,
    superOver1: null,
    superOver2: null,
    overSummaries: s.overSummaries,
    recentBalls: [],
    result: null,
    ...overrides,
  };
}

const baseRoomState: RoomState = {
  roomId: 'room_test',
  roomCode: 'TEST01',
  phase: 'TOURNAMENT',
  hostId: 'u_csk',
  config: {
    startingPurseCr: 100,
    bidTimerSeconds: 15,
    minSquadSize: 11,
    maxSquadSize: 18,
    maxOverseas: 8,
    bidIncrementLakhs: 20,
  },
  participants: {
    u_csk: {
      userId: 'u_csk',
      username: 'CaptainCSK',
      role: 'HOST',
      teamCode: 'CSK',
      teamName: 'CSK',
      isHost: true,
      isReady: true,
      connected: true,
      joinedAt: Date.now(),
    },
    u_mi: {
      userId: 'u_mi',
      username: 'CaptainMI',
      role: 'PARTICIPANT',
      teamCode: 'MI',
      teamName: 'MI',
      isHost: false,
      isReady: true,
      connected: true,
      joinedAt: Date.now(),
    },
  },
  teamAssignments: { CSK: 'u_csk', MI: 'u_mi', RCB: 'u_rcb', KKR: 'u_kkr' },
  teamRosters: {
    CSK: { teamCode: 'CSK', purseRemainingLakhs: 1200, players: cskSquad.map((p) => ({ player: p, priceLakhs: 200 })) },
    MI: { teamCode: 'MI', purseRemainingLakhs: 1400, players: miSquad.map((p) => ({ player: p, priceLakhs: 200 })) },
    RCB: { teamCode: 'RCB', purseRemainingLakhs: 1100, players: rcbSquad.map((p) => ({ player: p, priceLakhs: 200 })) },
    KKR: { teamCode: 'KKR', purseRemainingLakhs: 1000, players: kkrSquad.map((p) => ({ player: p, priceLakhs: 200 })) },
  },
  currentLotIndex: 0,
  tournament: trn,
  activeMatches: {},
  soldLog: [],
};

const userCSK: AuthenticatedUser = { id: 'u_csk', username: 'CaptainCSK', discriminator: '0' };
const userMI: AuthenticatedUser = { id: 'u_mi', username: 'CaptainMI', discriminator: '0' };
const userSpec: AuthenticatedUser = { id: 'u_spec', username: 'Spectator', discriminator: '0' };

export type TestScenario =
  | 'toss'
  | 'xi'
  | 'openers-bowler'
  | 'each-over-bat'
  | 'each-over-bowl'
  | 'four'
  | 'six'
  | 'wicket'
  | 'innings-break'
  | 'result'
  | 'scorecard'
  | 'standings'
  | 'fixtures'
  | 'spectator'
  | 'reconnect';

function buildScenario(scenario: TestScenario): {
  user: AuthenticatedUser;
  roomState: RoomState;
  wsConnected: boolean;
  autoClickText?: string;
} {
  const rs: RoomState = { ...baseRoomState };

  if (scenario === 'toss') {
    const m = makePublicMatch(simOpeners, {
      turnState: 'TOSS',
      phase: 'TOSS',
      turnId: 1,
      tossWinnerCode: 'CSK',
      tossDecision: null,
      battingFirstCode: null,
      bowlingFirstCode: null,
      innings1: null,
      innings2: null,
      turnEndsAt: Date.now() + 14000,
    });
    rs.activeMatches = { [m.matchId]: m };
    return { user: userCSK, roomState: rs, wsConnected: true };
  }

  if (scenario === 'xi') {
    localStorage.setItem(
      'bidxi_xi_draft_TEST01_TEST-T1-M1_CSK',
      JSON.stringify({ playerIds: cskXI.map((p) => p.id) })
    );
    const m = makePublicMatch(simOpeners, {
      turnState: 'XI_PREP',
      phase: 'XI_PREP',
      xiPrepEndsAt: Date.now() + 42000,
      turnEndsAt: null,
      xiSubmitted: { teamA: false, teamB: true },
      submittedXIs: {},
      innings1: null,
    });
    rs.activeMatches = { [m.matchId]: m };
    return { user: userCSK, roomState: rs, wsConnected: true };
  }

  if (scenario === 'openers-bowler') {
    const m = makePublicMatch(simOpeners, { battingLocked: true });
    rs.activeMatches = { [m.matchId]: m };
    return { user: userMI, roomState: rs, wsConnected: true };
  }

  if (scenario === 'each-over-bat') {
    const s = simMid ?? simOpeners;
    const m = makePublicMatch(s, { recentBalls: midBalls });
    rs.activeMatches = { [m.matchId]: m };
    return { user: userCSK, roomState: rs, wsConnected: true };
  }

  if (scenario === 'each-over-bowl') {
    const s = simMid ?? simOpeners;
    const m = makePublicMatch(s, { recentBalls: midBalls, battingLocked: true });
    rs.activeMatches = { [m.matchId]: m };
    return { user: userMI, roomState: rs, wsConnected: true };
  }

  if (scenario === 'four') {
    const s = fourSnapshot ?? simMid ?? simOpeners;
    const m = makePublicMatch(s, {
      recentBalls: fourBall ? [fourBall] : [],
      revealEndsAt: Date.now() + 4000,
      revealBallCount: 1,
    });
    rs.activeMatches = { [m.matchId]: m };
    return { user: userCSK, roomState: rs, wsConnected: true };
  }

  if (scenario === 'six') {
    const s = sixSnapshot ?? simMid ?? simOpeners;
    const m = makePublicMatch(s, {
      recentBalls: sixBall ? [sixBall] : [],
      revealEndsAt: Date.now() + 4000,
      revealBallCount: 1,
    });
    rs.activeMatches = { [m.matchId]: m };
    return { user: userCSK, roomState: rs, wsConnected: true };
  }

  if (scenario === 'wicket') {
    const s = simWicket ?? simMid ?? simOpeners;
    const m = makePublicMatch(s, {
      turnState: 'BATTER_LOCK',
      recentBalls: wicketBalls,
    });
    rs.activeMatches = { [m.matchId]: m };
    return { user: userCSK, roomState: rs, wsConnected: true };
  }

  if (scenario === 'innings-break') {
    const ib = simInningsBreak ?? sim;
    const ibWith2 = cloneSim(ib);
    startSecondInnings(ibWith2);
    const m = makePublicMatch(ibWith2);
    rs.activeMatches = { [m.matchId]: m };
    return { user: userCSK, roomState: rs, wsConnected: true };
  }

  if (scenario === 'result') {
    const m = makePublicMatch(sim, {
      turnState: 'COMPLETED',
      phase: 'COMPLETED',
      result: match1Result,
    });
    rs.activeMatches = { [m.matchId]: m };
    return { user: userCSK, roomState: rs, wsConnected: true };
  }

  if (scenario === 'scorecard' || scenario === 'standings' || scenario === 'fixtures') {
    const m = makePublicMatch(sim, {
      turnState: 'COMPLETED',
      phase: 'COMPLETED',
      result: match1Result,
    });
    rs.activeMatches = { [m.matchId]: m };
    return {
      user: userCSK,
      roomState: rs,
      wsConnected: true,
      autoClickText:
        scenario === 'scorecard' ? 'CARD' : scenario === 'standings' ? 'TABLE' : 'FIXTURES',
    };
  }

  if (scenario === 'spectator') {
    const m = makePublicMatch(sim3Live, {
      roundNumber: 2,
      label: 'Match 3',
      battingLocked: true,
      bowlingLocked: false,
    });
    rs.activeMatches = { [m.matchId]: m };
    return { user: userSpec, roomState: rs, wsConnected: true };
  }

  // reconnect
  const s = simMid ?? simOpeners;
  const m = makePublicMatch(s, {
    recentBalls: midBalls,
    pausedRemainingMs: 11000,
    turnEndsAt: null,
  });
  rs.activeMatches = { [m.matchId]: m };
  rs.isPaused = true;
  return { user: userCSK, roomState: rs, wsConnected: false };
}

const HarnessApp: React.FC = () => {
  const initial = (new URLSearchParams(location.search).get('screen') as TestScenario) || 'each-over-bat';
  const [scenario, setScenario] = useState<TestScenario>(initial);
  const [renderKey, setRenderKey] = useState(0);

  useEffect(() => {
    (window as any).__setTestScreen = (next: TestScenario) => {
      setScenario(next);
      setRenderKey((k) => k + 1);
    };
  }, []);

  const built = buildScenario(scenario);

  useEffect(() => {
    if (!built.autoClickText) return;
    const t = setTimeout(() => {
      const btn = Array.from(document.querySelectorAll('button')).find((b) => {
        const txt = b.textContent?.trim() ?? '';
        return txt === built.autoClickText || (built.autoClickText === 'FIXTURES' && txt.startsWith('FIXTURES'));
      });
      btn?.click();
    }, 50);
    return () => clearTimeout(t);
  }, [scenario, renderKey, built.autoClickText]);

  return (
    <div style={{ width: '100vw', height: '100dvh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <TournamentStage
        key={`${scenario}-${renderKey}`}
        user={built.user}
        roomClient={null}
        roomState={built.roomState}
        wsConnected={built.wsConnected}
        onReturnHome={() => {}}
      />
    </div>
  );
};

ReactDOM.createRoot(document.getElementById('root')!).render(<HarnessApp />);
