import React, { useEffect, useMemo, useRef, useState } from 'react';
import styles from './TournamentStage.module.css';
import {
  BallEvent,
  BattingTactic,
  BowlingPlacement,
  CANONICAL_PLAYER_BY_ID,
  MatchInningsPublicState,
  MatchPublicState,
  Player,
  RoomState,
  TOURNAMENT_MAX_OVERSEAS_XI,
  TOURNAMENT_MIN_WK_XI,
  TOURNAMENT_XI_SIZE,
  buildOptimalLegalXI,
  getEligibleBowlersForInnings,
  isPlayerWicketKeeper,
  toSimPlayer,
  validateMatchXI,
} from '@ipl-mock-auction/shared';
import { AuthenticatedUser } from '../discord/sdk';
import { RoomClient } from '../ws/roomClient';
import {
  IconAlert,
  IconBat,
  IconBolt,
  IconCheck,
  IconChevronDown,
  IconChevronUp,
  IconClock,
  IconClose,
  IconFlame,
  IconGloves,
  IconHome,
  IconList,
  IconLock,
  IconPause,
  IconPlane,
  IconPlay,
  IconShield,
  IconTarget,
  IconTrophy,
} from './icons/BidIcons';

type TournamentTab = 'MATCH' | 'SCORECARD' | 'STANDINGS' | 'FIXTURES';

function formatStandingNrr(nrr: number): string {
  const formatted = nrr.toFixed(3);
  return nrr > 0 ? `+${formatted}` : formatted;
}

function formatTeamScoreSummary(score: { runs: number; wickets: number; legalBalls: number; maxOvers: number }): string {
  const ov = Math.floor(score.legalBalls / 6);
  const rem = score.legalBalls % 6;
  return `${score.runs}/${score.wickets} (${ov}.${rem})`;
}

const REVEAL_MS_PER_BALL = 1100;

const BATTING_TACTICS: Array<{ id: BattingTactic; label: string; hint: string }> = [
  { id: 'Drive', label: 'DRIVE', hint: 'Clean timing · Singles & fours' },
  { id: 'Loft', label: 'LOFT', hint: 'Calculated aerial · Four/six push' },
  { id: 'Slog', label: 'SLOG', hint: 'Max power · High boundary & risk' },
  { id: 'Defend', label: 'DEFEND', hint: 'Guard wicket · Safe strike rotation' },
];

const BOWLING_PLANS: Array<{ id: BowlingPlacement; label: string; hint: string }> = [
  { id: 'Attacking', label: 'ATTACK', hint: 'Aggressive rings · Hunt wickets' },
  { id: 'Balanced', label: 'BALANCED', hint: 'Standard spread · Control & strike' },
  { id: 'Defending', label: 'CONTAIN', hint: 'Deep fence · Save boundaries' },
];

