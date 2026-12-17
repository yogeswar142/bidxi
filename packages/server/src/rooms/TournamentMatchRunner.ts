import {
  BallEvent,
  BatterInningsStats,
  BattingTactic,
  BowlerInningsStats,
  BowlingPlacement,
  MatchInningsDelta,
  MatchInningsPublicState,
  MatchPublicState,
  MatchSimState,
  MatchTossDecision,
  MatchTurnState,
  OverSummary,
  PITCH_TYPES,
  PitchType,
  Player,
  RoomState,
  SeededRng,
  TOURNAMENT_MAX_OVERSEAS_XI,
  TournamentFixture,
  TournamentFixtureResult,
  TournamentState,
  autoSelectBowler,
  autoSelectNextBatter,
  buildOptimalLegalXI,
  chooseAiOverDecisions,
  createMatchSimulation,
  extractMatchFixtureResult,
  extractMatchScorecardSnapshot,
  getActiveInnings,
  getEligibleBowlers,
  getRoundPlayableFixtures,
  getTeamSetup,
  recordTournamentMatchResult,
  simulateOverSegment,
  startSecondInnings,
  toSimPlayer,
  validateMatchXI,
} from '@ipl-mock-auction/shared';
import type { CompactActiveMatchPersistence } from '../db/roomsRepository.js';

export interface TournamentRunnerTimingOptions {
  xiPrepSeconds: number;
  matchTurnSeconds: number;
  nextBatterSeconds: number;
  perBallRevealMs?: number;
}

export interface TournamentHostCallbacks {
  getState: () => RoomState;
  isDisposed: () => boolean;
  isUserConnected: (userId: string) => boolean;
  broadcast: (msg: any) => void;
  sendToUser: (userId: string, msg: any) => void;
  persistImmediate: (reason: string) => void;
  scheduleDebouncedPersist: (reason: string) => void;
  onTournamentCompleted: (tournament: TournamentState) => void;
}

type ActiveInningsKey = 'innings1' | 'innings2' | 'superOver1' | 'superOver2';

interface PendingBattingLock {
  turnId: number;
  tactic: BattingTactic;
  nextBatterId?: string;
}

interface PendingBowlingLock {
  turnId: number;
  bowlerId: string;
  placement: BowlingPlacement;
}

interface RuntimeMatch {
  matchId: string;
  roundNumber: number;
  round: TournamentFixture['round'];
  label: string;
  teamACode: string;
  teamBCode: string;
  turnId: number;
  turnState: MatchTurnState;
  isPlayoff: boolean;
  xiPrepEndsAt: number | null;
  turnEndsAt: number | null;
  revealEndsAt: number | null;
  revealBallCount: number;
  pausedRemainingMs: number | null;
  pausedRevealRemainingMs: number | null;
  submittedXIs: Record<string, string[]>;
  pitch: PitchType | null;
  dewSecondInnings: boolean;
  tossWinnerCode: string | null;
  tossDecision: MatchTossDecision | null;
  battingLock: PendingBattingLock | null;
  bowlingLock: PendingBowlingLock | null;
  autoPlayVotes: Set<string>;
  simState: MatchSimState | null;
  recentBalls: BallEvent[];
  timer: ReturnType<typeof setTimeout> | null;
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

function toWireBallEvent(ball: BallEvent): BallEvent {
  if (!ball.commentary) return ball;
  const { templateId: _t, extraTemplateIds: _e, vars: _v, ...rest } = ball;
  return rest;
}

function getActiveInningsKey(sim: MatchSimState): ActiveInningsKey | null {
  switch (sim.phase) {
    case 'FIRST_INNINGS':
      return 'innings1';
    case 'SECOND_INNINGS':
      return 'innings2';
    case 'SUPER_OVER_FIRST':
      return 'superOver1';
    case 'SUPER_OVER_SECOND':
      return 'superOver2';
    default:
      return null;
  }
}

export class TournamentMatchRunner {
  private matches = new Map<string, RuntimeMatch>();
  private readonly callbacks: TournamentHostCallbacks;
  private readonly timing: TournamentRunnerTimingOptions;

  constructor(callbacks: TournamentHostCallbacks, timing: TournamentRunnerTimingOptions) {
    this.callbacks = callbacks;
    this.timing = timing;
  }

  public disposeTimers(): void {
    for (const m of this.matches.values()) {
      if (m.timer) {
        clearTimeout(m.timer);
        m.timer = null;
      }
    }
  }

  public reset(): void {
    this.disposeTimers();
    this.matches.clear();
  }

  public startTournament(tournament: TournamentState): void {
    this.reset();
    const state = this.callbacks.getState();
    state.phase = 'TOURNAMENT';
    state.isPaused = false;
    state.restoredPauseNotice = false;
    state.pausedRemainingMs = null;

    const roundFixtures = getRoundPlayableFixtures(tournament);
    const roundIds = new Set(roundFixtures.map((f) => f.matchId));
    state.tournament = {
      ...tournament,
      fixtures: tournament.fixtures.map((f) =>
        roundIds.has(f.matchId) ? { ...f, status: 'IN_PROGRESS' } : f
      ),
    };

    const activeMatches: Record<string, MatchPublicState> = {};
    for (const fx of roundFixtures) {
      const m = this.createRuntimeMatchForFixture(fx);
      this.matches.set(fx.matchId, m);
      activeMatches[fx.matchId] = this.toPublicMatch(m);
    }
    state.activeMatches = { ...activeMatches };

    this.callbacks.broadcast({
      type: 'TOURNAMENT_STARTED',
      tournament: state.tournament,
      activeMatches,
    });
    this.callbacks.persistImmediate('tournament_started');

    for (const m of this.matches.values()) {
      this.scheduleMatchTimer(m);
    }
  }

  public toPersistenceMap(): Record<string, CompactActiveMatchPersistence> | null {
    if (this.matches.size === 0) return null;
    const out: Record<string, CompactActiveMatchPersistence> = {};
    for (const [matchId, m] of this.matches.entries()) {
      out[matchId] = {
        matchId: m.matchId,
        roundNumber: m.roundNumber,
        round: m.round,
        label: m.label,
        teamACode: m.teamACode,
        teamBCode: m.teamBCode,
        turnId: m.turnId,
        turnState: m.turnState,
        isPlayoff: m.isPlayoff,
        xiPrepEndsAt: m.xiPrepEndsAt,
        turnEndsAt: m.turnEndsAt,
        pausedRemainingMs: m.pausedRemainingMs,
        submittedXIs: { ...m.submittedXIs },
        pitch: m.pitch,
        dewSecondInnings: m.dewSecondInnings,
        tossWinnerCode: m.tossWinnerCode,
        tossDecision: m.tossDecision,
        battingLock: m.battingLock ? { ...m.battingLock } : null,
        bowlingLock: m.bowlingLock ? { ...m.bowlingLock } : null,
        autoPlayVotes: Array.from(m.autoPlayVotes),
        simState: m.simState,
        recentBalls: m.recentBalls,
      };
    }
    return out;
  }

