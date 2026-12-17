import {
  BallEvent,
  BattingTactic,
  BowlingPlacement,
  MatchInningsPublicState,
  MatchPublicState,
  Player,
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
