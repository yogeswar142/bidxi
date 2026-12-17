import {
  BallEvent,
  BattingTactic,
  BowlingPlacement,
  MatchInningsPublicState,
  MatchPublicState,
  Player,
  RoomState,
  TournamentFixture,
  toSimPlayer,
} from '@ipl-mock-auction/shared';

export const BATTING_TACTICS_META: ReadonlyArray<{
  id: BattingTactic;
  keyChar: 'D' | 'L' | 'S' | 'B';
  label: string;
  hint: string;
}> = [
  { id: 'Loft', keyChar: 'L', label: 'LOFT', hint: 'Aerial 4/6 push · Med risk' },
  { id: 'Drive', keyChar: 'D', label: 'DRIVE', hint: 'Clean timing · 1s & 4s' },
  { id: 'Slog', keyChar: 'S', label: 'SLOG', hint: 'Max power · High risk' },
  { id: 'Defend', keyChar: 'B', label: 'DEFEND', hint: 'Protect wicket · Rotate' },
];

export const BOWLING_PLANS_META: ReadonlyArray<{
  id: BowlingPlacement;
  keyChar: 'A' | 'B' | 'C';
  label: string;
  hint: string;
}> = [
  { id: 'Attacking', keyChar: 'A', label: 'ATTACK', hint: 'Catching ring · Hunt wickets' },
  { id: 'Balanced', keyChar: 'B', label: 'BALANCED', hint: '5-4 split · Control & strike' },
  { id: 'Defending', keyChar: 'C', label: 'CONTAIN', hint: 'Deep fence · Save 4s/6s' },
];