  public restoreFromPersistence(
    activeMatchSims: Record<string, CompactActiveMatchPersistence> | null | undefined,
    docUpdatedAtMs: number
  ): void {
    this.reset();
    if (!activeMatchSims) return;

    const state = this.callbacks.getState();
    const publicMap: Record<string, MatchPublicState> = {};

    for (const [matchId, p] of Object.entries(activeMatchSims)) {
      const deadline = p.turnState === 'XI_PREP' ? p.xiPrepEndsAt : p.turnEndsAt;
      const defaultMs = this.getDefaultDurationMs(p.turnState);
      const restoredRem =
        p.turnState === 'COMPLETED'
          ? null
          : Math.max(
              5000,
              p.pausedRemainingMs ?? (deadline ? Math.max(0, deadline - docUpdatedAtMs) : defaultMs)
            );

      const m: RuntimeMatch = {
        matchId: p.matchId,
        roundNumber: p.roundNumber,
        round: p.round,
        label: p.label,
        teamACode: p.teamACode,
        teamBCode: p.teamBCode,
        turnId: p.turnId,
        turnState: p.turnState,
        isPlayoff: p.isPlayoff,
        xiPrepEndsAt: null,
        turnEndsAt: null,
        revealEndsAt: null,
        revealBallCount: 0,
        pausedRemainingMs: restoredRem,
        pausedRevealRemainingMs: null,
        submittedXIs: { ...(p.submittedXIs || {}) },
        pitch: p.pitch ?? null,
        dewSecondInnings: Boolean(p.dewSecondInnings),
        tossWinnerCode: p.tossWinnerCode ?? null,
        tossDecision: p.tossDecision ?? null,
        battingLock: p.battingLock ? { ...p.battingLock } : null,
        bowlingLock: p.bowlingLock ? { ...p.bowlingLock } : null,
        autoPlayVotes: new Set(p.autoPlayVotes || []),
        simState: p.simState,
        recentBalls: p.recentBalls || [],
        timer: null,
      };
      this.matches.set(matchId, m);
      publicMap[matchId] = this.toPublicMatch(m);
    }

    state.activeMatches = publicMap;
  }

  public pause(): Record<string, number> {
    const now = Date.now();
    const pausedRemainingByMatch: Record<string, number> = {};
    const state = this.callbacks.getState();

    for (const m of this.matches.values()) {
      if (m.turnState === 'COMPLETED') continue;
      if (m.timer) {
        clearTimeout(m.timer);
        m.timer = null;
      }
      const deadline = m.turnState === 'XI_PREP' ? m.xiPrepEndsAt : m.turnEndsAt;
      const remMs = deadline !== null ? Math.max(1000, deadline - now) : this.getDefaultDurationMs(m.turnState);
      const revRemMs = m.revealEndsAt !== null && m.revealEndsAt > now ? m.revealEndsAt - now : null;
      m.pausedRemainingMs = remMs;
      m.pausedRevealRemainingMs = revRemMs;
      m.xiPrepEndsAt = null;
      m.turnEndsAt = null;
      m.revealEndsAt = null;
      pausedRemainingByMatch[m.matchId] = remMs;
      if (state.activeMatches?.[m.matchId]) {
        state.activeMatches[m.matchId] = this.toPublicMatch(m);
      }
    }

    return pausedRemainingByMatch;
  }

  public resume(): Record<string, { turnEndsAt: number | null; xiPrepEndsAt: number | null; revealEndsAt: number | null }> {
    const now = Date.now();
    const deadlines: Record<string, { turnEndsAt: number | null; xiPrepEndsAt: number | null; revealEndsAt: number | null }> = {};
    const state = this.callbacks.getState();

    for (const m of this.matches.values()) {
      if (m.turnState === 'COMPLETED') continue;
      const remMs = Math.max(1000, m.pausedRemainingMs ?? this.getDefaultDurationMs(m.turnState));
      const revRemMs = m.pausedRevealRemainingMs && m.pausedRevealRemainingMs > 0 ? m.pausedRevealRemainingMs : null;
      m.pausedRemainingMs = null;
      m.pausedRevealRemainingMs = null;
      if (m.turnState === 'XI_PREP') {
        m.xiPrepEndsAt = now + remMs;
        m.turnEndsAt = null;
        m.revealEndsAt = null;
      } else {
        m.xiPrepEndsAt = null;
        m.turnEndsAt = now + remMs;
        m.revealEndsAt = revRemMs ? now + revRemMs : null;
      }
      deadlines[m.matchId] = { turnEndsAt: m.turnEndsAt, xiPrepEndsAt: m.xiPrepEndsAt, revealEndsAt: m.revealEndsAt };
      if (state.activeMatches?.[m.matchId]) {
        state.activeMatches[m.matchId] = this.toPublicMatch(m);
      }
      this.scheduleMatchTimer(m, remMs);
    }

    return deadlines;
  }

  public handleSubmitMatchXI(userId: string, matchId: string, turnId: number, playerIds: string[]): void {
    const state = this.callbacks.getState();
    const m = this.matches.get(matchId);
    if (!m || state.isPaused) return;

    const teamCode = this.getOwnedTeamInMatch(userId, m);
    if (!teamCode) {
      this.callbacks.sendToUser(userId, {
        type: 'ERROR',
        code: 'NOT_MATCH_CAPTAIN',
        message: 'Only the franchise captain can submit the Playing XI for this match.',
      });
      return;
    }

    // Silently ignore late or duplicate locks
    if (m.turnState !== 'XI_PREP' || turnId !== m.turnId || m.submittedXIs[teamCode]) {
      return;
    }

    const squad = this.getTeamPlayers(teamCode);
    const check = validateMatchXI(playerIds, squad, TOURNAMENT_MAX_OVERSEAS_XI);
    if (!check.valid) {
      this.callbacks.sendToUser(userId, {
        type: 'ERROR',
        code: 'INVALID_MATCH_XI',
        message: check.reasons[0] || 'Invalid Playing XI.',
      });
      return;
    }

    m.submittedXIs[teamCode] = [...playerIds];
    const xiSubmitted = {
      teamA: Boolean(m.submittedXIs[m.teamACode]),
      teamB: Boolean(m.submittedXIs[m.teamBCode]),
    };

    if (state.activeMatches?.[m.matchId]) {
      state.activeMatches[m.matchId].xiSubmitted = xiSubmitted;
    }

    this.callbacks.broadcast({
      type: 'MATCH_XI_LOCKED',
      matchId: m.matchId,
      turnId: m.turnId,
      teamCode,
      xiSubmitted,
    });

    if (xiSubmitted.teamA && xiSubmitted.teamB) {
      this.clearMatchTimer(m);
      this.finalizeXiPrepAndStartToss(m);
    } else {
      this.callbacks.scheduleDebouncedPersist('match_xi_locked');
    }
  }