function formatOversText(legalBalls: number): string {
  const ov = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${ov}.${rem}`;
}

function formatPitchLabel(pitch: MatchPublicState['pitch']): string {
  switch (pitch) {
    case 'FLAT':
      return 'Flat Pitch';
    case 'SPIN_FRIENDLY':
      return 'Spin-Friendly Pitch';
    case 'SEAMING':
      return 'Seaming Pitch';
    case 'BALANCED':
    default:
      return 'Balanced Pitch';
  }
}

function formatBallChip(b: BallEvent): { label: string; tone: 'dot' | 'run' | 'four' | 'six' | 'wicket' | 'extra' } {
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

function resolveAuthoritativeInnings(m: MatchPublicState): MatchInningsPublicState | null {
  if (m.phase === 'SUPER_OVER_SECOND') return m.superOver2 ?? m.superOver1 ?? m.innings2 ?? m.innings1;
  if (m.phase === 'SUPER_OVER_FIRST' || m.phase === 'SUPER_OVER_PREP') return m.superOver1 ?? m.innings2 ?? m.innings1;
  if (m.phase === 'SECOND_INNINGS' || m.phase === 'INNINGS_BREAK') return m.innings2 ?? m.innings1;
  if (m.phase === 'COMPLETED') return m.superOver2 ?? m.superOver1 ?? m.innings2 ?? m.innings1;
  return m.innings1;
}

function resolveRevealTargetInnings(m: MatchPublicState, balls: BallEvent[]): MatchInningsPublicState | null {
  const first = balls[0];
  if (first) {
    if (first.isSuperOver) {
      return first.innings === 1 ? m.superOver1 : m.superOver2;
    }
    return first.innings === 1 ? m.innings1 : m.innings2;
  }
  return resolveAuthoritativeInnings(m);
}

interface TournamentStageProps {
  user: AuthenticatedUser | null;
  roomClient: RoomClient | null;
  roomState: RoomState;
  wsConnected: boolean;
  serverError?: { message: string; code?: string; at: number } | null;
  onClearServerError?: () => void;
  onReturnHome: () => void;
}

function getDraftStorageKey(roomCode: string, matchId: string, teamCode: string): string {
  return `bidxi_xi_draft_${roomCode}_${matchId}_${teamCode}`;
}

function loadSavedXiDraft(key: string, validSquadIds: Set<string>): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.playerIds)) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const id of parsed.playerIds) {
      if (typeof id === 'string' && validSquadIds.has(id) && !seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
    return out.slice(0, TOURNAMENT_XI_SIZE);
  } catch {
    return [];
  }
}

function saveXiDraft(key: string, playerIds: string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify({ playerIds }));
  } catch {
    // Ignore storage quota errors
  }
}

function clearXiDraft(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

export const TournamentStage: React.FC<TournamentStageProps> = ({
  user,
  roomClient,
  roomState,
  wsConnected,
  serverError,
  onClearServerError,
  onReturnHome,
}) => {
  const myTeamCode = user?.id ? roomState.participants[user.id]?.teamCode ?? null : null;
  const isHost = Boolean(user?.id && roomState.hostId === user.id);

  const activeMatchesList = useMemo(
    () => Object.values(roomState.activeMatches || {}),
    [roomState.activeMatches]
  );

  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TournamentTab>(() =>
    roomState.phase === 'COMPLETED' ? 'FIXTURES' : 'MATCH'
  );
  const [autoPlayDeclineNotice, setAutoPlayDeclineNotice] = useState<string | null>(null);
  const prevAutoPlayTrackRef = useRef<{ matchId: string; hadMyVote: boolean } | null>(null);

  const selectedMatch: MatchPublicState | null = useMemo(() => {
    if (selectedMatchId && roomState.activeMatches?.[selectedMatchId]) {
      return roomState.activeMatches[selectedMatchId];
    }
    if (myTeamCode) {
      const own = activeMatchesList.find(
        (m) => m.teamACode === myTeamCode || m.teamBCode === myTeamCode
      );
      if (own) return own;
    }
    return activeMatchesList[0] ?? null;
  }, [selectedMatchId, roomState.activeMatches, activeMatchesList, myTeamCode]);

  const myMatchSide: 'teamA' | 'teamB' | null = useMemo(() => {
    if (!selectedMatch || !myTeamCode) return null;
    if (selectedMatch.teamACode === myTeamCode) return 'teamA';
    if (selectedMatch.teamBCode === myTeamCode) return 'teamB';
    return null;
  }, [selectedMatch, myTeamCode]);

  const isCaptainInSelectedMatch = myMatchSide !== null;
  const opponentTeamCode = useMemo(() => {
    if (!selectedMatch || !myMatchSide) return null;
    return myMatchSide === 'teamA' ? selectedMatch.teamBCode : selectedMatch.teamACode;
  }, [selectedMatch, myMatchSide]);

  // Detect opponent declining our auto-play request cleanly
  useEffect(() => {
    if (!selectedMatch || !myTeamCode || !isCaptainInSelectedMatch) {
      prevAutoPlayTrackRef.current = null;
      return;
    }
    const iVoted = selectedMatch.autoPlayVotes.includes(myTeamCode);
    const prev = prevAutoPlayTrackRef.current;
    if (
      prev &&
      prev.matchId === selectedMatch.matchId &&
      prev.hadMyVote &&
      !iVoted &&
      selectedMatch.turnState !== 'COMPLETED'
    ) {
      setAutoPlayDeclineNotice(
        `${opponentTeamCode || 'Opponent'} declined Auto-Play — match continues live.`
      );
    } else if (iVoted) {
      setAutoPlayDeclineNotice(null);
    }
    prevAutoPlayTrackRef.current = { matchId: selectedMatch.matchId, hadMyVote: iVoted };
  }, [selectedMatch, myTeamCode, isCaptainInSelectedMatch, opponentTeamCode]);

  // Switch cleanly away from MATCH tab when tournament completes
  useEffect(() => {
    if (roomState.phase === 'COMPLETED' && (activeTab === 'MATCH' || activeTab === 'SCORECARD')) {
      setActiveTab('FIXTURES');
    }
  }, [roomState.phase, activeTab]);
  const isMyXiServerLocked =
    myMatchSide === 'teamA'
      ? Boolean(selectedMatch?.xiSubmitted.teamA)
      : myMatchSide === 'teamB'
      ? Boolean(selectedMatch?.xiSubmitted.teamB)
      : false;
  const isOpponentXiServerLocked =
    myMatchSide === 'teamA'
      ? Boolean(selectedMatch?.xiSubmitted.teamB)
      : myMatchSide === 'teamB'
      ? Boolean(selectedMatch?.xiSubmitted.teamA)
      : false;

  const mySquadPlayers: Player[] = useMemo(() => {
    if (!myTeamCode) return [];
    const roster = roomState.teamRosters[myTeamCode];
    return roster ? roster.players.map((entry) => entry.player) : [];
  }, [myTeamCode, roomState.teamRosters]);

  const validSquadIdSet = useMemo(
    () => new Set(mySquadPlayers.map((p) => p.id)),
    [mySquadPlayers]
  );

  const playerById = useMemo(
    () => new Map(mySquadPlayers.map((p) => [p.id, p])),
    [mySquadPlayers]
  );

  const allRosterPlayerById = useMemo(() => {
    const map = new Map<string, Player>();
    for (const roster of Object.values(roomState.teamRosters || {})) {
      for (const entry of roster.players || []) {
        map.set(entry.player.id, entry.player);
      }
    }
    return map;
  }, [roomState.teamRosters]);

  const resolveMatchPlayer = (id: string | null | undefined): Player | null => {
    if (!id) return null;
    return allRosterPlayerById.get(id) ?? CANONICAL_PLAYER_BY_ID.get(id) ?? null;
  };

  const draftKey =
    selectedMatch && myTeamCode && isCaptainInSelectedMatch
      ? getDraftStorageKey(roomState.roomCode, selectedMatch.matchId, myTeamCode)
      : null;

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedTactic, setSelectedTactic] = useState<BattingTactic>('Drive');
  const [selectedPlacement, setSelectedPlacement] = useState<BowlingPlacement>('Balanced');
  const [selectedBowlerId, setSelectedBowlerId] = useState<string>('');
  const [selectedNextBatterId, setSelectedNextBatterId] = useState<string>('');
  const [submittingTurnKey, setSubmittingTurnKey] = useState<string | null>(null);
  const [submitFailureNotice, setSubmitFailureNotice] = useState<string | null>(null);
  const lastLoadedDraftKeyRef = useRef<string | null>(null);
  const lastSeenTurnKeyRef = useRef<string | null>(null);

  // Hydrate unsubmitted draft on mount / match switch / same-device refresh
  useEffect(() => {
    if (!draftKey || !selectedMatch) {
      setSelectedIds([]);
      lastLoadedDraftKeyRef.current = null;
      return;
    }

    if (isMyXiServerLocked) {
      clearXiDraft(draftKey);
      setSubmittingTurnKey(null);
      setSubmitFailureNotice(null);
      const serverLockedOrder = selectedMatch.submittedXIs?.[myTeamCode || ''];
      if (Array.isArray(serverLockedOrder) && serverLockedOrder.length > 0) {
        setSelectedIds(serverLockedOrder.filter((id) => validSquadIdSet.has(id)));
      }
      lastLoadedDraftKeyRef.current = draftKey;
      return;
    }

    if (lastLoadedDraftKeyRef.current !== draftKey) {
      lastLoadedDraftKeyRef.current = draftKey;
      const saved = loadSavedXiDraft(draftKey, validSquadIdSet);
      setSelectedIds(saved);
      setSubmittingTurnKey(null);
      setSubmitFailureNotice(null);
    }
  }, [draftKey, selectedMatch, isMyXiServerLocked, myTeamCode, validSquadIdSet]);

  // Persist unsubmitted draft edits immediately to localStorage
  useEffect(() => {
    if (!draftKey || isMyXiServerLocked) return;
    saveXiDraft(draftKey, selectedIds);
  }, [draftKey, isMyXiServerLocked, selectedIds]);

  // Revert pending optimistic submit immediately if WS connection drops
  useEffect(() => {
    if (!wsConnected && submittingTurnKey) {
      setSubmittingTurnKey(null);
      setSubmitFailureNotice('Connection lost before the server confirmed your lock. Try again once reconnected.');
    }
  }, [wsConnected, submittingTurnKey]);

  // Surface server XI / tactical rejection cleanly and unlock controls
  useEffect(() => {
    if (!serverError) return;
    if (
      submittingTurnKey ||
      serverError.code === 'INVALID_MATCH_XI' ||
      serverError.code === 'NOT_MATCH_CAPTAIN' ||
      serverError.code === 'NOT_BATTING_CAPTAIN' ||
      serverError.code === 'NOT_BOWLING_CAPTAIN' ||
      serverError.code === 'INVALID_BOWLER' ||
      serverError.code === 'INVALID_BATTER' ||
      serverError.code === 'NOT_IN_ROOM'
    ) {
      setSubmittingTurnKey(null);
      setSubmitFailureNotice(serverError.message);
    }
  }, [serverError, submittingTurnKey]);

  // Clock-synced server timestamp tick (150ms for smooth ball-by-ball over playback & timers)
  const [serverNowMs, setServerNowMs] = useState<number>(() =>
    roomClient ? roomClient.getServerNow() : Date.now()
  );
  useEffect(() => {
    const syncTick = () => {
      setServerNowMs(roomClient ? roomClient.getServerNow() : Date.now());
    };
    syncTick();
    const interval = setInterval(syncTick, 150);
    return () => clearInterval(interval);
  }, [roomClient]);

  const activeInnings = useMemo(
    () => (selectedMatch ? resolveAuthoritativeInnings(selectedMatch) : null),
    [selectedMatch]
  );

  const isRevealingOver = Boolean(
    selectedMatch &&
      !roomState.isPaused &&
      selectedMatch.phase !== 'XI_PREP' &&
      selectedMatch.revealEndsAt &&
      serverNowMs < selectedMatch.revealEndsAt &&
      selectedMatch.recentBalls.length > 0
  );

  const revealSecondsLeft = useMemo(() => {
    if (!isRevealingOver || !selectedMatch?.revealEndsAt) return 0;
    return Math.max(1, Math.ceil((selectedMatch.revealEndsAt - serverNowMs) / 1000));
  }, [isRevealingOver, selectedMatch?.revealEndsAt, serverNowMs]);

  const secondsLeft = useMemo(() => {
    if (!selectedMatch) return 0;
    if (roomState.isPaused) {
      return Math.max(0, Math.ceil((selectedMatch.pausedRemainingMs ?? 0) / 1000));
    }
    if (isRevealingOver) {
      return revealSecondsLeft;
    }
    const deadline =
      selectedMatch.turnState === 'XI_PREP'
        ? selectedMatch.xiPrepEndsAt
        : selectedMatch.turnEndsAt;
    if (!deadline) return 0;
    return Math.max(0, Math.ceil((deadline - serverNowMs) / 1000));
  }, [selectedMatch, roomState.isPaused, isRevealingOver, revealSecondsLeft, serverNowMs]);

  // Eligible bowlers for the live bowling team (uses shared getEligibleBowlersForInnings)
  const eligibleBowlers = useMemo(() => {
    if (!selectedMatch || !activeInnings || selectedMatch.phase === 'XI_PREP') return [];
    const xiIds = selectedMatch.submittedXIs?.[activeInnings.bowlingTeamCode] || [];
    const xiPlayers = xiIds
      .map((id) => resolveMatchPlayer(id))
      .filter((p): p is Player => Boolean(p));
    const playerBySimId = new Map(xiPlayers.map((p) => [p.id, p]));
    const simPlayers = xiPlayers.map((p) => toSimPlayer(p));
    return getEligibleBowlersForInnings(simPlayers, activeInnings)
      .map((sp) => playerBySimId.get(sp.id))
      .filter((p): p is Player => Boolean(p));
  }, [selectedMatch, activeInnings, allRosterPlayerById]);

  const currentTurnKey = selectedMatch ? `${selectedMatch.matchId}:${selectedMatch.turnId}` : null;

  // Reset turn defaults and pending notice cleanly on turn rollover
  useEffect(() => {
    if (!selectedMatch || !currentTurnKey) return;
    if (lastSeenTurnKeyRef.current !== currentTurnKey) {
      lastSeenTurnKeyRef.current = currentTurnKey;
      setSubmittingTurnKey(null);
      setSubmitFailureNotice(null);
      setSelectedTactic('Drive');
      setSelectedPlacement('Balanced');
      if (activeInnings) {
        const preferredBowler =
          eligibleBowlers.find((b) => b.id !== activeInnings.lastOverBowlerId) ??
          eligibleBowlers[0];
        setSelectedBowlerId(preferredBowler?.id ?? '');
        setSelectedNextBatterId(activeInnings.unusedBatterIds?.[0] ?? '');
      }
    }
  }, [selectedMatch, currentTurnKey, activeInnings, eligibleBowlers]);

  // Clear pending submission marker once server confirms batting/bowling lock
  useEffect(() => {
    if (!selectedMatch || !submittingTurnKey || !activeInnings) return;
    const isBatCap = Boolean(myTeamCode && myTeamCode === activeInnings.battingTeamCode);
    const isBowlCap = Boolean(myTeamCode && myTeamCode === activeInnings.bowlingTeamCode);
    if ((isBatCap && selectedMatch.battingLocked) || (isBowlCap && selectedMatch.bowlingLocked)) {
      setSubmittingTurnKey(null);
    }
  }, [selectedMatch, submittingTurnKey, activeInnings, myTeamCode]);

  // Shared server XI validation check
  const xiValidation = useMemo(
    () => validateMatchXI(selectedIds, mySquadPlayers, TOURNAMENT_MAX_OVERSEAS_XI),
    [selectedIds, mySquadPlayers]
  );

  const isSubmittingCurrentTurn = Boolean(
    currentTurnKey && submittingTurnKey === currentTurnKey && !isMyXiServerLocked
  );

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const benchPlayers = useMemo(
    () => mySquadPlayers.filter((p) => !selectedIdSet.has(p.id)),
    [mySquadPlayers, selectedIdSet]
  );

  const handleAddPlayer = (playerId: string) => {
    if (isMyXiServerLocked || isSubmittingCurrentTurn || selectedIds.length >= TOURNAMENT_XI_SIZE) return;
    if (selectedIdSet.has(playerId)) return;
    setSubmitFailureNotice(null);
    onClearServerError?.();
    setSelectedIds((prev) => [...prev, playerId]);
  };

  const handleRemovePlayer = (playerId: string) => {
    if (isMyXiServerLocked || isSubmittingCurrentTurn) return;
    setSubmitFailureNotice(null);
    onClearServerError?.();
    setSelectedIds((prev) => prev.filter((id) => id !== playerId));
  };

  const handleMoveOrder = (index: number, direction: -1 | 1) => {
    if (isMyXiServerLocked || isSubmittingCurrentTurn) return;
    const target = index + direction;
    if (target < 0 || target >= selectedIds.length) return;
    setSubmitFailureNotice(null);
    onClearServerError?.();
    setSelectedIds((prev) => {
      const next = [...prev];
      const tmp = next[index];
      next[index] = next[target];
      next[target] = tmp;
      return next;
    });
  };

  const handleAutoFill = () => {
    if (isMyXiServerLocked || isSubmittingCurrentTurn || mySquadPlayers.length === 0) return;
    setSubmitFailureNotice(null);
    onClearServerError?.();
    const optimal = buildOptimalLegalXI(mySquadPlayers, TOURNAMENT_MAX_OVERSEAS_XI);
    setSelectedIds(optimal.map((p) => p.id));
  };

  const handleSubmitXI = () => {
    if (!selectedMatch || !roomClient || !currentTurnKey) return;
    if (!xiValidation.valid || isMyXiServerLocked || isSubmittingCurrentTurn) return;
    if (!wsConnected || !roomClient.isConnected()) {
      setSubmitFailureNotice('Offline — wait for reconnect before locking your Playing XI.');
      return;
    }
    setSubmitFailureNotice(null);
    onClearServerError?.();
    setSubmittingTurnKey(currentTurnKey);
    roomClient.submitMatchXI(selectedMatch.matchId, selectedMatch.turnId, selectedIds);
  };

  const handleSubmitBatting = (needsLastBallBatter: boolean) => {
    if (!selectedMatch || !roomClient || !currentTurnKey || !activeInnings) return;
    if (selectedMatch.battingLocked || roomState.isPaused || isRevealingOver) return;
    if (needsLastBallBatter && !activeInnings.unusedBatterIds.includes(selectedNextBatterId)) {
      setSubmitFailureNotice('Select the next batter before locking your over tactic.');
      return;
    }
    if (!wsConnected || !roomClient.isConnected()) {
      setSubmitFailureNotice('Offline — wait for reconnect before locking your tactic.');
      return;
    }
    setSubmitFailureNotice(null);
    onClearServerError?.();
    setSubmittingTurnKey(currentTurnKey);
    roomClient.submitBattingTactic(
      selectedMatch.matchId,
      selectedMatch.turnId,
      selectedTactic,
      needsLastBallBatter ? selectedNextBatterId : undefined
    );
  };

  const handleSubmitBowling = () => {
    if (!selectedMatch || !roomClient || !currentTurnKey) return;
    if (selectedMatch.bowlingLocked || roomState.isPaused || isRevealingOver) return;
    if (!selectedBowlerId) {
      setSubmitFailureNotice('Select a bowler before locking your bowling plan.');
      return;
    }
    if (!wsConnected || !roomClient.isConnected()) {
      setSubmitFailureNotice('Offline — wait for reconnect before locking your bowling plan.');
      return;
    }
    setSubmitFailureNotice(null);
    onClearServerError?.();
    setSubmittingTurnKey(currentTurnKey);
    roomClient.submitBowlingPlan(
      selectedMatch.matchId,
      selectedMatch.turnId,
      selectedBowlerId,
      selectedPlacement
    );
  };

  const handleSubmitNextBatter = () => {
    if (!selectedMatch || !roomClient || !currentTurnKey || !activeInnings) return;
    if (roomState.isPaused || isRevealingOver) return;
    if (!activeInnings.unusedBatterIds.includes(selectedNextBatterId)) {
      setSubmitFailureNotice('Choose an unused batter to continue.');
      return;
    }
    if (!wsConnected || !roomClient.isConnected()) {
      setSubmitFailureNotice('Offline — wait for reconnect before sending the next batter.');
      return;
    }
    setSubmitFailureNotice(null);
    onClearServerError?.();
    setSubmittingTurnKey(currentTurnKey);
    roomClient.submitNextBatter(selectedMatch.matchId, selectedMatch.turnId, selectedNextBatterId);
  };

  const renderStandingsView = () => {
    const standings = roomState.tournament?.standings || [];
    if (standings.length === 0) {
      return (
        <div className={styles.scrollBody}>
          <div className={styles.infoCenterCard}>
            <h3 className={styles.sectionTitle}>POINTS TABLE</h3>
            <p className={styles.sectionHint} style={{ margin: 0 }}>
              Standings will populate once the tournament fixtures are ready.
            </p>
          </div>
        </div>
      );
    }

    return (
      <div className={styles.scrollBody}>
        <div className={styles.cockpitStack}>
          <section className={styles.decisionPanel} aria-label="Tournament points table">
            <div className={styles.panelHeaderRow}>
              <h3 className={styles.sectionTitle}>
                <IconTrophy size={15} /> POINTS TABLE · {roomState.tournament?.format.replace(/_/g, ' ')}
              </h3>
              <span className={styles.sectionHint}>
                {roomState.tournament?.phase === 'COMPLETED' ? 'FINAL' : roomState.tournament?.phase}
              </span>
            </div>

            <div className={styles.standingsTableWrap}>
              <table className={styles.standingsTable}>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>TEAM</th>
                    <th>P</th>
                    <th>W</th>
                    <th>L</th>
                    <th>T</th>
                    <th>PTS</th>
                    <th>NRR</th>
                  </tr>
                </thead>
                <tbody>
                  {standings.map((row) => {
                    const isMine = row.teamCode === myTeamCode;
                    return (
                      <tr
                        key={row.teamCode}
                        className={`${isMine ? styles.standingRowMine : ''} ${
                          row.qualified ? styles.standingRowQualified : ''
                        }`}
                      >
                        <td className="tabular-nums">{row.rank}</td>
                        <td>
                          <div className={styles.standingTeamCell}>
                            <span className={styles.standingTeamCode}>{row.teamCode}</span>
                            {isMine && <span className={styles.youTag}>YOU</span>}
                            {row.qualified && <span className={styles.qualifyTag}>Q</span>}
                          </div>
                        </td>
                        <td className="tabular-nums">{row.played}</td>
                        <td className="tabular-nums">{row.won}</td>
                        <td className="tabular-nums">{row.lost}</td>
                        <td className="tabular-nums">{row.tied}</td>
                        <td className={`${styles.standingPts} tabular-nums`}>{row.points}</td>
                        <td
                          className={`${
                            row.nrr >= 0 ? styles.nrrPos : styles.nrrNeg
                          } tabular-nums`}
                        >
                          {formatStandingNrr(row.nrr)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    );
  };

  const renderFixturesView = () => {
    const fixtures = roomState.tournament?.fixtures || [];
    return (
      <div className={styles.scrollBody}>
        <div className={styles.cockpitStack}>
          {fixtures.length === 0 ? (
            <div className={styles.infoCenterCard}>
              <h3 className={styles.sectionTitle}>FIXTURES &amp; RESULTS</h3>
              <p className={styles.sectionHint} style={{ margin: 0 }}>
                No tournament fixtures scheduled.
              </p>
            </div>
          ) : (
            <div className={styles.fixturesList}>
              {fixtures.map((fx) => {
                const liveMatch = roomState.activeMatches?.[fx.matchId];
                const isLive = fx.status === 'IN_PROGRESS' && Boolean(liveMatch);
                const isDone = fx.status === 'COMPLETED' && Boolean(fx.result);
                const liveInnings = liveMatch ? resolveAuthoritativeInnings(liveMatch) : null;
                return (
                  <article
                    key={fx.matchId}
                    className={`${styles.fixtureCard} ${isLive ? styles.fixtureCardLive : ''}`}
                  >
                    <div className={styles.fixtureCardTop}>
                      <span className={styles.fixtureRoundMeta}>
                        R{fx.roundNumber} · {fx.label.toUpperCase()}
                      </span>
                      <span
                        className={`${styles.fixtureStatusPill} ${
                          isLive
                            ? styles.fixtureStatusLive
                            : isDone
                            ? styles.fixtureStatusDone
                            : styles.fixtureStatusPending
                        }`}
                      >
                        {isLive ? 'LIVE' : fx.status}
                      </span>
                    </div>

                    <div className={styles.fixtureMatchupRow}>
                      <span className={styles.fixtureTeamName}>
                        {fx.teamACode || 'TBD'}
                        {fx.teamACode && fx.teamACode === myTeamCode ? ' (YOU)' : ''}
                      </span>
                      <span className={styles.fixtureVs}>VS</span>
                      <span className={styles.fixtureTeamName}>
                        {fx.teamBCode || 'TBD'}
                        {fx.teamBCode && fx.teamBCode === myTeamCode ? ' (YOU)' : ''}
                      </span>
                    </div>

                    {isDone && fx.result && (
                      <div className={styles.fixtureResultBlock}>
                        <div className={`${styles.fixtureScoreRow} tabular-nums`}>
                          <span>
                            {fx.teamACode}: {formatTeamScoreSummary(fx.result.teamAScore)}
                          </span>
                          <span>
                            {fx.teamBCode}: {formatTeamScoreSummary(fx.result.teamBScore)}
                          </span>
                        </div>
                        <div className={styles.fixtureMarginLine}>
                          <strong>{fx.result.marginText}</strong>
                          {fx.result.isSuperOverTieBreaker && (
                            <span className={styles.superOverBadge}>SUPER OVER</span>
                          )}
                        </div>
                        {fx.result.playerOfMatchName && (
                          <div className={styles.potmLine}>
                            <IconTrophy size={13} />
                            <span>Player of the Match: {fx.result.playerOfMatchName}</span>
                          </div>
                        )}
                      </div>
                    )}

                    {isLive && liveMatch && (
                      <div className={styles.fixtureLiveFooter}>
                        <span className={`${styles.sectionHint} tabular-nums`}>
                          {liveMatch.turnState === 'XI_PREP'
                            ? 'XI Selection in progress'
                            : liveInnings
                            ? `${liveInnings.battingTeamCode} ${liveInnings.runs}/${liveInnings.wickets} (${formatOversText(liveInnings.legalBalls)} ov)`
                            : 'Match Live'}
                        </span>
                        <button
                          type="button"
                          className={styles.switchMatchBtn}
                          onClick={() => {
                            setSelectedMatchId(fx.matchId);
                            setActiveTab('MATCH');
                          }}
                        >
                          {myTeamCode && (fx.teamACode === myTeamCode || fx.teamBCode === myTeamCode)
                            ? 'OPEN MATCH'
                            : 'SPECTATE'}
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderInningsCard = (title: string, inn: MatchInningsPublicState) => {
    const batters = Object.values(inn.batters || {}).sort((a, b) => a.battingOrder - b.battingOrder);
    const bowlers = Object.values(inn.bowlers || {}).filter(
      (b) => b.legalBalls > 0 || b.runsConceded > 0 || b.wickets > 0 || b.wides > 0 || b.noBalls > 0
    );
    return (
      <section key={title} className={styles.decisionPanel}>
        <div className={styles.panelHeaderRow}>
          <h3 className={styles.sectionTitle}>
            {title} · {inn.battingTeamCode}
          </h3>
          <span className={`${styles.scorecardTotalChip} tabular-nums`}>
            {inn.runs}/{inn.wickets} ({formatOversText(inn.legalBalls)} ov)
          </span>
        </div>

        <div className={styles.standingsTableWrap}>
          <table className={styles.standingsTable}>
            <thead>
              <tr>
                <th>BATTER</th>
                <th>R</th>
                <th>B</th>
                <th>4s</th>
                <th>6s</th>
                <th>SR</th>
              </tr>
            </thead>
            <tbody>
              {batters.map((bat) => {
                const sr = bat.balls > 0 ? ((bat.runs * 100) / bat.balls).toFixed(1) : '0.0';
                const hasNotBatted =
                  !bat.isOut &&
                  bat.balls === 0 &&
                  bat.runs === 0 &&
                  (inn.unusedBatterIds || []).includes(bat.playerId);
                const statusText = bat.isOut
                  ? bat.dismissalText || bat.dismissalType || 'out'
                  : hasNotBatted
                  ? inn.completed
                    ? 'did not bat'
                    : 'yet to bat'
                  : 'not out';
                return (
                  <tr key={bat.playerId}>
                    <td>
                      <div className={styles.scorecardNameCell}>
                        <strong>
                          {bat.name}
                          {!bat.isOut && !hasNotBatted ? '*' : ''}
                        </strong>
                        <span className={styles.dismissalSubText}>{statusText}</span>
                      </div>
                    </td>
                    <td className={`${styles.standingPts} tabular-nums`}>
                      {hasNotBatted ? '-' : bat.runs}
                    </td>
                    <td className="tabular-nums">{hasNotBatted ? '-' : bat.balls}</td>
                    <td className="tabular-nums">{hasNotBatted ? '-' : bat.fours}</td>
                    <td className="tabular-nums">{hasNotBatted ? '-' : bat.sixes}</td>
                    <td className="tabular-nums">{hasNotBatted ? '-' : sr}</td>
                  </tr>
                );
              })}
              {(() => {
                const ext = inn.extras || { wides: 0, noBalls: 0, byes: 0, legByes: 0 };
                const totalExtras = ext.wides + ext.noBalls + ext.byes + ext.legByes;
                return (
                  <tr>
                    <td colSpan={6} className={styles.dismissalSubText}>
                      Extras: <strong className="tabular-nums">{totalExtras}</strong>{' '}
                      <span className="tabular-nums">
                        (w {ext.wides}, nb {ext.noBalls}, b {ext.byes}, lb {ext.legByes})
                      </span>{' '}
                      · Total:{' '}
                      <strong className="tabular-nums">
                        {inn.runs}/{inn.wickets} ({formatOversText(inn.legalBalls)} ov)
                      </strong>
                    </td>
                  </tr>
                );
              })()}
            </tbody>
          </table>
        </div>

        {bowlers.length > 0 && (
          <div className={styles.standingsTableWrap}>
            <table className={styles.standingsTable}>
              <thead>
                <tr>
                  <th>BOWLER ({inn.bowlingTeamCode})</th>
                  <th>O</th>
                  <th>M</th>
                  <th>R</th>
                  <th>W</th>
                  <th>ECON</th>
                </tr>
              </thead>
              <tbody>
                {bowlers.map((bw) => {
                  const econ =
                    bw.legalBalls > 0 ? ((bw.runsConceded * 6) / bw.legalBalls).toFixed(2) : '0.00';
                  return (
                    <tr key={bw.playerId}>
                      <td>
                        <strong>{bw.name}</strong>
                      </td>
                      <td className="tabular-nums">{formatOversText(bw.legalBalls)}</td>
                      <td className="tabular-nums">{bw.maidens}</td>
                      <td className="tabular-nums">{bw.runsConceded}</td>
                      <td className={`${styles.standingPts} tabular-nums`}>{bw.wickets}</td>
                      <td className="tabular-nums">{econ}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    );
  };

  const renderScorecardView = () => {
    if (!selectedMatch || !selectedMatch.innings1) {
      return (
        <div className={styles.scrollBody}>
          <div className={styles.infoCenterCard}>
            <h3 className={styles.sectionTitle}>MATCH SCORECARD</h3>
            <p className={styles.sectionHint} style={{ margin: 0 }}>
              Full batting and bowling cards appear once the match starts.
            </p>
          </div>
        </div>
      );
    }

    return (
      <div className={styles.scrollBody}>
        <div className={styles.cockpitStack}>
          {renderInningsCard('1ST INNINGS', selectedMatch.innings1)}
          {selectedMatch.innings2 && renderInningsCard('2ND INNINGS', selectedMatch.innings2)}
          {selectedMatch.superOver1 && renderInningsCard('SUPER OVER 1', selectedMatch.superOver1)}
          {selectedMatch.superOver2 && renderInningsCard('SUPER OVER 2', selectedMatch.superOver2)}

          {selectedMatch.overSummaries.length > 0 && (
            <section className={styles.decisionPanel}>
              <h3 className={styles.sectionTitle}>OVER-BY-OVER SUMMARY</h3>
              <div className={styles.overHistoryList}>
                {[...selectedMatch.overSummaries].reverse().map((ov, i) => (
                  <div key={`${ov.innings}-${ov.overNumber}-${i}`} className={styles.overHistoryItem}>
                    <span className={`${styles.overHistoryBadge} tabular-nums`}>
                      {ov.isSuperOver ? `SO${ov.innings}` : `INN${ov.innings}`} · OV {ov.overNumber}
                    </span>
                    <span className={styles.overHistoryText}>
                      {ov.bowlerName} · <strong>{ov.runsInOver}r / {ov.wicketsInOver}w</strong> · {ov.tactic} vs{' '}
                      {ov.placement} ({ov.summaryLine})
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    );
  };

  // Completed tournament final view (Stage 3)
  if (roomState.phase === 'COMPLETED' && roomState.tournament) {
    const trn = roomState.tournament;
    return (
      <div className={styles.stageShell}>
        <div className={styles.topBar}>
          <div className={styles.matchHeaderMeta}>
            <div className={styles.matchLabelRow}>
              <span className={styles.roundTag}>
                <IconTrophy size={13} /> TOURNAMENT CONCLUDED
              </span>
            </div>
            <h2 className={styles.matchTeamsHeading}>
              CHAMPION: {trn.championTeamCode || 'TBD'}
              {trn.runnerUpTeamCode ? ` · RUNNER-UP: ${trn.runnerUpTeamCode}` : ''}
            </h2>
          </div>

          <div className={styles.topControls}>
            <button type="button" className={styles.lockCtaBtn} style={{ minHeight: '44px', flex: '0 0 auto' }} onClick={onReturnHome}>
              <IconHome size={15} />
              <span>RETURN HOME</span>
            </button>
          </div>
        </div>

        <div className={styles.stageNavBar} role="tablist" aria-label="Tournament results sections">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'STANDINGS'}
            className={`${styles.stageNavTab} ${activeTab === 'STANDINGS' ? styles.stageNavTabActive : ''}`}
            onClick={() => setActiveTab('STANDINGS')}
          >
            <IconTrophy size={14} />
            <span>STANDINGS</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'FIXTURES'}
            className={`${styles.stageNavTab} ${activeTab === 'FIXTURES' ? styles.stageNavTabActive : ''}`}
            onClick={() => setActiveTab('FIXTURES')}
          >
            <IconList size={14} />
            <span>RESULTS &amp; FIXTURES ({trn.fixtures.length})</span>
          </button>
        </div>

        {activeTab === 'STANDINGS' ? renderStandingsView() : renderFixturesView()}
      </div>
    );
  }

  if (!selectedMatch) {
    return (
      <div className={styles.stageShell}>
        <div className={styles.scrollBody}>
          <div className={styles.infoCenterCard}>
            <h2 className={styles.matchTeamsHeading}>LOADING TOURNAMENT...</h2>
            <p className={styles.sectionHint} style={{ margin: 0 }}>
              Syncing active fixtures from the server.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const isUrgent = !roomState.isPaused && secondsLeft <= 10;

  return (
    <div className={styles.stageShell}>
      {/* Top Match & Clock Header */}
      <div className={styles.topBar}>
        <div className={styles.matchHeaderMeta}>
          <div className={styles.matchLabelRow}>
            <span className={styles.roundTag}>
              ROUND {selectedMatch.roundNumber} · {selectedMatch.label.toUpperCase()}
            </span>
          </div>
          <h2 className={styles.matchTeamsHeading}>
            {selectedMatch.teamACode} VS {selectedMatch.teamBCode}
          </h2>
        </div>

        <div className={styles.topControls}>
          <div
            className={`${styles.timerPill} tabular-nums ${
              roomState.isPaused
                ? styles.timerPillPaused
                : isRevealingOver
                ? styles.timerPillReveal
                : isUrgent
                ? styles.timerPillUrgent
                : ''
            }`}
            aria-label="Turn countdown timer"
          >
            <IconClock size={14} />
            <span>
              {roomState.isPaused
                ? `PAUSED (${String(secondsLeft).padStart(2, '0')}s)`
                : isRevealingOver
                ? `BALLS ${String(secondsLeft).padStart(2, '0')}s`
                : `${String(secondsLeft).padStart(2, '0')}s`}
            </span>
          </div>

          {isHost && (
            <button
              type="button"
              className={styles.hostPauseBtn}
              onClick={() => (roomState.isPaused ? roomClient?.resumeTournament() : roomClient?.pauseTournament())}
            >
              {roomState.isPaused ? <IconPlay size={13} /> : <IconPause size={13} />}
              <span>{roomState.isPaused ? 'RESUME' : 'PAUSE'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Stage 3 Navigation Bar */}
      <div className={styles.stageNavBar} role="tablist" aria-label="Tournament views">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'MATCH'}
          className={`${styles.stageNavTab} ${activeTab === 'MATCH' ? styles.stageNavTabActive : ''}`}
          onClick={() => setActiveTab('MATCH')}
        >
          <IconBat size={14} />
          <span>LIVE MATCH</span>
        </button>
        {selectedMatch.phase !== 'XI_PREP' && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'SCORECARD'}
            className={`${styles.stageNavTab} ${activeTab === 'SCORECARD' ? styles.stageNavTabActive : ''}`}
            onClick={() => setActiveTab('SCORECARD')}
          >
            <IconList size={14} />
            <span>SCORECARD</span>
          </button>
        )}
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'STANDINGS'}
          className={`${styles.stageNavTab} ${activeTab === 'STANDINGS' ? styles.stageNavTabActive : ''}`}
          onClick={() => setActiveTab('STANDINGS')}
        >
          <IconTrophy size={14} />
          <span>STANDINGS</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'FIXTURES'}
          className={`${styles.stageNavTab} ${activeTab === 'FIXTURES' ? styles.stageNavTabActive : ''}`}
          onClick={() => setActiveTab('FIXTURES')}
        >
          <IconShield size={14} />
          <span>FIXTURES</span>
        </button>
      </div>

      {/* Parallel Round Match Switcher */}
      {activeTab === 'MATCH' && activeMatchesList.length > 1 && (
        <div className={styles.fixtureSwitcher} role="tablist" aria-label="Round matches">
          {activeMatchesList.map((fx) => {
            const active = fx.matchId === selectedMatch.matchId;
            const includesMe = myTeamCode && (fx.teamACode === myTeamCode || fx.teamBCode === myTeamCode);
            return (
              <button
                key={fx.matchId}
                type="button"
                role="tab"
                aria-selected={active}
                className={`${styles.fixtureChip} ${active ? styles.fixtureChipActive : ''}`}
                onClick={() => setSelectedMatchId(fx.matchId)}
              >
                <span>
                  {fx.teamACode} vs {fx.teamBCode}
                </span>
                {includesMe && <span>(YOU)</span>}
              </button>
            );
          })}
        </div>
      )}

      {/* Connection / Restored Pause / Auto-Play Prompt Notices */}
      {!wsConnected && (
        <div className={styles.statusBannerDanger} role="alert">
          <IconAlert size={16} />
          <span>Disconnected from server — reconnecting automatically. Unsubmitted XI picks stay saved on this device.</span>
        </div>
      )}

      {roomState.isPaused && roomState.restoredPauseNotice && (
        <div className={styles.statusBannerWarn} role="status">
          <IconAlert size={16} />
          <span>
            {isHost
              ? 'Server restarted and paused active matches. Tap RESUME when players are ready.'
              : 'Match paused after server restart. Waiting for the host to resume.'}
          </span>
        </div>
      )}

      {autoPlayDeclineNotice && (
        <div className={styles.statusBannerInfo} role="status">
          <IconAlert size={15} />
          <span style={{ flex: 1 }}>{autoPlayDeclineNotice}</span>
          <button
            type="button"
            className={styles.bannerDismissBtn}
            onClick={() => setAutoPlayDeclineNotice(null)}
            aria-label="Dismiss auto-play notice"
          >
            <IconClose size={14} />
          </button>
        </div>
      )}

      {/* Stage 3 Accept / Decline Auto-Play Prompt for Opposing Captain */}
      {selectedMatch.turnState !== 'COMPLETED' && (() => {
        const iVoted = Boolean(myTeamCode && selectedMatch.autoPlayVotes.includes(myTeamCode));
        const oppVoted = Boolean(opponentTeamCode && selectedMatch.autoPlayVotes.includes(opponentTeamCode));
        const ownerA = roomState.teamAssignments[selectedMatch.teamACode];
        const ownerB = roomState.teamAssignments[selectedMatch.teamBCode];
        const capAConn = Boolean(ownerA && roomState.participants[ownerA]?.connected);
        const capBConn = Boolean(ownerB && roomState.participants[ownerB]?.connected);
        const anyCaptainOffline = !capAConn || !capBConn;

        if (isCaptainInSelectedMatch && oppVoted && !iVoted) {
          return (
            <div className={styles.autoPlayPromptBar} role="alertdialog" aria-label="Auto-play request">
              <div className={styles.autoPlayPromptText}>
                <IconBolt size={16} />
                <span>
                  <strong>{opponentTeamCode}</strong> wants to Auto-Play the rest of this match.
                </span>
              </div>
              <div className={styles.autoPlayPromptActions}>
                <button
                  type="button"
                  className={styles.autoPlayAcceptBtn}
                  disabled={!wsConnected}
                  onClick={() => roomClient?.autoPlayMatch(selectedMatch.matchId, false)}
                >
                  <IconCheck size={14} />
                  <span>ACCEPT</span>
                </button>
                <button
                  type="button"
                  className={styles.autoPlayDeclineBtn}
                  disabled={!wsConnected}
                  onClick={() => roomClient?.autoPlayMatch(selectedMatch.matchId, true)}
                >
                  <IconClose size={14} />
                  <span>DECLINE</span>
                </button>
              </div>
            </div>
          );
        }

        if (activeTab !== 'MATCH') return null;

        if (isCaptainInSelectedMatch && iVoted) {
          return (
            <div className={styles.autoPlayWaitStrip}>
              <span>
                AUTO-PLAY REQUESTED · Waiting for {opponentTeamCode} to Accept or Decline…
              </span>
              <button
                type="button"
                className={styles.autoPlayDeclineBtn}
                disabled={!wsConnected}
                onClick={() => roomClient?.autoPlayMatch(selectedMatch.matchId, true)}
              >
                CANCEL
              </button>
            </div>
          );
        }

        return (
          <div className={styles.autoPlayBar}>
            {isCaptainInSelectedMatch ? (
              <button
                type="button"
                className={styles.autoPlayTriggerBtn}
                disabled={!wsConnected || !roomClient}
                onClick={() => {
                  setAutoPlayDeclineNotice(null);
                  roomClient?.autoPlayMatch(selectedMatch.matchId, false);
                }}
              >
                <IconBolt size={14} />
                <span>REQUEST AUTO-PLAY MATCH</span>
              </button>
            ) : isHost ? (
              <button
                type="button"
                className={styles.autoPlayTriggerBtn}
                disabled={!wsConnected || !roomClient || !anyCaptainOffline}
                title={
                  anyCaptainOffline
                    ? 'Simulate match immediately while a captain is disconnected'
                    : 'Both captains are online — only captains may auto-play this match'
                }
                onClick={() => roomClient?.autoPlayMatch(selectedMatch.matchId, false)}
              >
                <IconBolt size={14} />
                <span>
                  {anyCaptainOffline
                    ? 'HOST AUTO-PLAY (CAPTAIN OFFLINE)'
                    : 'AUTO-PLAY CONTROLLED BY CAPTAINS'}
                </span>
              </button>
            ) : null}
          </div>
        );
      })()}

      {activeTab === 'STANDINGS'
        ? renderStandingsView()
        : activeTab === 'FIXTURES'
        ? renderFixturesView()
        : activeTab === 'SCORECARD'
        ? renderScorecardView()
        : (selectedMatch.turnState === 'XI_PREP' ? (
        isCaptainInSelectedMatch ? (
          <>
            <div className={styles.xiStatusStrip}>
              <div className={styles.xiRuleChips}>
                <span className={selectedIds.length === TOURNAMENT_XI_SIZE ? styles.ruleChipOk : styles.ruleChipNeed}>
                  XI: {selectedIds.length}/{TOURNAMENT_XI_SIZE}
                </span>
                <span className={xiValidation.wkCount >= TOURNAMENT_MIN_WK_XI ? styles.ruleChipOk : styles.ruleChipNeed}>
                  <IconGloves size={12} /> WK: {xiValidation.wkCount}/{TOURNAMENT_MIN_WK_XI}+
                </span>
                <span
                  className={
                    xiValidation.overseasCount <= TOURNAMENT_MAX_OVERSEAS_XI ? styles.ruleChipOk : styles.ruleChipNeed
                  }
                >
                  <IconPlane size={12} /> OS: {xiValidation.overseasCount}/{TOURNAMENT_MAX_OVERSEAS_XI}
                </span>
              </div>

              <button
                type="button"
                className={styles.autoFillBtn}
                disabled={isMyXiServerLocked || isSubmittingCurrentTurn || mySquadPlayers.length < TOURNAMENT_XI_SIZE}
                onClick={handleAutoFill}
              >
                <IconBolt size={14} />
                <span>AUTO-FILL XI</span>
              </button>
            </div>

            <div className={styles.scrollBody}>
              <div className={styles.twoColGrid}>
                {/* Selected Batting Order */}
                <section className={styles.sectionCard} aria-label="Playing XI batting order">
                  <div className={styles.sectionHeader}>
                    <h3 className={styles.sectionTitle}>PLAYING XI &amp; BATTING ORDER</h3>
                    <span className={styles.sectionHint}>
                      {isMyXiServerLocked ? 'Confirmed by server' : 'Tap ▲ ▼ to set order'}
                    </span>
                  </div>

                  {selectedIds.length === 0 ? (
                    <div className={styles.emptyHint}>
                      Select 11 players from your squad (min 1 wicketkeeper, max 4 overseas) or tap AUTO-FILL XI.
                    </div>
                  ) : (
                    <div className={styles.playerList}>
                      {selectedIds.map((pid, idx) => {
                        const player = playerById.get(pid);
                        if (!player) return null;
                        const isWk = isPlayerWicketKeeper(player);
                        return (
                          <div key={pid} className={styles.playerRow}>
                            <div className={styles.playerRowLeft}>
                              <span className={`${styles.orderSlot} tabular-nums`}>#{idx + 1}</span>
                              <div className={styles.playerTextGroup}>
                                <span className={styles.playerName}>{player.name}</span>
                                <div className={styles.playerMetaRow}>
                                  <span>{player.subRole || player.role}</span>
                                  {isWk && <span className={styles.wkBadge}>WK</span>}
                                  {player.isOverseas && <span className={styles.osBadge}>OS</span>}
                                  <span className={`${styles.ovrBadge} tabular-nums`}>
                                    OVR {player.auction.overallRating}
                                  </span>
                                </div>
                              </div>
                            </div>

                            {!isMyXiServerLocked && (
                              <div className={styles.rowActions}>
                                <button
                                  type="button"
                                  className={styles.tapBtn}
                                  disabled={isSubmittingCurrentTurn || idx === 0}
                                  onClick={() => handleMoveOrder(idx, -1)}
                                  aria-label={`Move ${player.name} up`}
                                >
                                  <IconChevronUp size={18} />
                                </button>
                                <button
                                  type="button"
                                  className={styles.tapBtn}
                                  disabled={isSubmittingCurrentTurn || idx === selectedIds.length - 1}
                                  onClick={() => handleMoveOrder(idx, 1)}
                                  aria-label={`Move ${player.name} down`}
                                >
                                  <IconChevronDown size={18} />
                                </button>
                                <button
                                  type="button"
                                  className={`${styles.tapBtn} ${styles.tapRemoveBtn}`}
                                  disabled={isSubmittingCurrentTurn}
                                  onClick={() => handleRemovePlayer(pid)}
                                  aria-label={`Remove ${player.name}`}
                                >
                                  <IconClose size={16} />
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Bench / Available Squad */}
                {!isMyXiServerLocked && (
                  <section className={styles.sectionCard} aria-label="Bench players">
                    <div className={styles.sectionHeader}>
                      <h3 className={styles.sectionTitle}>AVAILABLE SQUAD ({benchPlayers.length})</h3>
                      <span className={styles.sectionHint}>No min batters or bowlers</span>
                    </div>

                    {benchPlayers.length === 0 ? (
                      <div className={styles.emptyHint}>All squad players are in your XI.</div>
                    ) : (
                      <div className={styles.playerList}>
                        {benchPlayers.map((player) => {
                          const isWk = isPlayerWicketKeeper(player);
                          return (
                            <div key={player.id} className={styles.playerRow}>
                              <div className={styles.playerRowLeft}>
                                <div className={styles.playerTextGroup}>
                                  <span className={styles.playerName}>{player.name}</span>
                                  <div className={styles.playerMetaRow}>
                                    <span>{player.subRole || player.role}</span>
                                    {isWk && <span className={styles.wkBadge}>WK</span>}
                                    {player.isOverseas && <span className={styles.osBadge}>OS</span>}
                                    <span className={`${styles.ovrBadge} tabular-nums`}>
                                      BAT {player.auction.battingRating} · BOWL {player.auction.bowlingRating}
                                    </span>
                                  </div>
                                </div>
                              </div>
                              <button
                                type="button"
                                className={styles.addBenchBtn}
                                disabled={isSubmittingCurrentTurn || selectedIds.length >= TOURNAMENT_XI_SIZE}
                                onClick={() => handleAddPlayer(player.id)}
                              >
                                + ADD
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}
              </div>
            </div>

            {/* Sticky Bottom Lock Bar */}
            <div className={styles.bottomLockBar}>
              {submitFailureNotice && (
                <div className={styles.statusBannerDanger} role="alert" style={{ borderRadius: '6px' }}>
                  <IconAlert size={15} />
                  <span>{submitFailureNotice}</span>
                </div>
              )}

              <div className={styles.bottomLockInner}>
                <div className={styles.lockStatusMeta}>
                  <span className={styles.opponentStatusLine}>
                    {isMyXiServerLocked
                      ? isOpponentXiServerLocked
                        ? 'Both Playing XIs locked — launching match…'
                        : 'Your XI is locked on server. Waiting for opponent captain…'
                      : isOpponentXiServerLocked
                      ? 'Opponent captain already locked their XI. Waiting for you.'
                      : 'Pick 11 players & batting order before timer ends.'}
                  </span>
                  {!xiValidation.valid && !isMyXiServerLocked && (
                    <span className={styles.validationReasonLine}>{xiValidation.reasons[0]}</span>
                  )}
                </div>

                {isMyXiServerLocked ? (
                  <div className={styles.lockedBadge} role="status">
                    <IconCheck size={16} />
                    <span>XI LOCKED BY SERVER</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    className={styles.lockCtaBtn}
                    disabled={
                      !xiValidation.valid ||
                      !wsConnected ||
                      isSubmittingCurrentTurn ||
                      Boolean(roomState.isPaused)
                    }
                    onClick={handleSubmitXI}
                  >
                    <IconLock size={16} />
                    <span>
                      {isSubmittingCurrentTurn
                        ? 'CONFIRMING WITH SERVER...'
                        : `LOCK PLAYING XI`}
                    </span>
                  </button>
                )}
              </div>
            </div>
          </>
        ) : (
          /* Spectator / Idle Manager during XI_PREP */
          <div className={styles.scrollBody}>
            <div className={styles.infoCenterCard}>
              <h3 className={styles.sectionTitle}>PLAYING XI PREPARATION IN PROGRESS</h3>
              <p className={styles.sectionHint} style={{ margin: 0 }}>
                Captains for {selectedMatch.teamACode} and {selectedMatch.teamBCode} are finalizing their 11-player lineups ({secondsLeft}s remaining).
              </p>
              <div className={styles.teamLockGrid}>
                <div
                  className={`${styles.teamLockBox} ${
                    selectedMatch.xiSubmitted.teamA ? styles.teamLockBoxDone : ''
                  }`}
                >
                  <strong>{selectedMatch.teamACode}</strong>
                  <span className={styles.sectionHint}>
                    {selectedMatch.xiSubmitted.teamA ? 'XI Locked' : 'Selecting XI...'}
                  </span>
                </div>
                <div
                  className={`${styles.teamLockBox} ${
                    selectedMatch.xiSubmitted.teamB ? styles.teamLockBoxDone : ''
                  }`}
                >
                  <strong>{selectedMatch.teamBCode}</strong>
                  <span className={styles.sectionHint}>
                    {selectedMatch.xiSubmitted.teamB ? 'XI Locked' : 'Selecting XI...'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )
      ) : (
        /* Stage 2 Live Match Cockpit & Ball-by-Ball Reveal */
        (() => {
          const allBalls = selectedMatch.recentBalls || [];
          const displayInnings = isRevealingOver
            ? resolveRevealTargetInnings(selectedMatch, allBalls) ?? activeInnings
            : activeInnings;

          if (!displayInnings) {
            return (
              <div className={styles.scrollBody}>
                <div className={styles.infoCenterCard}>
                  <h3 className={styles.sectionTitle}>SYNCING LIVE INNINGS...</h3>
                </div>
              </div>
            );
          }

          const inningsMatchingBalls = allBalls.filter(
            (b) =>
              b.innings === displayInnings.inningsNumber &&
              Boolean(b.isSuperOver) === Boolean(displayInnings.isSuperOver)
          );
          const batchCount = Math.max(
            1,
            Math.min(allBalls.length, selectedMatch.revealBallCount ?? allBalls.length)
          );
          const priorCount = Math.max(0, allBalls.length - batchCount);
          const batchBalls = allBalls.slice(priorCount);
          const revealStartMs =
            selectedMatch.revealEndsAt && batchBalls.length > 0
              ? selectedMatch.revealEndsAt - batchBalls.length * REVEAL_MS_PER_BALL
              : serverNowMs;
          const revealedInBatch = isRevealingOver
            ? Math.max(
                1,
                Math.min(
                  batchBalls.length,
                  Math.floor((serverNowMs - revealStartMs) / REVEAL_MS_PER_BALL) + 1
                )
              )
            : batchBalls.length;

          const visibleBalls = isRevealingOver
            ? [...allBalls.slice(0, priorCount), ...batchBalls.slice(0, revealedInBatch)]
            : inningsMatchingBalls;
          const latestBall = visibleBalls.length > 0 ? visibleBalls[visibleBalls.length - 1] : null;

          const dispRuns = isRevealingOver && latestBall ? latestBall.scoreAfter : displayInnings.runs;
          const dispWickets = isRevealingOver && latestBall ? latestBall.wicketsAfter : displayInnings.wickets;
          const dispLegalBalls = isRevealingOver && latestBall ? latestBall.legalBallsAfter : displayInnings.legalBalls;
          const runRate =
            dispLegalBalls > 0 ? ((dispRuns * 6) / dispLegalBalls).toFixed(2) : '0.00';

          const targetRuns = displayInnings.target;
          const ballsRemainingInInnings = Math.max(0, displayInnings.maxOvers * 6 - dispLegalBalls);
          const runsNeeded = targetRuns !== null ? Math.max(0, targetRuns - dispRuns) : null;
          const reqRunRate =
            runsNeeded !== null && ballsRemainingInInnings > 0
              ? ((runsNeeded * 6) / ballsRemainingInInnings).toFixed(2)
              : null;

          const strikerId = isRevealingOver && latestBall ? latestBall.strikerId : displayInnings.strikerId;
          const nonStrikerId = isRevealingOver && latestBall ? latestBall.nonStrikerId : displayInnings.nonStrikerId;
          const bowlerId = isRevealingOver && latestBall ? latestBall.bowlerId : displayInnings.activeBowlerId;

          const strikerStats = strikerId ? displayInnings.batters?.[strikerId] : undefined;
          const nonStrikerStats = nonStrikerId ? displayInnings.batters?.[nonStrikerId] : undefined;
          const bowlerStats = bowlerId ? displayInnings.bowlers?.[bowlerId] : undefined;

          const strikerPlayer = resolveMatchPlayer(strikerId);
          const nonStrikerPlayer = resolveMatchPlayer(nonStrikerId);
          const bowlerPlayer = resolveMatchPlayer(bowlerId);

          const isBattingCaptain = Boolean(myTeamCode && myTeamCode === activeInnings?.battingTeamCode);
          const isBowlingCaptain = Boolean(myTeamCode && myTeamCode === activeInnings?.bowlingTeamCode);
          const needsLastBallBatter = Boolean(
            selectedMatch.turnState === 'OVER_LOCK' &&
              activeInnings &&
              (activeInnings.strikerId === null || activeInnings.nonStrikerId === null) &&
              activeInnings.unusedBatterIds.length > 0
          );

          const matchingOverSummaries = selectedMatch.overSummaries.filter(
            (ov) =>
              ov.innings === displayInnings.inningsNumber &&
              Boolean(ov.isSuperOver) === Boolean(displayInnings.isSuperOver)
          );
          const latestOverSummary =
            matchingOverSummaries.length > 0
              ? matchingOverSummaries[matchingOverSummaries.length - 1]
              : null;

          const isDecisionSubmitting = Boolean(currentTurnKey && submittingTurnKey === currentTurnKey);

          return (
            <div className={styles.scrollBody}>
              <div className={styles.cockpitStack}>
                {/* Scoreboard Broadcast Banner */}
                <section className={styles.scoreboardCard} aria-label="Live score">
                  <div className={styles.scoreboardTopRow}>
                    <div className={styles.scoreboardTeamBlock}>
                      <div className={styles.matchLabelRow}>
                        <span className={styles.inningsTag}>
                          {displayInnings.isSuperOver
                            ? `SUPER OVER ${displayInnings.inningsNumber}`
                            : displayInnings.inningsNumber === 1
                            ? '1ST INNINGS'
                            : '2ND INNINGS · CHASE'}
                        </span>
                        <span className={styles.pitchPill}>
                          {formatPitchLabel(selectedMatch.pitch)}
                        </span>
                        {selectedMatch.dewSecondInnings && displayInnings.inningsNumber === 2 && (
                          <span className={styles.dewPill}>DEW</span>
                        )}
                      </div>
                      <div className={styles.scoreLine}>
                        <span className={styles.scoreTeamCode}>{displayInnings.battingTeamCode}</span>
                        <span className={`${styles.scoreMainDigits} tabular-nums`}>
                          {dispRuns}/{dispWickets}
                        </span>
                        <span className={`${styles.scoreOvers} tabular-nums`}>
                          ({formatOversText(dispLegalBalls)} / {displayInnings.maxOvers} ov)
                        </span>
                      </div>
                    </div>

                    <div className={styles.ratesColumn}>
                      <span className={`${styles.rateChip} tabular-nums`}>CRR {runRate}</span>
                      {targetRuns !== null && (
                        <span className={`${styles.targetChip} tabular-nums`}>
                          NEED {runsNeeded} OFF {ballsRemainingInInnings}B
                          {reqRunRate ? ` · RRR ${reqRunRate}` : ''}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Active Crease & Bowler Mini Grid */}
                  <div className={styles.creaseGrid}>
                    <div className={styles.creasePlayerBox}>
                      <span className={styles.creaseRoleLabel}>ON STRIKE *</span>
                      <span className={styles.creaseName}>
                        {strikerPlayer?.name || strikerStats?.name || 'Waiting Batter'}
                      </span>
                      <span className={`${styles.creaseFigures} tabular-nums`}>
                        {strikerStats
                          ? `${strikerStats.runs} (${strikerStats.balls}) · ${strikerStats.fours}x4 ${strikerStats.sixes}x6`
                          : '0 (0)'}
                      </span>
                    </div>

                    <div className={styles.creasePlayerBox}>
                      <span className={styles.creaseRoleLabel}>NON-STRIKER</span>
                      <span className={styles.creaseName}>
                        {nonStrikerPlayer?.name || nonStrikerStats?.name || 'Waiting Batter'}
                      </span>
                      <span className={`${styles.creaseFigures} tabular-nums`}>
                        {nonStrikerStats
                          ? `${nonStrikerStats.runs} (${nonStrikerStats.balls}) · ${nonStrikerStats.fours}x4 ${nonStrikerStats.sixes}x6`
                          : '0 (0)'}
                      </span>
                    </div>

                    <div className={styles.creasePlayerBox}>
                      <span className={styles.creaseRoleLabel}>BOWLING ({displayInnings.bowlingTeamCode})</span>
                      <span className={styles.creaseName}>
                        {bowlerPlayer?.name || bowlerStats?.name || 'Pick Bowler'}
                      </span>
                      <span className={`${styles.creaseFigures} tabular-nums`}>
                        {bowlerStats
                          ? `${formatOversText(bowlerStats.legalBalls)}-${bowlerStats.maidens}-${bowlerStats.runsConceded}-${bowlerStats.wickets}`
                          : '0.0-0-0-0'}
                      </span>
                    </div>
                  </div>

                  {/* Ball-by-Ball Reveal Strip & Live Commentary */}
                  <div className={styles.overFeedCard}>
                    <div className={styles.overFeedHeader}>
                      <span className={styles.overFeedLabel}>
                        {isRevealingOver
                          ? `LIVE BALL REVEAL (${visibleBalls.length}/${allBalls.length})`
                          : visibleBalls.length > 0
                          ? `OVER ${visibleBalls[0].over} BALLS`
                          : displayInnings.target !== null
                          ? 'CHASE READY'
                          : 'MATCH READY'}
                      </span>
                      {latestOverSummary && !isRevealingOver && (
                        <span className={styles.overSummaryTag}>
                          Ov {latestOverSummary.overNumber}: {latestOverSummary.runsInOver}r / {latestOverSummary.wicketsInOver}w
                        </span>
                      )}
                    </div>

                    {visibleBalls.length > 0 && (
                      <div className={styles.ballChipsRow}>
                        {visibleBalls.map((b, i) => {
                          const chip = formatBallChip(b);
                          return (
                            <span
                              key={`${b.seq}-${i}`}
                              className={`${styles.ballChip} ${
                                chip.tone === 'wicket'
                                  ? styles.ballChipWicket
                                  : chip.tone === 'six'
                                  ? styles.ballChipSix
                                  : chip.tone === 'four'
                                  ? styles.ballChipFour
                                  : chip.tone === 'extra'
                                  ? styles.ballChipExtra
                                  : styles.ballChipNormal
                              } ${isRevealingOver && i === visibleBalls.length - 1 ? styles.ballChipLatest : ''}`}
                            >
                              {chip.label}
                            </span>
                          );
                        })}
                      </div>
                    )}

                    <div className={styles.commentaryBox} aria-live="polite">
                      {latestBall?.commentary ||
                        (latestOverSummary?.summaryLine
                          ? latestOverSummary.summaryLine
                          : displayInnings.target !== null
                          ? `Target ${displayInnings.target} runs in ${displayInnings.maxOvers} overs — captains submit opening over tactics and bowler.`
                          : 'Both XIs locked — captains submit opening over tactics and bowler.')}
                    </div>
                  </div>
                </section>

                {/* Turn Lock Status Strip */}
                {selectedMatch.turnState === 'OVER_LOCK' && activeInnings && (
                  <div className={styles.turnLockStrip}>
                    <div
                      className={`${styles.turnSidePill} ${
                        selectedMatch.battingLocked ? styles.turnSidePillDone : ''
                      }`}
                    >
                      {selectedMatch.battingLocked ? <IconCheck size={14} /> : <IconBat size={14} />}
                      <span>
                        {activeInnings.battingTeamCode} BAT:{' '}
                        {selectedMatch.battingLocked ? 'LOCKED' : 'CHOOSING…'}
                      </span>
                    </div>
                    <div
                      className={`${styles.turnSidePill} ${
                        selectedMatch.bowlingLocked ? styles.turnSidePillDone : ''
                      }`}
                    >
                      {selectedMatch.bowlingLocked ? <IconCheck size={14} /> : <IconTarget size={14} />}
                      <span>
                        {activeInnings.bowlingTeamCode} BOWL:{' '}
                        {selectedMatch.bowlingLocked ? 'LOCKED' : 'CHOOSING…'}
                      </span>
                    </div>
                  </div>
                )}

                {submitFailureNotice && (
                  <div className={styles.statusBannerDanger} role="alert">
                    <IconAlert size={16} />
                    <span>{submitFailureNotice}</span>
                  </div>
                )}

                {/* Decision Area */}
                {isRevealingOver ? (
                  <section className={styles.decisionPanel}>
                    <div className={styles.waitStateRow}>
                      <IconFlame size={18} />
                      <div>
                        <div className={styles.sectionTitle}>REVEALING OVER BALL BY BALL…</div>
                        <p className={styles.sectionHint} style={{ margin: 0 }}>
                          Next tactical decision unlocks in {revealSecondsLeft}s with full 15s/10s clock.
                        </p>
                      </div>
                    </div>
                  </section>
                ) : selectedMatch.turnState === 'BATTER_LOCK' && activeInnings ? (
                  <section className={styles.decisionPanel} aria-label="Next batter selection">
                    {isBattingCaptain ? (
                      <>
                        <div className={styles.panelHeaderRow}>
                          <h3 className={styles.sectionTitle}>
                            <IconBat size={15} /> WICKET! SEND NEXT BATTER ({secondsLeft}s)
                          </h3>
                          <span className={styles.sectionHint}>
                            {activeInnings.unusedBatterIds.length} unused in XI
                          </span>
                        </div>
                        <div className={styles.pickListGrid}>
                          {activeInnings.unusedBatterIds.map((pid) => {
                            const p = resolveMatchPlayer(pid);
                            const active = selectedNextBatterId === pid;
                            return (
                              <button
                                key={pid}
                                type="button"
                                className={`${styles.pickCardBtn} ${active ? styles.pickCardBtnActive : ''}`}
                                disabled={isDecisionSubmitting || roomState.isPaused}
                                onClick={() => {
                                  setSubmitFailureNotice(null);
                                  setSelectedNextBatterId(pid);
                                }}
                              >
                                <span className={styles.pickCardName}>{p?.name || pid}</span>
                                <span className={`${styles.pickCardMeta} tabular-nums`}>
                                  {p ? `${p.subRole || p.role} · BAT ${p.auction.battingRating} · OVR ${p.auction.overallRating}` : 'XI Batter'}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                        <button
                          type="button"
                          className={styles.lockCtaBtn}
                          disabled={
                            isDecisionSubmitting ||
                            Boolean(roomState.isPaused) ||
                            !wsConnected ||
                            !selectedNextBatterId
                          }
                          onClick={handleSubmitNextBatter}
                        >
                          <IconLock size={16} />
                          <span>{isDecisionSubmitting ? 'SENDING BATTER...' : 'SEND NEXT BATTER'}</span>
                        </button>
                      </>
                    ) : (
                      <div className={styles.waitStateRow}>
                        <IconClock size={18} />
                        <div>
                          <div className={styles.sectionTitle}>
                            WAITING FOR {activeInnings.battingTeamCode} NEXT BATTER ({secondsLeft}s)
                          </div>
                          <p className={styles.sectionHint} style={{ margin: 0 }}>
                            A wicket fell! Batting captain is choosing the next batter.
                          </p>
                        </div>
                      </div>
                    )}
                  </section>
                ) : selectedMatch.turnState === 'OVER_LOCK' && activeInnings ? (
                  <section className={styles.decisionPanel} aria-label="Over tactics cockpit">
                    {isBattingCaptain ? (
                      <>
                        {selectedMatch.battingLocked ? (
                          <div className={styles.lockedWaitBox}>
                            <div className={styles.lockedBadge}>
                              <IconCheck size={16} />
                              <span>BATTING TACTIC LOCKED</span>
                            </div>
                            <p className={styles.sectionHint} style={{ margin: 0 }}>
                              {selectedMatch.bowlingLocked
                                ? 'Both locked — resolving over…'
                                : `Waiting for ${activeInnings.bowlingTeamCode} bowling plan (${secondsLeft}s)…`}
                            </p>
                          </div>
                        ) : (
                          <>
                            <div className={styles.panelHeaderRow}>
                              <h3 className={styles.sectionTitle}>
                                <IconBat size={15} /> CHOOSE OVER TACTIC ({activeInnings.battingTeamCode})
                              </h3>
                              <span className={styles.sectionHint}>{secondsLeft}s</span>
                            </div>

                            {needsLastBallBatter && (
                              <div className={styles.subPickBox}>
                                <div className={styles.subPickTitle}>
                                  LAST-BALL WICKET · PICK NEW BATTER ALONGSIDE TACTIC:
                                </div>
                                <div className={styles.pickListGrid}>
                                  {activeInnings.unusedBatterIds.map((pid) => {
                                    const p = resolveMatchPlayer(pid);
                                    const active = selectedNextBatterId === pid;
                                    return (
                                      <button
                                        key={pid}
                                        type="button"
                                        className={`${styles.pickCardBtn} ${
                                          active ? styles.pickCardBtnActive : ''
                                        }`}
                                        disabled={isDecisionSubmitting || roomState.isPaused}
                                        onClick={() => setSelectedNextBatterId(pid)}
                                      >
                                        <span className={styles.pickCardName}>{p?.name || pid}</span>
                                        <span className={`${styles.pickCardMeta} tabular-nums`}>
                                          {p ? `BAT ${p.auction.battingRating}` : 'Batter'}
                                        </span>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            <div className={styles.tacticsGrid}>
                              {BATTING_TACTICS.map((item) => {
                                const active = selectedTactic === item.id;
                                return (
                                  <button
                                    key={item.id}
                                    type="button"
                                    className={`${styles.tacticCardBtn} ${
                                      active ? styles.tacticCardBtnActive : ''
                                    }`}
                                    disabled={isDecisionSubmitting || roomState.isPaused}
                                    onClick={() => {
                                      setSubmitFailureNotice(null);
                                      setSelectedTactic(item.id);
                                    }}
                                  >
                                    <span className={styles.tacticLabel}>{item.label}</span>
                                    <span className={styles.tacticHint}>{item.hint}</span>
                                  </button>
                                );
                              })}
                            </div>

                            <button
                              type="button"
                              className={styles.lockCtaBtn}
                              disabled={
                                isDecisionSubmitting ||
                                Boolean(roomState.isPaused) ||
                                !wsConnected ||
                                (needsLastBallBatter && !selectedNextBatterId)
                              }
                              onClick={() => handleSubmitBatting(needsLastBallBatter)}
                            >
                              <IconLock size={16} />
                              <span>
                                {isDecisionSubmitting
                                  ? 'LOCKING TACTIC...'
                                  : `LOCK ${selectedTactic.toUpperCase()}`}
                              </span>
                            </button>
                          </>
                        )}
                      </>
                    ) : isBowlingCaptain ? (
                      <>
                        {selectedMatch.bowlingLocked ? (
                          <div className={styles.lockedWaitBox}>
                            <div className={styles.lockedBadge}>
                              <IconCheck size={16} />
                              <span>BOWLING PLAN LOCKED</span>
                            </div>
                            <p className={styles.sectionHint} style={{ margin: 0 }}>
                              {selectedMatch.battingLocked
                                ? 'Both locked — resolving over…'
                                : `Waiting for ${activeInnings.battingTeamCode} batting tactic (${secondsLeft}s)…`}
                            </p>
                          </div>
                        ) : (
                          <>
                            <div className={styles.panelHeaderRow}>
                              <h3 className={styles.sectionTitle}>
                                <IconTarget size={15} /> SELECT BOWLER &amp; FIELD ({activeInnings.bowlingTeamCode})
                              </h3>
                              <span className={styles.sectionHint}>{secondsLeft}s</span>
                            </div>

                            <div className={styles.pickListGrid}>
                              {eligibleBowlers.map((b) => {
                                const stats = activeInnings.bowlers?.[b.id];
                                const bowledOv = stats ? formatOversText(stats.legalBalls) : '0.0';
                                const sim = toSimPlayer(b);
                                const active = selectedBowlerId === b.id;
                                return (
                                  <button
                                    key={b.id}
                                    type="button"
                                    className={`${styles.pickCardBtn} ${
                                      active ? styles.pickCardBtnActive : ''
                                    }`}
                                    disabled={isDecisionSubmitting || roomState.isPaused}
                                    onClick={() => {
                                      setSubmitFailureNotice(null);
                                      setSelectedBowlerId(b.id);
                                    }}
                                  >
                                    <span className={styles.pickCardName}>{b.name}</span>
                                    <span className={`${styles.pickCardMeta} tabular-nums`}>
                                      {sim.attrs.bowlingKind} · {bowledOv}/{activeInnings.maxBowlerOvers} ov
                                      {stats ? ` · ${stats.wickets}/${stats.runsConceded}` : ''}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>

                            <div className={styles.plansRow}>
                              {BOWLING_PLANS.map((plan) => {
                                const active = selectedPlacement === plan.id;
                                return (
                                  <button
                                    key={plan.id}
                                    type="button"
                                    className={`${styles.tacticCardBtn} ${
                                      active ? styles.tacticCardBtnActive : ''
                                    }`}
                                    disabled={isDecisionSubmitting || roomState.isPaused}
                                    onClick={() => {
                                      setSubmitFailureNotice(null);
                                      setSelectedPlacement(plan.id);
                                    }}
                                  >
                                    <span className={styles.tacticLabel}>{plan.label}</span>
                                    <span className={styles.tacticHint}>{plan.hint}</span>
                                  </button>
                                );
                              })}
                            </div>

                            <button
                              type="button"
                              className={styles.lockCtaBtn}
                              disabled={
                                isDecisionSubmitting ||
                                Boolean(roomState.isPaused) ||
                                !wsConnected ||
                                !selectedBowlerId
                              }
                              onClick={handleSubmitBowling}
                            >
                              <IconLock size={16} />
                              <span>
                                {isDecisionSubmitting
                                  ? 'LOCKING PLAN...'
                                  : `LOCK BOWLER & ${selectedPlacement.toUpperCase()}`}
                              </span>
                            </button>
                          </>
                        )}
                      </>
                    ) : (
                      /* Spectator view during live match */
                      <div className={styles.waitStateRow}>
                        <IconShield size={18} />
                        <div>
                          <div className={styles.sectionTitle}>SPECTATING LIVE OVER ({secondsLeft}s)</div>
                          <p className={styles.sectionHint} style={{ margin: 0 }}>
                            Captains lock their over tactic &amp; bowler privately on the server before each over reveals.
                          </p>
                        </div>
                      </div>
                    )}
                  </section>
                ) : null}
              </div>
            </div>
          );
        })()
      ))}
    </div>
  );
};