export function formatOversText(legalBalls: number): string {
  const ov = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${ov}.${rem}`;
}

export function formatOversLeft(legalBalls: number, maxBowlerOvers: number): string {
  const remBalls = Math.max(0, maxBowlerOvers * 6 - legalBalls);
  return `${Math.floor(remBalls / 6)}.${remBalls % 6}/${maxBowlerOvers} ov left`;
}

export function formatStandingNrr(nrr: number): string {
  const formatted = nrr.toFixed(3);
  return nrr > 0 ? `+${formatted}` : formatted;
}

export function formatTeamScoreSummary(score: {
  runs: number;
  wickets: number;
  legalBalls: number;
}): string {
  return `${score.runs}/${score.wickets} (${formatOversText(score.legalBalls)})`;
}

export function formatPitchLabel(pitch: MatchPublicState['pitch']): string {
  switch (pitch) {
    case 'FLAT':
      return 'FLAT';
    case 'SPIN_FRIENDLY':
      return 'SPIN';
    case 'SEAMING':
      return 'SEAM';
    case 'BALANCED':
    default:
      return 'BALANCED';
  }
}

export function formatPlayerRoleStyle(player: Player): string {
  const sim = toSimPlayer(player);
  const sr = player.subRole || sim.subRole;
  if (sr === 'FAST') return 'FAST BOWLER';
  if (sr === 'SPIN') return 'SPIN BOWLER';
  if (sr === 'AR') return `ALL-ROUNDER · ${sim.attrs.bowlingKind}`;
  if (sr === 'WK') return 'WICKET-KEEPER';
  if (sim.attrs.canBowl) return `BATTER · ${sim.attrs.bowlingKind}`;
  return 'BATTER';
}

export function formatBowlerFiguresShort(
  stats: { legalBalls: number; runsConceded: number; wickets: number; wides: number; noBalls: number } | undefined
): string {
  if (!stats || (stats.legalBalls === 0 && stats.wides === 0 && stats.noBalls === 0)) {
    return '0w-0r · Yet to bowl';
  }
  return `${stats.wickets}w-${stats.runsConceded}r (${formatOversText(stats.legalBalls)} ov)`;
}

export function formatBowlerFiguresLine(
  stats:
    | { legalBalls: number; maidens: number; runsConceded: number; wickets: number; wides: number; noBalls: number }
    | undefined
): string {
  if (!stats || (stats.legalBalls === 0 && stats.wides === 0 && stats.noBalls === 0)) {
    return 'Yet to bowl';
  }
  return `${formatOversText(stats.legalBalls)}-${stats.maidens}-${stats.runsConceded}-${stats.wickets}`;
}

export function formatBallChip(
  b: BallEvent
): { label: string; tone: 'dot' | 'run' | 'four' | 'six' | 'wicket' | 'extra' } {
  if (b.isWicket) return { label: 'W', tone: 'wicket' };
  if (b.extraType === 'WIDE') return { label: b.runsTotal > 1 ? `${b.runsTotal}Wd` : 'Wd', tone: 'extra' };
  if (b.extraType === 'NO_BALL') return { label: b.runsTotal > 1 ? `${b.runsTotal}Nb` : 'Nb', tone: 'extra' };
  if (b.extraType === 'BYE') return { label: `${b.runsTotal}B`, tone: 'extra' };
  if (b.extraType === 'LEG_BYE') return { label: `${b.runsTotal}Lb`, tone: 'extra' };
  if (b.isSix) return { label: '6', tone: 'six' };
  if (b.isBoundary) return { label: '4', tone: 'four' };
  if (b.runsTotal === 0) return { label: '0', tone: 'dot' };
  return { label: String(b.runsTotal), tone: 'run' };
}

export function getBowlerDisabledReason(
  player: Player,
  innings: MatchInningsPublicState
): string | null {
  const sim = toSimPlayer(player);
  if (!sim.attrs.canBowl) {
    return 'Disabled: Non-bowler (BAT/WK specialist)';
  }
  const st = innings.bowlers?.[player.id];
  const legalBalls = st ? st.legalBalls : 0;
  if (legalBalls >= innings.maxBowlerOvers * 6) {
    return `Disabled: Max ${innings.maxBowlerOvers}.0 overs completed`;
  }
  if (!innings.isSuperOver && innings.lastOverBowlerId === player.id) {
    const prevOver = Math.max(1, Math.floor(innings.legalBalls / 6));
    return `Disabled: Bowled over ${prevOver} (no consecutive overs)`;
  }
  return null;
}

export function resolveAuthoritativeInnings(m: MatchPublicState): MatchInningsPublicState | null {
  if (m.phase === 'SUPER_OVER_SECOND') return m.superOver2 ?? m.superOver1 ?? m.innings2 ?? m.innings1;
  if (m.phase === 'SUPER_OVER_FIRST' || m.phase === 'SUPER_OVER_PREP') return m.superOver1 ?? m.innings2 ?? m.innings1;
  if (m.phase === 'SECOND_INNINGS' || m.phase === 'INNINGS_BREAK') return m.innings2 ?? m.innings1;
  if (m.phase === 'COMPLETED') return m.superOver2 ?? m.superOver1 ?? m.innings2 ?? m.innings1;
  return m.innings1;
}

export function resolveRevealTargetInnings(
  m: MatchPublicState,
  balls: BallEvent[]
): MatchInningsPublicState | null {
  const first = balls[0];
  if (first) {
    if (first.isSuperOver) {
      return first.innings === 1 ? m.superOver1 : m.superOver2;
    }
    return first.innings === 1 ? m.innings1 : m.innings2;
  }
  return resolveAuthoritativeInnings(m);
}

export function completedMatchFromFixture(fx: TournamentFixture): MatchPublicState | null {
  if (fx.status !== 'COMPLETED' || !fx.result || !fx.teamACode || !fx.teamBCode) {
    return null;
  }
  const sc = fx.scorecard;
  const toPublic = (
    inn: NonNullable<TournamentFixture['scorecard']>['innings1'] | null | undefined
  ): MatchInningsPublicState | null => {
    if (!inn) return null;
    const { currentOverTactic: _t, currentOverPlacement: _p, ...rest } = inn as any;
    return rest;
  };
  return {
    matchId: fx.matchId,
    roundNumber: fx.roundNumber,
    round: fx.round,
    label: fx.label,
    teamACode: fx.teamACode,
    teamBCode: fx.teamBCode,
    turnId: 0,
    turnState: 'COMPLETED',
    phase: 'COMPLETED',
    isPlayoff: fx.round !== 'LEAGUE',
    pitch: sc?.pitch ?? null,
    dewSecondInnings: sc?.dewSecondInnings ?? false,
    tossWinnerCode: sc?.tossWinnerCode ?? null,
    tossDecision: sc?.tossDecision ?? null,
    battingFirstCode: sc?.battingFirstCode ?? fx.teamACode,
    bowlingFirstCode: sc?.bowlingFirstCode ?? fx.teamBCode,
    xiPrepEndsAt: null,
    turnEndsAt: null,
    revealEndsAt: null,
    revealBallCount: 0,
    pausedRemainingMs: null,
    xiSubmitted: { teamA: true, teamB: true },
    submittedXIs: {},
    battingLocked: true,
    bowlingLocked: true,
    autoPlayVotes: [],
    innings1: toPublic(sc?.innings1),
    innings2: toPublic(sc?.innings2),
    superOverCount: sc?.superOverCount ?? 0,
    superOver1: toPublic(sc?.superOver1),
    superOver2: toPublic(sc?.superOver2),
    overSummaries: sc?.overSummaries ?? [],
    recentBalls: [],
    result: fx.result,
  };
}

export interface OrangeCapLeader {
  playerId: string;
  name: string;
  teamCode: string;
  innings: number;
  notOuts: number;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  highestRuns: number;
  highestNotOut: boolean;
  strikeRate: number;
}

export interface PurpleCapLeader {
  playerId: string;
  name: string;
  teamCode: string;
  innings: number;
  legalBalls: number;
  runsConceded: number;
  wickets: number;
  bestWickets: number;
  bestRuns: number;
  economy: number;
}

export function computeTournamentCapLeaderboards(roomState: RoomState): {
  orangeCap: OrangeCapLeader[];
  purpleCap: PurpleCapLeader[];
} {
  const batters = new Map<string, OrangeCapLeader>();
  const bowlers = new Map<string, PurpleCapLeader>();
  const processedMatchIds = new Set<string>();

  const ingestInnings = (inn: {
    battingTeamCode: string;
    bowlingTeamCode: string;
    isSuperOver?: boolean;
    batters?: Record<string, { playerId: string; name: string; runs: number; balls: number; fours: number; sixes: number; isOut: boolean }>;
    bowlers?: Record<string, { playerId: string; name: string; legalBalls: number; runsConceded: number; wickets: number; wides: number; noBalls: number }>;
  } | null | undefined) => {
    if (!inn || inn.isSuperOver) return;

    for (const bt of Object.values(inn.batters || {})) {
      if (bt.balls === 0 && bt.runs === 0 && !bt.isOut) continue;
      const key = `${inn.battingTeamCode}:${bt.playerId}`;
      const existing = batters.get(key);
      if (!existing) {
        batters.set(key, {
          playerId: bt.playerId,
          name: bt.name,
          teamCode: inn.battingTeamCode,
          innings: 1,
          notOuts: bt.isOut ? 0 : 1,
          runs: bt.runs,
          balls: bt.balls,
          fours: bt.fours,
          sixes: bt.sixes,
          highestRuns: bt.runs,
          highestNotOut: !bt.isOut,
          strikeRate: bt.balls > 0 ? Number(((bt.runs * 100) / bt.balls).toFixed(1)) : 0,
        });
      } else {
        existing.innings += 1;
        if (!bt.isOut) existing.notOuts += 1;
        existing.runs += bt.runs;
        existing.balls += bt.balls;
        existing.fours += bt.fours;
        existing.sixes += bt.sixes;
        if (
          bt.runs > existing.highestRuns ||
          (bt.runs === existing.highestRuns && !bt.isOut && !existing.highestNotOut)
        ) {
          existing.highestRuns = bt.runs;
          existing.highestNotOut = !bt.isOut;
        }
        existing.strikeRate =
          existing.balls > 0 ? Number(((existing.runs * 100) / existing.balls).toFixed(1)) : 0;
      }
    }

    for (const bw of Object.values(inn.bowlers || {})) {
      if (bw.legalBalls === 0 && bw.wides === 0 && bw.noBalls === 0 && bw.wickets === 0) continue;
      const key = `${inn.bowlingTeamCode}:${bw.playerId}`;
      const existing = bowlers.get(key);
      if (!existing) {
        bowlers.set(key, {
          playerId: bw.playerId,
          name: bw.name,
          teamCode: inn.bowlingTeamCode,
          innings: 1,
          legalBalls: bw.legalBalls,
          runsConceded: bw.runsConceded,
          wickets: bw.wickets,
          bestWickets: bw.wickets,
          bestRuns: bw.runsConceded,
          economy: bw.legalBalls > 0 ? Number(((bw.runsConceded * 6) / bw.legalBalls).toFixed(2)) : 999,
        });
      } else {
        existing.innings += 1;
        existing.legalBalls += bw.legalBalls;
        existing.runsConceded += bw.runsConceded;
        existing.wickets += bw.wickets;
        if (
          bw.wickets > existing.bestWickets ||
          (bw.wickets === existing.bestWickets && bw.runsConceded < existing.bestRuns)
        ) {
          existing.bestWickets = bw.wickets;
          existing.bestRuns = bw.runsConceded;
        }
        existing.economy =
          existing.legalBalls > 0
            ? Number(((existing.runsConceded * 6) / existing.legalBalls).toFixed(2))
            : 999;
      }
    }
  };

  for (const fx of roomState.tournament?.fixtures || []) {
    if (fx.scorecard) {
      processedMatchIds.add(fx.matchId);
      ingestInnings(fx.scorecard.innings1);
      ingestInnings(fx.scorecard.innings2);
    }
  }

  for (const m of Object.values(roomState.activeMatches || {})) {
    if (processedMatchIds.has(m.matchId)) continue;
    ingestInnings(m.innings1);
    ingestInnings(m.innings2);
  }

  const orangeCap = Array.from(batters.values())
    .filter((b) => b.runs > 0)
    .sort(
      (a, b) =>
        b.runs - a.runs ||
        b.strikeRate - a.strikeRate ||
        b.sixes - a.sixes ||
        a.name.localeCompare(b.name)
    )
    .slice(0, 10);

  const purpleCap = Array.from(bowlers.values())
    .filter((b) => b.wickets > 0)
    .sort(
      (a, b) =>
        b.wickets - a.wickets ||
        a.economy - b.economy ||
        a.runsConceded - b.runsConceded ||
        b.legalBalls - a.legalBalls ||
        a.name.localeCompare(b.name)
    )
    .slice(0, 10);

  return { orangeCap, purpleCap };
}