  public handleSubmitTossDecision(
    userId: string,
    matchId: string,
    turnId: number,
    decision: MatchTossDecision
  ): void {
    const state = this.callbacks.getState();
    const m = this.matches.get(matchId);
    if (!m || state.isPaused) return;

    const teamCode = this.getOwnedTeamInMatch(userId, m);
    if (!teamCode || !m.tossWinnerCode || teamCode !== m.tossWinnerCode) {
      this.callbacks.sendToUser(userId, {
        type: 'ERROR',
        code: 'NOT_TOSS_WINNER',
        message: 'Only the toss-winning captain can choose Bat or Bowl.',
      });
      return;
    }

    if (m.turnState !== 'TOSS' || turnId !== m.turnId || m.tossDecision !== null) {
      if (m.turnState !== 'TOSS' || m.tossDecision !== null) {
        this.callbacks.sendToUser(userId, {
          type: 'ERROR',
          code: 'TOSS_ALREADY_DECIDED',
          message: 'Toss has already concluded — match play has started.',
        });
      }
      return;
    }

    this.clearMatchTimer(m);
    this.startMatchAfterToss(m, decision);
  }

  public handleSubmitBattingTactic(
    userId: string,
    matchId: string,
    turnId: number,
    tactic: BattingTactic,
    nextBatterId?: string
  ): void {
    const state = this.callbacks.getState();
    const m = this.matches.get(matchId);
    if (!m || !m.simState || state.isPaused) return;

    const innings = getActiveInnings(m.simState);
    if (!innings) return;

    const battingOwner = state.teamAssignments[innings.battingTeamCode];
    if (battingOwner !== userId) {
      this.callbacks.sendToUser(userId, {
        type: 'ERROR',
        code: 'NOT_BATTING_CAPTAIN',
        message: 'Only the batting captain can select batting tactics.',
      });
      return;
    }

    // Silently ignore late or duplicate submissions
    if (m.turnState !== 'OVER_LOCK' || turnId !== m.turnId || m.battingLock !== null) {
      return;
    }

    if (nextBatterId !== undefined) {
      if (!innings.unusedBatterIds.includes(nextBatterId)) {
        this.callbacks.sendToUser(userId, {
          type: 'ERROR',
          code: 'INVALID_BATTER',
          message: 'Selected batter is not available in the unused batting order.',
        });
        return;
      }
    }

    m.battingLock = {
      turnId: m.turnId,
      tactic,
      ...(nextBatterId ? { nextBatterId } : {}),
    };

    const battingLocked = true;
    const bowlingLocked = m.bowlingLock !== null && m.bowlingLock.turnId === m.turnId;
    if (state.activeMatches?.[m.matchId]) {
      state.activeMatches[m.matchId].battingLocked = battingLocked;
      state.activeMatches[m.matchId].bowlingLocked = bowlingLocked;
    }

    this.callbacks.broadcast({
      type: 'MATCH_TURN_LOCKED',
      matchId: m.matchId,
      turnId: m.turnId,
      side: 'BATTING',
      teamCode: innings.battingTeamCode,
      battingLocked,
      bowlingLocked,
    });

    if (bowlingLocked) {
      this.clearMatchTimer(m);
      this.resolveOverTurn(m);
    } else {
      this.callbacks.scheduleDebouncedPersist('match_turn_locked');
    }
  }

  public handleSubmitBowlingPlan(
    userId: string,
    matchId: string,
    turnId: number,
    bowlerId: string,
    placement: BowlingPlacement
  ): void {
    const state = this.callbacks.getState();
    const m = this.matches.get(matchId);
    if (!m || !m.simState || state.isPaused) return;

    const innings = getActiveInnings(m.simState);
    if (!innings) return;

    const bowlingOwner = state.teamAssignments[innings.bowlingTeamCode];
    if (bowlingOwner !== userId) {
      this.callbacks.sendToUser(userId, {
        type: 'ERROR',
        code: 'NOT_BOWLING_CAPTAIN',
        message: 'Only the bowling captain can select the bowler and field placement.',
      });
      return;
    }

    // Silently ignore late or duplicate submissions
    if (m.turnState !== 'OVER_LOCK' || turnId !== m.turnId || m.bowlingLock !== null) {
      return;
    }

    const eligibleBowlers = getEligibleBowlers(m.simState, innings);
    if (!eligibleBowlers.some((b) => b.id === bowlerId)) {
      const isConsecutive = !innings.isSuperOver && innings.lastOverBowlerId === bowlerId;
      const stats = innings.bowlers[bowlerId];
      const maxedOut = Boolean(stats && stats.legalBalls >= innings.maxBowlerOvers * 6);
      this.callbacks.sendToUser(userId, {
        type: 'ERROR',
        code: 'INVALID_BOWLER',
        message: maxedOut
          ? `Bowler has already completed the maximum ${innings.maxBowlerOvers} overs.`
          : isConsecutive
          ? 'A bowler cannot bowl consecutive overs.'
          : 'Selected bowler is not eligible in this innings.',
      });
      return;
    }

    m.bowlingLock = {
      turnId: m.turnId,
      bowlerId,
      placement,
    };

    const battingLocked = m.battingLock !== null && m.battingLock.turnId === m.turnId;
    const bowlingLocked = true;
    if (state.activeMatches?.[m.matchId]) {
      state.activeMatches[m.matchId].battingLocked = battingLocked;
      state.activeMatches[m.matchId].bowlingLocked = bowlingLocked;
    }

    this.callbacks.broadcast({
      type: 'MATCH_TURN_LOCKED',
      matchId: m.matchId,
      turnId: m.turnId,
      side: 'BOWLING',
      teamCode: innings.bowlingTeamCode,
      battingLocked,
      bowlingLocked,
    });

    if (battingLocked) {
      this.clearMatchTimer(m);
      this.resolveOverTurn(m);
    } else {
      this.callbacks.scheduleDebouncedPersist('match_turn_locked');
    }
  }

  public handleSubmitNextBatter(userId: string, matchId: string, turnId: number, playerId: string): void {
    const state = this.callbacks.getState();
    const m = this.matches.get(matchId);
    if (!m || !m.simState || state.isPaused) return;

    const innings = getActiveInnings(m.simState);
    if (!innings) return;

    const battingOwner = state.teamAssignments[innings.battingTeamCode];
    if (battingOwner !== userId) {
      this.callbacks.sendToUser(userId, {
        type: 'ERROR',
        code: 'NOT_BATTING_CAPTAIN',
        message: 'Only the batting captain can send in the next batter.',
      });
      return;
    }

    // Silently ignore late or duplicate submissions
    if (m.turnState !== 'BATTER_LOCK' || turnId !== m.turnId) {
      return;
    }

    if (!innings.unusedBatterIds.includes(playerId)) {
      this.callbacks.sendToUser(userId, {
        type: 'ERROR',
        code: 'INVALID_BATTER',
        message: 'Selected batter is not available in the unused batting order.',
      });
      return;
    }

    this.clearMatchTimer(m);
    this.resolveNextBatterTurn(m, playerId);
  }

  public handleAutoPlayMatch(userId: string, matchId: string, decline = false): void {
    const state = this.callbacks.getState();
    const m = this.matches.get(matchId);
    if (!m) {
      this.callbacks.sendToUser(userId, {
        type: 'ERROR',
        code: 'MATCH_NOT_FOUND',
        message: `Match ${matchId} is not active in the current round.`,
      });
      return;
    }
    if (m.turnState === 'COMPLETED') {
      return;
    }

    const ownerA = state.teamAssignments[m.teamACode];
    const ownerB = state.teamAssignments[m.teamBCode];
    const isCaptainA = ownerA === userId;
    const isCaptainB = ownerB === userId;
    const isHost = state.hostId === userId;

    if (!isCaptainA && !isCaptainB && !isHost) {
      this.callbacks.sendToUser(userId, {
        type: 'ERROR',
        code: 'NOT_ALLOWED',
        message: 'Only match captains or the room host can request auto-play.',
      });
      return;
    }

    const connectedA = Boolean(ownerA && this.callbacks.isUserConnected(ownerA));
    const connectedB = Boolean(ownerB && this.callbacks.isUserConnected(ownerB));

    // Non-playing host may auto-play alone ONLY when at least one captain is disconnected
    if (isHost && !isCaptainA && !isCaptainB) {
      if (connectedA && connectedB) {
        this.callbacks.sendToUser(userId, {
          type: 'ERROR',
          code: 'CAPTAINS_CONNECTED',
          message: 'Both captains must agree to auto-play while both are connected.',
        });
        return;
      }
      this.executeAutoPlayMatch(m);
      return;
    }

    const voterTeam = isCaptainA ? m.teamACode : m.teamBCode;
    if (decline) {
      if (!isCaptainA && !isCaptainB) return;
      m.autoPlayVotes.clear();
      if (state.activeMatches?.[m.matchId]) {
        state.activeMatches[m.matchId].autoPlayVotes = [];
      }
      this.callbacks.broadcast({
        type: 'MATCH_AUTO_PLAY_VOTED',
        matchId: m.matchId,
        teamCode: voterTeam,
        autoPlayVotes: [],
        declinedByTeam: voterTeam,
      });
      this.callbacks.scheduleDebouncedPersist('match_autoplay_declined');
      return;
    }

    if (!m.autoPlayVotes.has(voterTeam)) {
      m.autoPlayVotes.add(voterTeam);
      const autoPlayVotes = Array.from(m.autoPlayVotes);
      if (state.activeMatches?.[m.matchId]) {
        state.activeMatches[m.matchId].autoPlayVotes = autoPlayVotes;
      }
      this.callbacks.broadcast({
        type: 'MATCH_AUTO_PLAY_VOTED',
        matchId: m.matchId,
        teamCode: voterTeam,
        autoPlayVotes,
      });
    }

    const bothAgreed = m.autoPlayVotes.has(m.teamACode) && m.autoPlayVotes.has(m.teamBCode);
    const otherDisconnectedAsHost =
      isHost && ((isCaptainA && !connectedB) || (isCaptainB && !connectedA));

    if (bothAgreed || otherDisconnectedAsHost) {
      this.executeAutoPlayMatch(m);
    } else {
      this.callbacks.scheduleDebouncedPersist('match_autoplay_voted');
    }
  }

  private getDefaultDurationMs(turnState: MatchTurnState): number {
    if (turnState === 'XI_PREP') return Math.max(10, this.timing.xiPrepSeconds * 1000);
    if (turnState === 'TOSS') {
      return this.timing.matchTurnSeconds >= 10
        ? Math.max(30_000, this.timing.matchTurnSeconds * 1000)
        : Math.max(10, this.timing.matchTurnSeconds * 1000);
    }
    if (turnState === 'BATTER_LOCK') return Math.max(10, this.timing.nextBatterSeconds * 1000);
    return Math.max(10, this.timing.matchTurnSeconds * 1000);
  }

  private clearMatchTimer(m: RuntimeMatch): void {
    if (m.timer) {
      clearTimeout(m.timer);
      m.timer = null;
    }
  }

  private scheduleMatchTimer(m: RuntimeMatch, durationMs?: number): void {
    this.clearMatchTimer(m);
    if (this.callbacks.isDisposed() || this.callbacks.getState().isPaused || m.turnState === 'COMPLETED') {
      return;
    }

    const delayMs = durationMs ?? this.getDefaultDurationMs(m.turnState);
    const expectedTurnId = m.turnId;
    const expectedTurnState = m.turnState;

    m.timer = setTimeout(() => {
      m.timer = null;
      if (
        this.callbacks.isDisposed() ||
        this.callbacks.getState().isPaused ||
        m.turnId !== expectedTurnId ||
        m.turnState !== expectedTurnState
      ) {
        return;
      }

      if (m.turnState === 'XI_PREP') {
        this.finalizeXiPrepAndStartToss(m);
      } else if (m.turnState === 'TOSS') {
        this.resolveTossTimeout(m);
      } else if (m.turnState === 'OVER_LOCK') {
        this.resolveOverTurn(m);
      } else if (m.turnState === 'BATTER_LOCK') {
        this.resolveNextBatterTurn(m);
      }
    }, delayMs);
  }

  private createRuntimeMatchForFixture(fx: TournamentFixture): RuntimeMatch {
    const now = Date.now();
    const prepMs = this.getDefaultDurationMs('XI_PREP');
    return {
      matchId: fx.matchId,
      roundNumber: fx.roundNumber,
      round: fx.round,
      label: fx.label,
      teamACode: fx.teamACode!,
      teamBCode: fx.teamBCode!,
      turnId: 0,
      turnState: 'XI_PREP',
      isPlayoff: fx.round !== 'LEAGUE',
      xiPrepEndsAt: now + prepMs,
      turnEndsAt: null,
      revealEndsAt: null,
      revealBallCount: 0,
      pausedRemainingMs: null,
      pausedRevealRemainingMs: null,
      submittedXIs: {},
      pitch: null,
      dewSecondInnings: false,
      tossWinnerCode: null,
      tossDecision: null,
      battingLock: null,
      bowlingLock: null,
      autoPlayVotes: new Set<string>(),
      simState: null,
      recentBalls: [],
      timer: null,
    };
  }

  private getOwnedTeamInMatch(userId: string, m: RuntimeMatch): string | null {
    const assignments = this.callbacks.getState().teamAssignments;
    if (assignments[m.teamACode] === userId) return m.teamACode;
    if (assignments[m.teamBCode] === userId) return m.teamBCode;
    return null;
  }

  private getTeamPlayers(teamCode: string): Player[] {
    const roster = this.callbacks.getState().teamRosters[teamCode];
    return roster ? roster.players.map((entry) => entry.player) : [];
  }

  private ensureSimSetupForTeam(m: RuntimeMatch, teamCode: string) {
    const players = this.getTeamPlayers(teamCode);
    const byId = new Map(players.map((p) => [p.id, p]));
    const submitted = m.submittedXIs[teamCode];

    if (submitted && submitted.length === 11 && submitted.every((id) => byId.has(id))) {
      return {
        teamCode,
        xi: submitted.map((id) => toSimPlayer(byId.get(id)!)),
      };
    }

    const optimal = buildOptimalLegalXI(players, TOURNAMENT_MAX_OVERSEAS_XI);
    m.submittedXIs[teamCode] = optimal.map((p) => p.id);
    return {
      teamCode,
      xi: optimal,
    };
  }

  private finalizeXiPrepAndStartToss(m: RuntimeMatch, emitBroadcast = true): void {
    this.ensureSimSetupForTeam(m, m.teamACode);
    this.ensureSimSetupForTeam(m, m.teamBCode);

    const seed = `${this.callbacks.getState().roomCode}:${m.matchId}`;
    const tossRng = new SeededRng(`${seed}:toss`);
    m.tossWinnerCode = tossRng.next() < 0.5 ? m.teamACode : m.teamBCode;
    m.tossDecision = null;
    m.pitch = tossRng.pick(PITCH_TYPES);
    m.dewSecondInnings = tossRng.next() < 0.35;
    m.turnId = 1;
    m.turnState = 'TOSS';
    m.xiPrepEndsAt = null;
    m.revealEndsAt = null;
    m.revealBallCount = 0;
    m.pausedRemainingMs = null;
    m.pausedRevealRemainingMs = null;
    m.battingLock = null;
    m.bowlingLock = null;
    m.turnEndsAt = emitBroadcast ? Date.now() + this.getDefaultDurationMs('TOSS') : null;

    const state = this.callbacks.getState();
    const pub = this.toPublicMatch(m);
    if (state.activeMatches) {
      state.activeMatches[m.matchId] = pub;
    }

    if (emitBroadcast) {
      this.callbacks.broadcast({
        type: 'MATCH_TOSS_READY',
        matchId: m.matchId,
        match: pub,
      });
      this.callbacks.persistImmediate('match_toss_ready');
      this.scheduleMatchTimer(m);
    }
  }

  private resolveTossTimeout(m: RuntimeMatch): void {
    const seed = `${this.callbacks.getState().roomCode}:${m.matchId}`;
    const decRng = new SeededRng(`${seed}:toss-decision`);
    const fallbackDecision: MatchTossDecision = decRng.next() < 0.5 ? 'BAT' : 'BOWL';
    this.startMatchAfterToss(m, fallbackDecision, true);
  }

  private startMatchAfterToss(
    m: RuntimeMatch,
    decision: MatchTossDecision,
    emitBroadcast = true
  ): void {
    const teamA = this.ensureSimSetupForTeam(m, m.teamACode);
    const teamB = this.ensureSimSetupForTeam(m, m.teamBCode);

    const seed = `${this.callbacks.getState().roomCode}:${m.matchId}`;
    const tossWinner = m.tossWinnerCode ?? m.teamACode;
    const otherTeam = tossWinner === m.teamACode ? m.teamBCode : m.teamACode;
    m.tossWinnerCode = tossWinner;
    m.tossDecision = decision;

    const battingFirstCode = decision === 'BAT' ? tossWinner : otherTeam;
    const sim = createMatchSimulation({
      matchId: m.matchId,
      seed,
      teamA,
      teamB,
      battingFirstCode,
      pitch: m.pitch ?? undefined,
      dewSecondInnings: m.pitch ? m.dewSecondInnings : undefined,
      isPlayoff: m.isPlayoff,
    });

    m.pitch = sim.pitch;
    m.dewSecondInnings = sim.dewSecondInnings;
    m.simState = sim;
    m.turnId = Math.max(2, m.turnId + 1);
    m.turnState = 'OVER_LOCK';
    m.xiPrepEndsAt = null;
    m.revealEndsAt = null;
    m.revealBallCount = 0;
    m.pausedRemainingMs = null;
    m.pausedRevealRemainingMs = null;
    m.battingLock = null;
    m.bowlingLock = null;
    m.turnEndsAt = emitBroadcast ? Date.now() + this.getDefaultDurationMs('OVER_LOCK') : null;

    const state = this.callbacks.getState();
    const pub = this.toPublicMatch(m);
    if (state.activeMatches) {
      state.activeMatches[m.matchId] = pub;
    }

    if (emitBroadcast) {
      this.callbacks.broadcast({
        type: 'MATCH_STARTED',
        matchId: m.matchId,
        match: pub,
      });
      this.callbacks.persistImmediate('match_started');
      this.scheduleMatchTimer(m);
    }
  }

  private resolveOverTurn(m: RuntimeMatch): void {
    if (!m.simState) return;
    const sim = m.simState;
    const innings = getActiveInnings(sim);
    if (!innings) return;

    const aiRng = new SeededRng(`${sim.matchId}:ai:${sim.rngState}:${m.turnId}`);
    const ai = chooseAiOverDecisions(sim, innings, aiRng);
    const bLock = m.battingLock && m.battingLock.turnId === m.turnId ? m.battingLock : null;
    const wLock = m.bowlingLock && m.bowlingLock.turnId === m.turnId ? m.bowlingLock : null;

    const eligibleBowlers = getEligibleBowlers(sim, innings);
    const bowlerId =
      wLock && eligibleBowlers.some((b) => b.id === wLock.bowlerId)
        ? wLock.bowlerId
        : ai.bowlerId || autoSelectBowler(sim, innings).id;

    let nextBatterId = bLock?.nextBatterId;
    if (innings.strikerId === null || innings.nonStrikerId === null) {
      if (!nextBatterId || !innings.unusedBatterIds.includes(nextBatterId)) {
        nextBatterId = autoSelectNextBatter(innings, getTeamSetup(sim, innings.battingTeamCode)) ?? undefined;
      }
    }

    this.executeSegmentAndBroadcast(m, {
      tactic: bLock ? bLock.tactic : ai.tactic,
      bowlerId,
      placement: wLock ? wLock.placement : ai.placement,
      ...(nextBatterId ? { nextBatterId } : {}),
    });
  }

  private resolveNextBatterTurn(m: RuntimeMatch, submittedBatterId?: string): void {
    if (!m.simState) return;
    const sim = m.simState;
    const innings = getActiveInnings(sim);
    if (!innings) return;

    const battingTeam = getTeamSetup(sim, innings.battingTeamCode);
    const chosenId =
      submittedBatterId && innings.unusedBatterIds.includes(submittedBatterId)
        ? submittedBatterId
        : autoSelectNextBatter(innings, battingTeam);

    const bowlerId = innings.activeBowlerId ?? autoSelectBowler(sim, innings).id;
    this.executeSegmentAndBroadcast(m, {
      tactic: innings.currentOverTactic,
      bowlerId,
      placement: innings.currentOverPlacement,
      ...(chosenId ? { nextBatterId: chosenId } : {}),
    });
  }

  private executeSegmentAndBroadcast(
    m: RuntimeMatch,
    input: { tactic: BattingTactic; bowlerId: string; placement: BowlingPlacement; nextBatterId?: string }
  ): void {
    const sim = m.simState!;
    const inningsKey = getActiveInningsKey(sim)!;
    const activeInnings = getActiveInnings(sim)!;
    const prevOverCount = sim.overSummaries.length;
    const hadInnings2Before = Boolean(sim.innings2);
    const prevSuperOverCount = sim.superOverCount;
    const hadSuperOver2Before = Boolean(sim.superOver2);

    const out = simulateOverSegment(sim, input);
    const wireBalls = out.balls.map(toWireBallEvent);
    const sameOverPrev =
      wireBalls.length > 0 &&
      m.recentBalls.length > 0 &&
      m.recentBalls[0].innings === wireBalls[0].innings &&
      Boolean(m.recentBalls[0].isSuperOver) === Boolean(wireBalls[0].isSuperOver) &&
      m.recentBalls[0].over === wireBalls[0].over;
    m.recentBalls = sameOverPrev ? [...m.recentBalls, ...wireBalls] : wireBalls;
    m.revealBallCount = wireBalls.length;
    m.battingLock = null;
    m.bowlingLock = null;

    if (sim.phase === 'INNINGS_BREAK' || sim.phase === 'SUPER_OVER_PREP') {
      startSecondInnings(sim);
    }

    let newInnings:
      | {
          key: 'innings2' | 'superOver1' | 'superOver2';
          state: MatchInningsPublicState;
          superOverCount?: number;
        }
      | undefined;

    if (!hadInnings2Before && sim.innings2) {
      const inn2 = toPublicInnings(sim.innings2)!;
      newInnings = { key: 'innings2', state: inn2 };
    } else if (sim.superOverCount > prevSuperOverCount && sim.superOver1) {
      newInnings = {
        key: 'superOver1',
        state: toPublicInnings(sim.superOver1)!,
        superOverCount: sim.superOverCount,
      };
    } else if (!hadSuperOver2Before && sim.superOver2) {
      newInnings = {
        key: 'superOver2',
        state: toPublicInnings(sim.superOver2)!,
        superOverCount: sim.superOverCount,
      };
    }

    const updatedBatters: Record<string, BatterInningsStats> = {};
    const touchedBatterIds = new Set<string>();
    for (const b of out.balls) {
      touchedBatterIds.add(b.strikerId);
      touchedBatterIds.add(b.nonStrikerId);
      if (b.dismissedBatterId) touchedBatterIds.add(b.dismissedBatterId);
    }
    if (activeInnings.strikerId) touchedBatterIds.add(activeInnings.strikerId);
    if (activeInnings.nonStrikerId) touchedBatterIds.add(activeInnings.nonStrikerId);
    for (const bid of touchedBatterIds) {
      if (activeInnings.batters[bid]) {
        updatedBatters[bid] = activeInnings.batters[bid];
      }
    }

    const updatedBowlers: Record<string, BowlerInningsStats> = {};
    const touchedBowlerIds = new Set<string>([input.bowlerId]);
    for (const b of out.balls) touchedBowlerIds.add(b.bowlerId);
    for (const wid of touchedBowlerIds) {
      if (activeInnings.bowlers[wid]) {
        updatedBowlers[wid] = activeInnings.bowlers[wid];
      }
    }

    const overSummary: OverSummary | null =
      sim.overSummaries.length > prevOverCount ? sim.overSummaries[sim.overSummaries.length - 1] : null;

    const resolvedTurnId = m.turnId;
    const isCompleted = sim.phase === 'COMPLETED';
    m.turnState = isCompleted ? 'COMPLETED' : out.needsNextBatter ? 'BATTER_LOCK' : 'OVER_LOCK';
    const nextTurnId = isCompleted ? resolvedTurnId : resolvedTurnId + 1;
    m.turnId = nextTurnId;

    const now = Date.now();
    const perBallMs = Math.max(0, this.timing.perBallRevealMs ?? 0);
    const revealMs = isCompleted ? 0 : wireBalls.length * perBallMs;
    m.revealEndsAt = !isCompleted && revealMs > 0 ? now + revealMs : null;
    const turnStart = m.revealEndsAt ?? now;
    m.turnEndsAt = isCompleted
      ? null
      : turnStart + this.getDefaultDurationMs(m.turnState);
    m.pausedRemainingMs = null;
    m.pausedRevealRemainingMs = null;

    const inningsDelta: MatchInningsDelta = {
      inningsKey,
      runs: activeInnings.runs,
      wickets: activeInnings.wickets,
      legalBalls: activeInnings.legalBalls,
      extras: { ...activeInnings.extras },
      strikerId: activeInnings.strikerId,
      nonStrikerId: activeInnings.nonStrikerId,
      activeBowlerId: activeInnings.activeBowlerId,
      lastOverBowlerId: activeInnings.lastOverBowlerId,
      currentOverLegalBalls: activeInnings.currentOverLegalBalls,
      currentOverRuns: activeInnings.currentOverRuns,
      currentOverWickets: activeInnings.currentOverWickets,
      currentOverExtras: activeInnings.currentOverExtras,
      freeHitNextBall: activeInnings.freeHitNextBall,
      consecutiveDots: activeInnings.consecutiveDots,
      partnershipRuns: activeInnings.partnershipRuns,
      partnershipBalls: activeInnings.partnershipBalls,
      updatedBatters,
      updatedBowlers,
      unusedBatterIds: [...activeInnings.unusedBatterIds],
      completed: activeInnings.completed,
    };

    const state = this.callbacks.getState();
    if (state.activeMatches) {
      state.activeMatches[m.matchId] = this.toPublicMatch(m);
    }

    this.callbacks.broadcast({
      type: 'MATCH_OVER_RESULT',
      matchId: m.matchId,
      resolvedTurnId,
      nextTurnId,
      turnState: m.turnState,
      phase: sim.phase,
      turnEndsAt: m.turnEndsAt,
      revealEndsAt: m.revealEndsAt,
      revealBallCount: m.revealBallCount,
      battingLocked: false,
      bowlingLocked: false,
      inningsDelta,
      ...(newInnings ? { newInnings } : {}),
      overSummary,
      balls: wireBalls,
    });

    if (isCompleted) {
      this.completeMatch(m, false);
    } else {
      this.callbacks.persistImmediate('match_over');
      const totalWaitMs = m.turnEndsAt ? Math.max(10, m.turnEndsAt - Date.now()) : undefined;
      this.scheduleMatchTimer(m, totalWaitMs);
    }
  }

  private executeAutoPlayMatch(m: RuntimeMatch): void {
    this.clearMatchTimer(m);
    const state = this.callbacks.getState();
    const wasXiPrep = m.turnState === 'XI_PREP';
    if (wasXiPrep) {
      this.finalizeXiPrepAndStartToss(m, false);
    }
    if (m.turnState === 'TOSS' || !m.simState) {
      const seed = `${state.roomCode}:${m.matchId}`;
      const decRng = new SeededRng(`${seed}:toss-decision`);
      const autoDecision: MatchTossDecision = decRng.next() < 0.5 ? 'BAT' : 'BOWL';
      this.startMatchAfterToss(m, autoDecision, false);
    }

    const sim = m.simState!;
    const pendingBatLock = m.battingLock && m.battingLock.turnId === m.turnId ? m.battingLock : null;
    const pendingBowlLock = m.bowlingLock && m.bowlingLock.turnId === m.turnId ? m.bowlingLock : null;
    let guard = 0;
    while (sim.phase !== 'COMPLETED') {
      guard += 1;
      if (guard > 400) {
        throw new Error(`Auto-play exceeded safety over guard for match ${m.matchId}`);
      }
      if (sim.phase === 'INNINGS_BREAK' || sim.phase === 'SUPER_OVER_PREP') {
        startSecondInnings(sim);
      }
      const innings = getActiveInnings(sim);
      if (!innings) break;

      const aiRng = new SeededRng(`${sim.matchId}:autoplay:${sim.rngState}:${guard}`);
      const ai = chooseAiOverDecisions(sim, innings, aiRng);
      const useFirstTurnLocks = guard === 1 && m.turnState === 'OVER_LOCK';
      const lockedBat = useFirstTurnLocks ? pendingBatLock : null;
      const lockedBowl = useFirstTurnLocks ? pendingBowlLock : null;

      let nextBatter =
        lockedBat?.nextBatterId && innings.unusedBatterIds.includes(lockedBat.nextBatterId)
          ? lockedBat.nextBatterId
          : undefined;
      if (!nextBatter && (innings.strikerId === null || innings.nonStrikerId === null)) {
        nextBatter = autoSelectNextBatter(innings, getTeamSetup(sim, innings.battingTeamCode)) ?? undefined;
      }

      const eligibleBowlers = getEligibleBowlers(sim, innings);
      const validLockedBowlerId =
        lockedBowl && eligibleBowlers.some((b) => b.id === lockedBowl.bowlerId)
          ? lockedBowl.bowlerId
          : undefined;
      const bowlerId =
        innings.activeBowlerId ?? validLockedBowlerId ?? (ai.bowlerId || autoSelectBowler(sim, innings).id);
      const out = simulateOverSegment(sim, {
        tactic: innings.currentOverLegalBalls > 0 ? innings.currentOverTactic : (lockedBat?.tactic ?? ai.tactic),
        bowlerId,
        placement:
          innings.currentOverLegalBalls > 0 ? innings.currentOverPlacement : (lockedBowl?.placement ?? ai.placement),
        ...(nextBatter ? { nextBatterId: nextBatter } : {}),
      });
      const wireBalls = out.balls.map(toWireBallEvent);
      const sameOverPrev =
        wireBalls.length > 0 &&
        m.recentBalls.length > 0 &&
        m.recentBalls[0].innings === wireBalls[0].innings &&
        Boolean(m.recentBalls[0].isSuperOver) === Boolean(wireBalls[0].isSuperOver) &&
        m.recentBalls[0].over === wireBalls[0].over;
      m.recentBalls = sameOverPrev ? [...m.recentBalls, ...wireBalls] : wireBalls;
      m.revealBallCount = wireBalls.length;
    }

    m.turnState = 'COMPLETED';
    m.xiPrepEndsAt = null;
    m.turnEndsAt = null;
    m.pausedRemainingMs = null;
    m.battingLock = null;
    m.bowlingLock = null;
    if (state.activeMatches?.[m.matchId]) {
      state.activeMatches[m.matchId] = this.toPublicMatch(m);
    }

    this.completeMatch(m, true);
  }

  private completeMatch(m: RuntimeMatch, autoPlayed: boolean): void {
    this.clearMatchTimer(m);
    const state = this.callbacks.getState();
    if (!state.tournament || !m.simState) return;

    const prevFixturesById = new Map(state.tournament.fixtures.map((f) => [f.matchId, f]));
    const result: TournamentFixtureResult = extractMatchFixtureResult(m.simState);
    const scorecard = extractMatchScorecardSnapshot(m.simState, {
      tossWinnerCode: m.tossWinnerCode,
      tossDecision: m.tossDecision,
    });
    const nextTournament = recordTournamentMatchResult(state.tournament, m.matchId, result, scorecard);
    state.tournament = nextTournament;
    m.turnState = 'COMPLETED';
    m.xiPrepEndsAt = null;
    m.turnEndsAt = null;
    m.pausedRemainingMs = null;
    m.battingLock = null;
    m.bowlingLock = null;
    m.simState = null;

    if (state.activeMatches && state.activeMatches[m.matchId]) {
      const nextActive = { ...state.activeMatches };
      delete nextActive[m.matchId];
      state.activeMatches = nextActive;
    }

    const updatedFixtures = nextTournament.fixtures.filter((fx) => {
      const prev = prevFixturesById.get(fx.matchId);
      return (
        !prev ||
        prev.status !== fx.status ||
        prev.teamACode !== fx.teamACode ||
        prev.teamBCode !== fx.teamBCode ||
        fx.matchId === m.matchId
      );
    });

    this.callbacks.broadcast({
      type: 'TOURNAMENT_MATCH_COMPLETED',
      matchId: m.matchId,
      result,
      updatedFixtures,
      standings: nextTournament.standings,
      phase: nextTournament.phase,
      championTeamCode: nextTournament.championTeamCode,
      runnerUpTeamCode: nextTournament.runnerUpTeamCode,
      autoPlayed,
    });

    if (nextTournament.phase === 'COMPLETED') {
      this.reset();
      state.phase = 'COMPLETED';
      state.isPaused = false;
      state.restoredPauseNotice = false;
      state.pausedRemainingMs = null;
      state.activeMatches = {};
      this.callbacks.onTournamentCompleted(nextTournament);
      this.callbacks.broadcast({
        type: 'TOURNAMENT_COMPLETED',
        tournament: nextTournament,
      });
      return;
    }

    // Check if every match in the current active round is finished -> start next round
    const allCurrentDone = Array.from(this.matches.values()).every((rm) => rm.turnState === 'COMPLETED');
    if (allCurrentDone) {
      this.startNextRound(nextTournament);
    } else {
      this.callbacks.persistImmediate('match_completed');
    }
  }

  private startNextRound(tournament: TournamentState): void {
    const roundFixtures = getRoundPlayableFixtures(tournament);
    if (roundFixtures.length === 0) return;

    this.reset();
    const state = this.callbacks.getState();
    const startedIds = new Set(roundFixtures.map((f) => f.matchId));
    state.tournament = {
      ...tournament,
      fixtures: tournament.fixtures.map((f) =>
        startedIds.has(f.matchId) ? { ...f, status: 'IN_PROGRESS' } : f
      ),
    };

    const nextRoundNum = roundFixtures[0].roundNumber;
    const activeMatches: Record<string, MatchPublicState> = {};
    for (const fx of roundFixtures) {
      const m = this.createRuntimeMatchForFixture(fx);
      this.matches.set(fx.matchId, m);
      activeMatches[fx.matchId] = this.toPublicMatch(m);
    }
    state.activeMatches = { ...activeMatches };

    this.callbacks.broadcast({
      type: 'TOURNAMENT_ROUND_STARTED',
      roundNumber: nextRoundNum,
      phase: state.tournament.phase,
      activeMatches,
    });
    this.callbacks.persistImmediate('tournament_round_started');

    for (const m of this.matches.values()) {
      this.scheduleMatchTimer(m);
    }
  }

  public toPublicMatch(m: RuntimeMatch): MatchPublicState {
    const sim = m.simState;
    return {
      matchId: m.matchId,
      roundNumber: m.roundNumber,
      round: m.round,
      label: m.label,
      teamACode: m.teamACode,
      teamBCode: m.teamBCode,
      turnId: m.turnId,
      turnState: m.turnState,
      phase: sim ? sim.phase : m.turnState === 'TOSS' ? 'TOSS' : 'XI_PREP',
      isPlayoff: m.isPlayoff,
      pitch: sim ? sim.pitch : m.pitch,
      dewSecondInnings: sim ? sim.dewSecondInnings : m.dewSecondInnings,
      tossWinnerCode: m.tossWinnerCode,
      tossDecision: m.tossDecision,
      battingFirstCode: sim ? sim.battingFirstCode : null,
      bowlingFirstCode: sim ? sim.bowlingFirstCode : null,
      xiPrepEndsAt: m.xiPrepEndsAt,
      turnEndsAt: m.turnEndsAt,
      revealEndsAt: m.revealEndsAt,
      revealBallCount: m.revealBallCount,
      pausedRemainingMs: m.pausedRemainingMs,
      xiSubmitted: {
        teamA: Boolean(m.submittedXIs[m.teamACode]),
        teamB: Boolean(m.submittedXIs[m.teamBCode]),
      },
      submittedXIs: m.turnState === 'XI_PREP' ? {} : { ...m.submittedXIs },
      battingLocked: Boolean(m.battingLock && m.battingLock.turnId === m.turnId),
      bowlingLocked: Boolean(m.bowlingLock && m.bowlingLock.turnId === m.turnId),
      autoPlayVotes: Array.from(m.autoPlayVotes),
      innings1: sim ? toPublicInnings(sim.innings1) : null,
      innings2: sim?.innings2 ? toPublicInnings(sim.innings2) : null,
      superOverCount: sim ? sim.superOverCount : 0,
      superOver1: sim?.superOver1 ? toPublicInnings(sim.superOver1) : null,
      superOver2: sim?.superOver2 ? toPublicInnings(sim.superOver2) : null,
      overSummaries: sim ? [...sim.overSummaries] : [],
      recentBalls: [...m.recentBalls],
      result: null,
    };
  }
}
