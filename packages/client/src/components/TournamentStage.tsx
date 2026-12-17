import React, { useEffect, useMemo, useRef, useState } from 'react';
import styles from './tournament/TournamentUI.module.css';
import {
  BattingTactic,
  BowlingPlacement,
  CANONICAL_PLAYER_BY_ID,
  MatchPublicState,
  MatchTossDecision,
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
  IconBolt,
  IconCheck,
  IconChevronDown,
  IconChevronUp,
  IconClock,
  IconClose,
  IconGloves,
  IconHome,
  IconLock,
  IconPause,
  IconPlane,
  IconPlay,
  IconShield,
  IconTrophy,
} from './icons/BidIcons';
import { BroadcastScoreBug } from './tournament/BroadcastScoreBug';
import { ShotJoystickController } from './tournament/ShotJoystickController';
import { BowlingConsole } from './tournament/BowlingConsole';
import {
  InningsBreakBroadcastCard,
  MatchResultBroadcastCard,
  TossBroadcastCard,
} from './tournament/BroadcastGraphics';
import {
  FixturesScrollView,
  ScorecardScrollView,
  StandingsScrollView,
} from './tournament/TournamentScrollViews';
import { TeamCrest } from './tournament/TeamCrest';
import {
  BOWLING_PLANS_META,
  completedMatchFromFixture,
  formatPlayerRoleStyle,
  resolveAuthoritativeInnings,
  resolveRevealTargetInnings,
} from './tournament/tournamentFormatters';

type TournamentTab = 'MATCH' | 'SCORECARD' | 'STANDINGS' | 'FIXTURES';

const REVEAL_MS_PER_BALL = 1100;

interface TournamentStageProps {
  user: AuthenticatedUser | null;
  roomClient: RoomClient | null;
  roomState: RoomState;
  wsConnected: boolean;
  serverError?: { message: string; code?: string; at: number } | null;
  onClearServerError?: () => void;
  onOpenSquadPitch?: () => void;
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
  onOpenSquadPitch,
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
  const [scorecardOrigin, setScorecardOrigin] = useState<'AUTO_MATCH_END' | 'FIXTURES' | 'HEADER'>(
    'HEADER'
  );
  const [xiMobileView, setXiMobileView] = useState<'XI' | 'BENCH'>('XI');
  const [dismissedBreakIds, setDismissedBreakIds] = useState<Record<string, boolean>>({});
  const [autoPlayDeclineNotice, setAutoPlayDeclineNotice] = useState<string | null>(null);
  const prevAutoPlayTrackRef = useRef<{ matchId: string; hadMyVote: boolean } | null>(null);
  const selfCancelledAutoPlayMatchRef = useRef<string | null>(null);
  const prevActiveIdsRef = useRef<Set<string>>(new Set(Object.keys(roomState.activeMatches || {})));
  const lastViewedMatchIdRef = useRef<string | null>(null);

  const completedMatchesById = useMemo(() => {
    const map = new Map<string, MatchPublicState>();
    for (const fx of roomState.tournament?.fixtures || []) {
      const converted = completedMatchFromFixture(fx);
      if (converted) map.set(fx.matchId, converted);
    }
    return map;
  }, [roomState.tournament?.fixtures]);

  const myOwnLiveMatch = useMemo(() => {
    if (!myTeamCode) return null;
    return (
      activeMatchesList.find(
        (m) => m.teamACode === myTeamCode || m.teamBCode === myTeamCode
      ) ?? null
    );
  }, [activeMatchesList, myTeamCode]);

  const selectedMatch: MatchPublicState | null = useMemo(() => {
    if (selectedMatchId) {
      if (roomState.activeMatches?.[selectedMatchId]) {
        return roomState.activeMatches[selectedMatchId];
      }
      const completed = completedMatchesById.get(selectedMatchId);
      if (completed) return completed;
    }
    if (myOwnLiveMatch) return myOwnLiveMatch;
    if (activeMatchesList[0]) return activeMatchesList[0];

    const completedList = Array.from(completedMatchesById.values());
    if (completedList.length > 0) {
      if (myTeamCode) {
        const myDone = [...completedList]
          .reverse()
          .find((m) => m.teamACode === myTeamCode || m.teamBCode === myTeamCode);
        if (myDone) return myDone;
      }
      return completedList[completedList.length - 1];
    }
    return null;
  }, [selectedMatchId, roomState.activeMatches, completedMatchesById, myOwnLiveMatch, activeMatchesList, myTeamCode]);

  useEffect(() => {
    const currentActiveIds = new Set(Object.keys(roomState.activeMatches || {}));
    const prevViewedId = lastViewedMatchIdRef.current;

    if (
      prevViewedId &&
      prevActiveIdsRef.current.has(prevViewedId) &&
      !currentActiveIds.has(prevViewedId) &&
      completedMatchesById.has(prevViewedId)
    ) {
      setSelectedMatchId(prevViewedId);
      setScorecardOrigin('AUTO_MATCH_END');
      setActiveTab('SCORECARD');
    }
    prevActiveIdsRef.current = currentActiveIds;
  }, [roomState.activeMatches, completedMatchesById]);

  useEffect(() => {
    if (selectedMatch?.matchId) {
      lastViewedMatchIdRef.current = selectedMatch.matchId;
    }
  }, [selectedMatch?.matchId]);

  const lastAutoFocusedTossKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!myOwnLiveMatch || myOwnLiveMatch.turnState !== 'TOSS') return;
    const tossKey = `${myOwnLiveMatch.matchId}:${myOwnLiveMatch.turnId}`;
    if (lastAutoFocusedTossKeyRef.current !== tossKey) {
      lastAutoFocusedTossKeyRef.current = tossKey;
      setSelectedMatchId(myOwnLiveMatch.matchId);
      setActiveTab('MATCH');
    }
  }, [myOwnLiveMatch]);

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
      if (selfCancelledAutoPlayMatchRef.current === selectedMatch.matchId) {
        selfCancelledAutoPlayMatchRef.current = null;
      } else {
        setAutoPlayDeclineNotice(
          `${opponentTeamCode || 'Opponent'} declined Auto Match — continuing live.`
        );
      }
    } else if (iVoted) {
      selfCancelledAutoPlayMatchRef.current = null;
      setAutoPlayDeclineNotice(null);
    }
    prevAutoPlayTrackRef.current = { matchId: selectedMatch.matchId, hadMyVote: iVoted };
  }, [selectedMatch, myTeamCode, isCaptainInSelectedMatch, opponentTeamCode]);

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
  const [selectedTossDecision, setSelectedTossDecision] = useState<MatchTossDecision>('BAT');
  const [selectedTactic, setSelectedTactic] = useState<BattingTactic>('Loft');
  const [selectedPlacement, setSelectedPlacement] = useState<BowlingPlacement>('Balanced');
  const [selectedBowlerId, setSelectedBowlerId] = useState<string>('');
  const [selectedNextBatterId, setSelectedNextBatterId] = useState<string>('');
  const [submittingTurnKey, setSubmittingTurnKey] = useState<string | null>(null);
  const [submitFailureNotice, setSubmitFailureNotice] = useState<string | null>(null);
  const lastLoadedDraftKeyRef = useRef<string | null>(null);
  const lastSeenTurnKeyRef = useRef<string | null>(null);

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

  useEffect(() => {
    if (!draftKey || isMyXiServerLocked) return;
    saveXiDraft(draftKey, selectedIds);
  }, [draftKey, isMyXiServerLocked, selectedIds]);

  useEffect(() => {
    if (!wsConnected && submittingTurnKey) {
      setSubmittingTurnKey(null);
      setSubmitFailureNotice(
        'Connection lost before confirmation. Your selection stays preserved.'
      );
    }
  }, [wsConnected, submittingTurnKey]);

  useEffect(() => {
    if (!serverError) return;
    if (
      submittingTurnKey ||
      serverError.code === 'INVALID_MATCH_XI' ||
      serverError.code === 'NOT_MATCH_CAPTAIN' ||
      serverError.code === 'NOT_TOSS_WINNER' ||
      serverError.code === 'INVALID_TOSS_DECISION' ||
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

  const bowlingXIPlayers = useMemo(() => {
    if (!selectedMatch || !activeInnings || selectedMatch.phase === 'XI_PREP') return [];
    const xiIds = selectedMatch.submittedXIs?.[activeInnings.bowlingTeamCode] || [];
    return xiIds
      .map((id) => resolveMatchPlayer(id))
      .filter((p): p is Player => Boolean(p));
  }, [selectedMatch, activeInnings, allRosterPlayerById]);

  const eligibleBowlers = useMemo(() => {
    if (!activeInnings || bowlingXIPlayers.length === 0) return [];
    const byId = new Map(bowlingXIPlayers.map((p) => [p.id, p]));
    const simPlayers = bowlingXIPlayers.map((p) => toSimPlayer(p));
    return getEligibleBowlersForInnings(simPlayers, activeInnings)
      .map((sp) => byId.get(sp.id))
      .filter((p): p is Player => Boolean(p));
  }, [bowlingXIPlayers, activeInnings]);

  const currentTurnKey = selectedMatch ? `${selectedMatch.matchId}:${selectedMatch.turnId}` : null;

  useEffect(() => {
    if (!selectedMatch || !currentTurnKey) return;
    if (lastSeenTurnKeyRef.current !== currentTurnKey) {
      lastSeenTurnKeyRef.current = currentTurnKey;
      setSubmittingTurnKey(null);
      setSubmitFailureNotice(null);
      setSelectedTossDecision('BAT');
      if (activeInnings) {
        const preferredBowler =
          eligibleBowlers.find((b) => b.id !== activeInnings.lastOverBowlerId) ??
          eligibleBowlers[0];
        setSelectedBowlerId(preferredBowler?.id ?? '');
        setSelectedNextBatterId(activeInnings.unusedBatterIds?.[0] ?? '');
      }
    }
  }, [selectedMatch, currentTurnKey, activeInnings, eligibleBowlers]);

  useEffect(() => {
    if (!selectedMatch || !submittingTurnKey || !activeInnings) return;
    const isBatCap = Boolean(myTeamCode && myTeamCode === activeInnings.battingTeamCode);
    const isBowlCap = Boolean(myTeamCode && myTeamCode === activeInnings.bowlingTeamCode);
    if ((isBatCap && selectedMatch.battingLocked) || (isBowlCap && selectedMatch.bowlingLocked)) {
      setSubmittingTurnKey(null);
    }
  }, [selectedMatch, submittingTurnKey, activeInnings, myTeamCode]);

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
      setSubmitFailureNotice('Select a bowler before locking your field plan.');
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

  const handleSubmitTossDecision = () => {
    if (!selectedMatch || !roomClient || !currentTurnKey) return;
    if (selectedMatch.turnState !== 'TOSS' || roomState.isPaused) return;
    if (!wsConnected || !roomClient.isConnected()) {
      setSubmitFailureNotice('Offline — wait for reconnect before locking toss decision.');
      return;
    }
    setSubmitFailureNotice(null);
    onClearServerError?.();
    setSubmittingTurnKey(currentTurnKey);
    roomClient.submitTossDecision(selectedMatch.matchId, selectedMatch.turnId, selectedTossDecision);
  };

  if (!selectedMatch) {
    if (roomState.phase === 'COMPLETED' && roomState.tournament) {
      const trn = roomState.tournament;
      return (
        <div className={styles.stageShell}>
          <header className={styles.compactHeader}>
            <div className={styles.hdrLeft}>
              <button type="button" className={styles.hdrBrandBtn} onClick={onReturnHome}>
                <span className={styles.brandMark}>
                  BID<span className={styles.brandXi}>XI</span>
                </span>
              </button>
              <span className={styles.hdrMatchPill}>CHAMPION: {trn.championTeamCode || 'TBD'}</span>
            </div>
            <nav className={styles.hdrTabs} role="tablist" aria-label="Tournament results">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'STANDINGS'}
                className={`${styles.hdrTab} ${activeTab === 'STANDINGS' ? styles.hdrTabActive : ''}`}
                onClick={() => setActiveTab('STANDINGS')}
              >
                TABLE
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'FIXTURES'}
                className={`${styles.hdrTab} ${activeTab === 'FIXTURES' ? styles.hdrTabActive : ''}`}
                onClick={() => setActiveTab('FIXTURES')}
              >
                FIX
              </button>
            </nav>
            <div className={styles.hdrRight}>
              <button type="button" className={styles.hdrIconBtn} onClick={onReturnHome}>
                <IconHome size={14} />
                <span className={styles.hdrLabelDesktop}>HOME</span>
              </button>
            </div>
          </header>
          {activeTab === 'STANDINGS' ? (
            <StandingsScrollView roomState={roomState} myTeamCode={myTeamCode} />
          ) : (
            <FixturesScrollView
              roomState={roomState}
              myTeamCode={myTeamCode}
              onOpenMatch={(mid, preferredTab) => {
                setSelectedMatchId(mid);
                setScorecardOrigin(preferredTab === 'SCORECARD' ? 'FIXTURES' : 'HEADER');
                setActiveTab(preferredTab ?? 'MATCH');
              }}
            />
          )}
        </div>
      );
    }

    return (
      <div className={styles.stageShell}>
        <header className={styles.compactHeader}>
          <button type="button" className={styles.hdrBrandBtn} onClick={onReturnHome}>
            <span className={styles.brandMark}>
              BID<span className={styles.brandXi}>XI</span>
            </span>
          </button>
          <span className={`${styles.timerPill} tabular-nums`}>SYNC</span>
        </header>
        <div className={styles.stageOneView}>
          <div className={styles.bcastHeroCard}>
            <h2 style={{ margin: 0, fontFamily: 'var(--font-display)' }}>LOADING TOURNAMENT…</h2>
            <p className={styles.mutedText}>Syncing active fixtures from the server.</p>
          </div>
        </div>
      </div>
    );
  }

  const isUrgent = !roomState.isPaused && secondsLeft <= 10;
  const isSpectating = !isCaptainInSelectedMatch;
  const iVotedAutoPlay = Boolean(myTeamCode && selectedMatch.autoPlayVotes.includes(myTeamCode));
  const oppVotedAutoPlay = Boolean(
    opponentTeamCode && selectedMatch.autoPlayVotes.includes(opponentTeamCode)
  );
  const ownerA = roomState.teamAssignments[selectedMatch.teamACode];
  const ownerB = roomState.teamAssignments[selectedMatch.teamBCode];
  const anyCaptainOffline =
    !Boolean(ownerA && roomState.participants[ownerA]?.connected) ||
    !Boolean(ownerB && roomState.participants[ownerB]?.connected);

  const timerClass = roomState.isPaused
    ? styles.timerPaused
    : isRevealingOver
    ? styles.timerReveal
    : isUrgent
    ? styles.timerUrgent
    : '';

  const timerText =
    selectedMatch.turnState === 'COMPLETED'
      ? 'FINAL'
      : roomState.isPaused
      ? `PAUSE ${String(secondsLeft).padStart(2, '0')}s`
      : isRevealingOver
      ? `BALL ${String(secondsLeft).padStart(2, '0')}s`
      : `${String(secondsLeft).padStart(2, '0')}s`;

  const otherLiveMatch =
    activeMatchesList.find((m) => m.matchId !== selectedMatch.matchId) ?? null;
  const nextOwnMatch =
    myOwnLiveMatch && myOwnLiveMatch.matchId !== selectedMatch.matchId ? myOwnLiveMatch : null;

  const getScorecardCloseAction = (): { label: string; handler: () => void } => {
    if (scorecardOrigin === 'FIXTURES') {
      return {
        label: 'Fixtures',
        handler: () => {
          setScorecardOrigin('HEADER');
          setActiveTab('FIXTURES');
        },
      };
    }
    if (selectedMatch.turnState !== 'COMPLETED') {
      return {
        label: 'Back to Match',
        handler: () => {
          setScorecardOrigin('HEADER');
          setActiveTab('MATCH');
        },
      };
    }
    if (nextOwnMatch) {
      return {
        label: `Play R${nextOwnMatch.roundNumber} (${nextOwnMatch.teamACode} v ${nextOwnMatch.teamBCode})`,
        handler: () => {
          setSelectedMatchId(nextOwnMatch.matchId);
          setScorecardOrigin('HEADER');
          setActiveTab('MATCH');
        },
      };
    }
    if (otherLiveMatch) {
      return {
        label: `Spectate ${otherLiveMatch.teamACode} v ${otherLiveMatch.teamBCode}`,
        handler: () => {
          setSelectedMatchId(otherLiveMatch.matchId);
          setScorecardOrigin('HEADER');
          setActiveTab('MATCH');
        },
      };
    }
    if (roomState.phase === 'COMPLETED') {
      return {
        label: 'Points Table',
        handler: () => {
          setScorecardOrigin('HEADER');
          setActiveTab('STANDINGS');
        },
      };
    }
    return {
      label: 'Fixtures',
      handler: () => {
        setScorecardOrigin('HEADER');
        setActiveTab('FIXTURES');
      },
    };
  };

  const renderMainBody = () => {
    if (activeTab === 'STANDINGS') {
      return <StandingsScrollView roomState={roomState} myTeamCode={myTeamCode} />;
    }
    if (activeTab === 'FIXTURES') {
      return (
        <FixturesScrollView
          roomState={roomState}
          myTeamCode={myTeamCode}
          onOpenMatch={(mid, preferredTab) => {
            setSelectedMatchId(mid);
            setScorecardOrigin(preferredTab === 'SCORECARD' ? 'FIXTURES' : 'HEADER');
            setActiveTab(preferredTab ?? 'MATCH');
          }}
        />
      );
    }
    if (activeTab === 'SCORECARD') {
      const closeAction = getScorecardCloseAction();
      return (
        <ScorecardScrollView
          match={selectedMatch}
          closeLabel={closeAction.label}
          onClose={closeAction.handler}
        />
      );
    }

    if (selectedMatch.turnState === 'COMPLETED' && selectedMatch.result) {
      const otherActionLabel = nextOwnMatch
        ? `PLAY NEXT MATCH (R${nextOwnMatch.roundNumber} · ${nextOwnMatch.teamACode} v ${nextOwnMatch.teamBCode})`
        : otherLiveMatch
        ? `WATCH LIVE (${otherLiveMatch.teamACode} v ${otherLiveMatch.teamBCode})`
        : null;
      const targetNextMatch = nextOwnMatch ?? otherLiveMatch;

      return (
        <MatchResultBroadcastCard
          matchLabel={selectedMatch.label}
          teamACode={selectedMatch.teamACode}
          teamBCode={selectedMatch.teamBCode}
          result={selectedMatch.result}
          innings1={selectedMatch.innings1}
          innings2={selectedMatch.innings2}
          onOpenScorecard={() => setActiveTab('SCORECARD')}
          onOpenFixtures={() => setActiveTab('FIXTURES')}
          otherActionLabel={otherActionLabel}
          onOtherAction={
            targetNextMatch
              ? () => {
                  setSelectedMatchId(targetNextMatch.matchId);
                  setActiveTab('MATCH');
                }
              : null
          }
        />
      );
    }

    if (selectedMatch.turnState === 'TOSS') {
      const isTossWinner = Boolean(myTeamCode && selectedMatch.tossWinnerCode === myTeamCode);
      const isTossSubmitting = Boolean(currentTurnKey && submittingTurnKey === currentTurnKey);
      const tossDisabledReason = !wsConnected
        ? 'Reconnecting to server — unsubmitted toss choice preserved.'
        : roomState.isPaused
        ? 'Match paused by host.'
        : submitFailureNotice;

      return (
        <TossBroadcastCard
          match={selectedMatch}
          resolvePlayer={resolveMatchPlayer}
          isTossWinnerCaptain={isTossWinner}
          selectedDecision={selectedTossDecision}
          onSelectDecision={(d) => {
            setSubmitFailureNotice(null);
            setSelectedTossDecision(d);
          }}
          onLockDecision={handleSubmitTossDecision}
          isSubmitting={isTossSubmitting}
          disabled={!wsConnected || Boolean(roomState.isPaused) || isTossSubmitting}
          disabledReason={tossDisabledReason}
        />
      );
    }

    if (selectedMatch.turnState === 'XI_PREP') {
      if (!isCaptainInSelectedMatch) {
        return (
          <div className={styles.stageOneView}>
            <div className={styles.bcastHeroCard}>
              <span className={styles.bcastPill}>PLAYING XI PREPARATION</span>
              <h2 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: '22px' }}>
                {selectedMatch.teamACode} VS {selectedMatch.teamBCode}
              </h2>
              <p className={styles.mutedText}>
                Captains are locking their 11-player lineups ({secondsLeft}s remaining).
              </p>
              <div className={styles.specBoxGrid}>
                <div
                  className={`${styles.specBox} ${
                    selectedMatch.xiSubmitted.teamA ? styles.specBoxDone : ''
                  }`}
                >
                  <span className={styles.specBoxLbl}>{selectedMatch.teamACode}</span>
                  <strong>{selectedMatch.xiSubmitted.teamA ? 'XI LOCKED' : 'SELECTING…'}</strong>
                </div>
                <div
                  className={`${styles.specBox} ${
                    selectedMatch.xiSubmitted.teamB ? styles.specBoxDone : ''
                  }`}
                >
                  <span className={styles.specBoxLbl}>{selectedMatch.teamBCode}</span>
                  <strong>{selectedMatch.xiSubmitted.teamB ? 'XI LOCKED' : 'SELECTING…'}</strong>
                </div>
              </div>
            </div>
          </div>
        );
      }

      const maxOsBlocked = xiValidation.overseasCount >= TOURNAMENT_MAX_OVERSEAS_XI;
      const xiFull = selectedIds.length >= TOURNAMENT_XI_SIZE;

      return (
        <>
          <div className={styles.xiToolbar}>
            <div className={styles.xiRules}>
              <span
                className={`${
                  selectedIds.length === TOURNAMENT_XI_SIZE ? styles.ruleOk : styles.ruleNeed
                } tabular-nums`}
              >
                XI {selectedIds.length}/{TOURNAMENT_XI_SIZE}
              </span>
              <span
                className={`${
                  xiValidation.wkCount >= TOURNAMENT_MIN_WK_XI ? styles.ruleOk : styles.ruleNeed
                } tabular-nums`}
              >
                <IconGloves size={12} /> WK {xiValidation.wkCount}/{TOURNAMENT_MIN_WK_XI}+
              </span>
              <span
                className={`${
                  xiValidation.overseasCount <= TOURNAMENT_MAX_OVERSEAS_XI
                    ? styles.ruleOk
                    : styles.ruleNeed
                } tabular-nums`}
              >
                <IconPlane size={12} /> OS {xiValidation.overseasCount}/{TOURNAMENT_MAX_OVERSEAS_XI}
              </span>
            </div>

            <button
              type="button"
              className={styles.autofillBtn}
              disabled={
                isMyXiServerLocked ||
                isSubmittingCurrentTurn ||
                mySquadPlayers.length < TOURNAMENT_XI_SIZE
              }
              onClick={handleAutoFill}
            >
              <IconBolt size={14} />
              <span>AUTO-FILL</span>
            </button>
          </div>

          {!isMyXiServerLocked && (
            <div className={styles.xiMobileSeg} role="tablist" aria-label="XI Builder tabs">
              <button
                type="button"
                role="tab"
                aria-selected={xiMobileView === 'XI'}
                className={`${styles.segBtn} ${xiMobileView === 'XI' ? styles.segBtnActive : ''}`}
                onClick={() => setXiMobileView('XI')}
              >
                PLAYING XI ({selectedIds.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={xiMobileView === 'BENCH'}
                className={`${styles.segBtn} ${xiMobileView === 'BENCH' ? styles.segBtnActive : ''}`}
                onClick={() => setXiMobileView('BENCH')}
              >
                BENCH ({benchPlayers.length})
              </button>
            </div>
          )}

          <div className={styles.xiPanelsWrap}>
            <section
              className={`${styles.panelScrollCol} ${
                !isMyXiServerLocked && xiMobileView !== 'XI' ? styles.panelColHiddenMobile : ''
              }`}
              aria-label="Playing XI batting order"
            >
              <div className={styles.panelColHdr}>
                <span>BATTING ORDER (1–11)</span>
                <span>{isMyXiServerLocked ? 'Confirmed by server' : 'Tap ▲ ▼ to reorder'}</span>
              </div>
              <div className={styles.panelScrollList}>
                {selectedIds.length === 0 ? (
                  <div className={styles.dolEmpty}>
                    Pick 11 players from Bench (min 1 WK, max 4 OS) or tap AUTO-FILL.
                  </div>
                ) : (
                  selectedIds.map((pid, idx) => {
                    const player = playerById.get(pid);
                    if (!player) return null;
                    const isWk = isPlayerWicketKeeper(player);
                    return (
                      <div key={pid} className={styles.playerCard}>
                        <div className={styles.pcTop}>
                          <div className={styles.pcIdentity}>
                            <span className={styles.pcName}>
                              <span className={`${styles.xiSlotNum} tabular-nums`}>#{idx + 1}</span>
                              {player.name}
                            </span>
                            <div className={styles.pcSubRow}>
                              <span className={styles.pcRoleTag}>{formatPlayerRoleStyle(player)}</span>
                              {isWk && <span className={styles.badgeWk}>WK</span>}
                              {player.isOverseas && <span className={styles.badgeOs}>OS</span>}
                            </div>
                          </div>

                          {!isMyXiServerLocked && (
                            <div className={styles.xiRowBtns}>
                              <button
                                type="button"
                                className={styles.xiMiniBtn}
                                disabled={isSubmittingCurrentTurn || idx === 0}
                                onClick={() => handleMoveOrder(idx, -1)}
                                aria-label={`Move ${player.name} up`}
                              >
                                <IconChevronUp size={16} />
                              </button>
                              <button
                                type="button"
                                className={styles.xiMiniBtn}
                                disabled={isSubmittingCurrentTurn || idx === selectedIds.length - 1}
                                onClick={() => handleMoveOrder(idx, 1)}
                                aria-label={`Move ${player.name} down`}
                              >
                                <IconChevronDown size={16} />
                              </button>
                              <button
                                type="button"
                                className={`${styles.xiMiniBtn} ${styles.xiMiniRem}`}
                                disabled={isSubmittingCurrentTurn}
                                onClick={() => handleRemovePlayer(pid)}
                                aria-label={`Remove ${player.name}`}
                              >
                                <IconClose size={15} />
                              </button>
                            </div>
                          )}
                        </div>
                        <div className={`${styles.pcRatingsRow} tabular-nums`}>
                          <span>
                            OVR <strong>{player.auction.overallRating}</strong>
                          </span>
                          <span>
                            BAT <strong>{player.auction.battingRating}</strong>
                          </span>
                          <span>
                            BOWL <strong>{player.auction.bowlingRating}</strong>
                          </span>
                          <span>
                            FLD <strong>{player.auction.fieldingRating}</strong>
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>

            {!isMyXiServerLocked && (
              <section
                className={`${styles.panelScrollCol} ${
                  xiMobileView !== 'BENCH' ? styles.panelColHiddenMobile : ''
                }`}
                aria-label="Bench players"
              >
                <div className={styles.panelColHdr}>
                  <span>BENCH SQUAD ({benchPlayers.length})</span>
                  <span>Why disabled shown</span>
                </div>
                <div className={styles.panelScrollList}>
                  {benchPlayers.length === 0 ? (
                    <div className={styles.dolEmpty}>All squad players are in your XI.</div>
                  ) : (
                    benchPlayers.map((player) => {
                      const isWk = isPlayerWicketKeeper(player);
                      const disabledReason =
                        player.isOverseas && maxOsBlocked
                          ? `Disabled: Max ${TOURNAMENT_MAX_OVERSEAS_XI} overseas players already in XI`
                          : xiFull
                          ? `Disabled: Playing XI is full (${TOURNAMENT_XI_SIZE}/${TOURNAMENT_XI_SIZE})`
                          : null;
                      const isDisabled = Boolean(disabledReason) || isSubmittingCurrentTurn;

                      return (
                        <div
                          key={player.id}
                          className={`${styles.playerCard} ${
                            disabledReason ? styles.playerCardDisabled : ''
                          }`}
                        >
                          <div className={styles.pcTop}>
                            <div className={styles.pcIdentity}>
                              <span className={styles.pcName}>{player.name}</span>
                              <div className={styles.pcSubRow}>
                                <span className={styles.pcRoleTag}>
                                  {formatPlayerRoleStyle(player)}
                                </span>
                                {isWk && <span className={styles.badgeWk}>WK</span>}
                                {player.isOverseas && <span className={styles.badgeOs}>OS</span>}
                              </div>
                            </div>
                            <button
                              type="button"
                              className={styles.addXiBtn}
                              disabled={isDisabled}
                              onClick={() => handleAddPlayer(player.id)}
                            >
                              + ADD
                            </button>
                          </div>
                          <div className={`${styles.pcRatingsRow} tabular-nums`}>
                            <span>
                              OVR <strong>{player.auction.overallRating}</strong>
                            </span>
                            <span>
                              BAT <strong>{player.auction.battingRating}</strong>
                            </span>
                            <span>
                              BOWL <strong>{player.auction.bowlingRating}</strong>
                            </span>
                            <span>
                              FLD <strong>{player.auction.fieldingRating}</strong>
                            </span>
                          </div>
                          {disabledReason && (
                            <div className={styles.pcDisabledReason}>{disabledReason}</div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </section>
            )}
          </div>

          <footer className={styles.pinnedFooter}>
            {submitFailureNotice && (
              <div className={styles.disabledInlineBanner} role="alert">
                {submitFailureNotice}
              </div>
            )}
            <div className={styles.pinnedFooterRow}>
              {isMyXiServerLocked ? (
                <div className={styles.lockedBadge} role="status">
                  <IconCheck size={16} />
                  <span>
                    {isOpponentXiServerLocked
                      ? 'BOTH XIs LOCKED — STARTING…'
                      : `XI LOCKED · WAITING FOR ${opponentTeamCode || 'OPPONENT'}`}
                  </span>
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
                      ? 'CONFIRMING WITH SERVER…'
                      : !xiValidation.valid
                      ? xiValidation.reasons[0]
                      : `LOCK PLAYING XI (${myTeamCode})`}
                  </span>
                </button>
              )}
            </div>
          </footer>
        </>
      );
    }

    const allBalls = selectedMatch.recentBalls || [];
    const displayInnings = isRevealingOver
      ? resolveRevealTargetInnings(selectedMatch, allBalls) ?? activeInnings
      : activeInnings;

    if (!displayInnings) {
      return (
        <div className={styles.stageOneView}>
          <div className={styles.bcastHeroCard}>
            <h3 style={{ margin: 0, fontFamily: 'var(--font-display)' }}>SYNCING LIVE INNINGS…</h3>
          </div>
        </div>
      );
    }

    const liveInnings = activeInnings ?? displayInnings;

    const isFreshInningsBreak =
      !isRevealingOver &&
      Boolean(selectedMatch.innings1?.completed) &&
      Boolean(selectedMatch.innings2) &&
      selectedMatch.innings2!.legalBalls === 0 &&
      !selectedMatch.battingLocked &&
      !selectedMatch.bowlingLocked &&
      !dismissedBreakIds[selectedMatch.matchId];

    if (isFreshInningsBreak && selectedMatch.innings1 && selectedMatch.innings2) {
      return (
        <InningsBreakBroadcastCard
          match={selectedMatch}
          innings1={selectedMatch.innings1}
          innings2={selectedMatch.innings2}
          onContinue={() =>
            setDismissedBreakIds((prev) => ({ ...prev, [selectedMatch.matchId]: true }))
          }
        />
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
    const dispLegalBalls =
      isRevealingOver && latestBall ? latestBall.legalBallsAfter : displayInnings.legalBalls;

    const strikerId = isRevealingOver && latestBall ? latestBall.strikerId : displayInnings.strikerId;
    const nonStrikerId =
      isRevealingOver && latestBall ? latestBall.nonStrikerId : displayInnings.nonStrikerId;
    const isLastOverBowler = Boolean(
      !isRevealingOver && !displayInnings.activeBowlerId && displayInnings.lastOverBowlerId
    );
    const bowlerId =
      isRevealingOver && latestBall
        ? latestBall.bowlerId
        : displayInnings.activeBowlerId ?? displayInnings.lastOverBowlerId;

    const strikerStats = strikerId ? displayInnings.batters?.[strikerId] : undefined;
    const nonStrikerStats = nonStrikerId ? displayInnings.batters?.[nonStrikerId] : undefined;
    const bowlerStats = bowlerId ? displayInnings.bowlers?.[bowlerId] : undefined;

    const strikerPlayer = resolveMatchPlayer(strikerId);
    const nonStrikerPlayer = resolveMatchPlayer(nonStrikerId);
    const bowlerPlayer = resolveMatchPlayer(bowlerId);

    const isBattingCaptain = Boolean(myTeamCode && myTeamCode === liveInnings.battingTeamCode);
    const isBowlingCaptain = Boolean(myTeamCode && myTeamCode === liveInnings.bowlingTeamCode);
    const needsLastBallBatter = Boolean(
      selectedMatch.turnState === 'OVER_LOCK' &&
        (liveInnings.strikerId === null || liveInnings.nonStrikerId === null) &&
        liveInnings.unusedBatterIds.length > 0
    );
    const isDecisionSubmitting = Boolean(currentTurnKey && submittingTurnKey === currentTurnKey);

    const controlsDisabledReason = !wsConnected
      ? 'Disabled: Reconnecting to server…'
      : roomState.isPaused
      ? 'Disabled: Match paused by host'
      : isRevealingOver
      ? `Disabled: Revealing balls (${revealSecondsLeft}s)`
      : null;

    const chosenBowlerPlayer = resolveMatchPlayer(selectedBowlerId);
    const chosenPlanLabel =
      BOWLING_PLANS_META.find((p) => p.id === selectedPlacement)?.label ?? 'BALANCED';

    const renderFooter = () => {
      if (isRevealingOver) {
        return (
          <footer className={styles.pinnedFooter}>
            <div className={styles.pinnedFooterRow}>
              <button type="button" className={styles.lockCtaBtn} disabled>
                REVEALING OVER ({revealSecondsLeft}s)…
              </button>
            </div>
          </footer>
        );
      }

      if (selectedMatch.turnState === 'BATTER_LOCK') {
        const chosenBatter = resolveMatchPlayer(selectedNextBatterId);
        return (
          <footer className={styles.pinnedFooter}>
            {submitFailureNotice && (
              <div className={styles.disabledInlineBanner} role="alert">
                {submitFailureNotice}
              </div>
            )}
            <div className={styles.pinnedFooterRow}>
              {isBattingCaptain ? (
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
                  <span>
                    {isDecisionSubmitting
                      ? 'SENDING BATTER…'
                      : `SEND ${(chosenBatter?.name || 'NEXT BATTER').toUpperCase()}`}
                  </span>
                </button>
              ) : (
                <div className={styles.lockedBadge} role="status">
                  <IconClock size={15} />
                  <span>
                    WAITING FOR {liveInnings.battingTeamCode} NEXT BATTER ({secondsLeft}s)
                  </span>
                </div>
              )}
            </div>
          </footer>
        );
      }

      if (isBattingCaptain) {
        return (
          <footer className={styles.pinnedFooter}>
            {submitFailureNotice && (
              <div className={styles.disabledInlineBanner} role="alert">
                {submitFailureNotice}
              </div>
            )}
            <div className={styles.pinnedFooterRow}>
              {selectedMatch.battingLocked ? (
                <div className={styles.lockedBadge} role="status">
                  <IconCheck size={16} />
                  <span>
                    {selectedMatch.bowlingLocked
                      ? 'BOTH LOCKED — RESOLVING OVER…'
                      : `TACTIC LOCKED · WAITING FOR ${liveInnings.bowlingTeamCode} (${secondsLeft}s)`}
                  </span>
                </div>
              ) : (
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
                      ? 'LOCKING TACTIC…'
                      : `LOCK ${selectedTactic.toUpperCase()} FOR OVER ${
                          Math.floor(liveInnings.legalBalls / 6) + 1
                        }`}
                  </span>
                </button>
              )}
            </div>
          </footer>
        );
      }

      if (isBowlingCaptain) {
        return (
          <footer className={styles.pinnedFooter}>
            {submitFailureNotice && (
              <div className={styles.disabledInlineBanner} role="alert">
                {submitFailureNotice}
              </div>
            )}
            <div className={styles.pinnedFooterRow}>
              {selectedMatch.bowlingLocked ? (
                <div className={styles.lockedBadge} role="status">
                  <IconCheck size={16} />
                  <span>
                    {selectedMatch.battingLocked
                      ? 'BOTH LOCKED — RESOLVING OVER…'
                      : `PLAN LOCKED · WAITING FOR ${liveInnings.battingTeamCode} (${secondsLeft}s)`}
                  </span>
                </div>
              ) : (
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
                      ? 'LOCKING PLAN…'
                      : `LOCK ${(
                          chosenBowlerPlayer
                            ? toSimPlayer(chosenBowlerPlayer).shortName
                            : 'BOWLER'
                        ).toUpperCase()} & ${chosenPlanLabel}`}
                  </span>
                </button>
              )}
            </div>
          </footer>
        );
      }

      return (
        <footer className={styles.pinnedFooter}>
          <div className={styles.pinnedFooterRow}>
            <button
              type="button"
              className={styles.secCtaBtn}
              onClick={() => setActiveTab('SCORECARD')}
            >
              FULL SCORECARD
            </button>
            {myOwnLiveMatch && (
              <button
                type="button"
                className={styles.lockCtaBtn}
                onClick={() => setSelectedMatchId(myOwnLiveMatch.matchId)}
              >
                BACK TO MY MATCH
              </button>
            )}
          </div>
        </footer>
      );
    };

    const renderRightConsole = () => {
      if (selectedMatch.turnState === 'BATTER_LOCK') {
        if (!isBattingCaptain) {
          return (
            <section className={styles.compactControlBox}>
              <div className={styles.ctrlTopBar}>
                <span className={styles.ctrlTitle}>WICKET FALLEN</span>
                <span className={styles.ctrlKeysHint}>{secondsLeft}s</span>
              </div>
              <p className={styles.mutedText}>
                {liveInnings.battingTeamCode} captain is selecting the replacement batter.
              </p>
            </section>
          );
        }

        const xiIds = selectedMatch.submittedXIs?.[liveInnings.battingTeamCode] || [];
        const unusedSet = new Set(liveInnings.unusedBatterIds);
        const orderedBatters = xiIds
          .map((id) => resolveMatchPlayer(id))
          .filter((p): p is Player => Boolean(p))
          .sort((a, b) => {
            const ua = unusedSet.has(a.id) ? 0 : 1;
            const ub = unusedSet.has(b.id) ? 0 : 1;
            if (ua !== ub) return ua - ub;
            return (
              (liveInnings.batters?.[a.id]?.battingOrder ?? 99) -
              (liveInnings.batters?.[b.id]?.battingOrder ?? 99)
            );
          });

        return (
          <section
            className={`${styles.compactControlBox} ${styles.compactControlBoxOpen}`}
            aria-label="Send next batter"
          >
            <div className={styles.ctrlTopBar}>
              <span className={styles.ctrlTitle}>
                SEND NEXT BATTER ({liveInnings.battingTeamCode})
              </span>
              <span className={styles.ctrlKeysHint}>
                {liveInnings.unusedBatterIds.length} LEFT
              </span>
            </div>
            <div className={styles.panelScrollList}>
              {orderedBatters.map((p) => {
                const st = liveInnings.batters?.[p.id];
                const isUnused = unusedSet.has(p.id);
                const onCrease =
                  p.id === liveInnings.strikerId || p.id === liveInnings.nonStrikerId;
                const disabledReason = st?.isOut
                  ? `Disabled: Dismissed (${st.dismissalText || 'out'})`
                  : onCrease
                  ? 'Disabled: Currently on crease'
                  : controlsDisabledReason;
                const isDisabled =
                  !isUnused || Boolean(controlsDisabledReason) || isDecisionSubmitting;
                const isActive = selectedNextBatterId === p.id && isUnused;
                const sim = toSimPlayer(p);

                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`${styles.playerCard} ${isActive ? styles.playerCardActive : ''} ${
                      !isUnused ? styles.playerCardDisabled : ''
                    }`}
                    disabled={isDisabled}
                    onClick={() => {
                      setSubmitFailureNotice(null);
                      setSelectedNextBatterId(p.id);
                    }}
                  >
                    <div className={styles.pcTop}>
                      <div className={styles.pcIdentity}>
                        <span className={styles.pcName}>
                          #{st?.battingOrder ?? '-'} {p.name}
                        </span>
                        <div className={styles.pcSubRow}>
                          <span className={styles.pcRoleTag}>{formatPlayerRoleStyle(p)}</span>
                          {sim.attrs.isKeeper && <span className={styles.badgeWk}>WK</span>}
                          {p.isOverseas && <span className={styles.badgeOs}>OS</span>}
                        </div>
                      </div>
                      <div className={styles.pcRightMeta}>
                        <span
                          className={`${styles.pcStatusCyan} ${
                            !isUnused ? styles.pcStatusMuted : ''
                          }`}
                        >
                          {isUnused ? 'Ready' : st?.isOut ? 'OUT' : 'CREASE'}
                        </span>
                        <span className={`${styles.pcTodayFigs} tabular-nums`}>
                          {st && st.balls > 0 ? `${st.runs} (${st.balls})` : 'Yet to bat'}
                        </span>
                      </div>
                    </div>
                    <div className={`${styles.pcRatingsRow} tabular-nums`}>
                      <span>
                        OVR <strong>{p.auction.overallRating}</strong>
                      </span>
                      <span>
                        BAT <strong>{p.auction.battingRating}</strong>
                      </span>
                      <span>
                        CTRL <strong>{sim.attrs.batControl}</strong>
                      </span>
                      <span>
                        PWR <strong>{sim.attrs.batPower}</strong>
                      </span>
                    </div>
                    {disabledReason && (
                      <div className={styles.pcDisabledReason}>{disabledReason}</div>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        );
      }

      if (isBattingCaptain) {
        return (
          <ShotJoystickController
            battingTeamCode={liveInnings.battingTeamCode}
            selectedTactic={selectedTactic}
            onSelectTactic={(t) => {
              setSubmitFailureNotice(null);
              setSelectedTactic(t);
            }}
            disabled={
              selectedMatch.battingLocked ||
              Boolean(controlsDisabledReason) ||
              isDecisionSubmitting
            }
            disabledReason={
              selectedMatch.battingLocked
                ? 'Locked — waiting for bowling captain'
                : controlsDisabledReason
            }
            needsLastBallBatter={needsLastBallBatter}
            unusedBatterIds={liveInnings.unusedBatterIds}
            selectedNextBatterId={selectedNextBatterId}
            onSelectNextBatter={setSelectedNextBatterId}
            resolvePlayer={resolveMatchPlayer}
          />
        );
      }

      if (isBowlingCaptain) {
        return (
          <BowlingConsole
            innings={liveInnings}
            xiPlayers={bowlingXIPlayers}
            selectedBowlerId={selectedBowlerId}
            onSelectBowler={(id) => {
              setSubmitFailureNotice(null);
              setSelectedBowlerId(id);
            }}
            selectedPlacement={selectedPlacement}
            onSelectPlacement={(p) => {
              setSubmitFailureNotice(null);
              setSelectedPlacement(p);
            }}
            disabled={
              selectedMatch.bowlingLocked ||
              Boolean(controlsDisabledReason) ||
              isDecisionSubmitting
            }
            disabledReason={
              selectedMatch.bowlingLocked
                ? 'Locked — waiting for batting captain'
                : controlsDisabledReason
            }
          />
        );
      }

      return (
        <section className={styles.compactControlBox} aria-label="Spectator feed status">
          <div className={styles.ctrlTopBar}>
            <span className={styles.ctrlTitle}>SPECTATOR FEED</span>
            <span className={styles.ctrlKeysHint}>READ-ONLY</span>
          </div>
          <div className={styles.specBoxGrid}>
            <div
              className={`${styles.specBox} ${
                selectedMatch.battingLocked ? styles.specBoxDone : ''
              }`}
            >
              <span className={styles.specBoxLbl}>{liveInnings.battingTeamCode} BAT</span>
              <strong>{selectedMatch.battingLocked ? 'LOCKED' : 'CHOOSING…'}</strong>
            </div>
            <div
              className={`${styles.specBox} ${
                selectedMatch.bowlingLocked ? styles.specBoxDone : ''
              }`}
            >
              <span className={styles.specBoxLbl}>{liveInnings.bowlingTeamCode} BOWL</span>
              <strong>{selectedMatch.bowlingLocked ? 'LOCKED' : 'CHOOSING…'}</strong>
            </div>
          </div>
        </section>
      );
    };

    return (
      <>
        <div className={styles.cockpitOneView}>
          <BroadcastScoreBug
            match={selectedMatch}
            innings={displayInnings}
            dispRuns={dispRuns}
            dispWickets={dispWickets}
            dispLegalBalls={dispLegalBalls}
            visibleBalls={visibleBalls}
            latestBall={latestBall}
            totalRevealBatch={batchBalls.length}
            isRevealingOver={isRevealingOver}
            strikerPlayer={strikerPlayer}
            nonStrikerPlayer={nonStrikerPlayer}
            bowlerPlayer={bowlerPlayer}
            strikerStats={strikerStats}
            nonStrikerStats={nonStrikerStats}
            bowlerStats={bowlerStats}
            isBattingCaptain={isBattingCaptain}
            isBowlingCaptain={isBowlingCaptain}
            isLastOverBowler={isLastOverBowler}
          />
          {renderRightConsole()}
        </div>
        {renderFooter()}
      </>
    );
  };

  return (
    <div className={styles.stageShell}>
      {/* ONE COMPACT HEADER */}
      <header className={styles.compactHeader}>
        <div className={styles.hdrLeft}>
          <button
            type="button"
            className={styles.hdrBrandBtn}
            onClick={onReturnHome}
            title="Return to Home"
          >
            <span className={styles.brandMark}>
              BID<span className={styles.brandXi}>XI</span>
            </span>
          </button>
          <span className={styles.hdrMatchPill}>
            R{selectedMatch.roundNumber} · {selectedMatch.teamACode} v {selectedMatch.teamBCode}
          </span>
        </div>

        <nav className={styles.hdrTabs} role="tablist" aria-label="Tournament views">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'MATCH'}
            className={`${styles.hdrTab} ${activeTab === 'MATCH' ? styles.hdrTabActive : ''}`}
            onClick={() => setActiveTab('MATCH')}
          >
            LIVE
          </button>
          {selectedMatch.phase !== 'XI_PREP' && selectedMatch.phase !== 'TOSS' && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'SCORECARD'}
              className={`${styles.hdrTab} ${activeTab === 'SCORECARD' ? styles.hdrTabActive : ''}`}
              onClick={() => {
                setScorecardOrigin('HEADER');
                setActiveTab('SCORECARD');
              }}
            >
              CARD
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'STANDINGS'}
            className={`${styles.hdrTab} ${activeTab === 'STANDINGS' ? styles.hdrTabActive : ''}`}
            onClick={() => setActiveTab('STANDINGS')}
          >
            TABLE
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'FIXTURES'}
            className={`${styles.hdrTab} ${activeTab === 'FIXTURES' ? styles.hdrTabActive : ''}`}
            onClick={() => setActiveTab('FIXTURES')}
          >
            <span className={styles.hdrTabLong}>FIXTURES</span>
            <span className={styles.hdrTabShort}>FIX</span>
          </button>
        </nav>

        <div className={styles.hdrRight}>
          {selectedMatch.turnState !== 'COMPLETED' &&
            (isCaptainInSelectedMatch || (isHost && anyCaptainOffline)) && (
              <button
                type="button"
                className={`${styles.hdrIconBtn} ${styles.hdrAutoBtn} ${iVotedAutoPlay ? styles.hdrIconBtnActive : ''}`}
                disabled={!wsConnected || !roomClient}
                title={iVotedAutoPlay ? 'Cancel Auto Match request' : 'Request Auto Match (simulate remaining state)'}
                aria-label={iVotedAutoPlay ? 'Cancel Auto Match request' : 'Request Auto Match'}
                onClick={() => {
                  setAutoPlayDeclineNotice(null);
                  if (iVotedAutoPlay) {
                    selfCancelledAutoPlayMatchRef.current = selectedMatch.matchId;
                  }
                  roomClient?.autoPlayMatch(selectedMatch.matchId, iVotedAutoPlay);
                }}
              >
                <IconBolt size={13} />
                <span className={styles.hdrAutoLabel}>
                  {iVotedAutoPlay ? 'WAIT' : 'AUTO'}
                </span>
              </button>
            )}

          {isHost && selectedMatch.turnState !== 'COMPLETED' && (
            <button
              type="button"
              className={styles.hdrIconBtn}
              title={roomState.isPaused ? 'Resume Tournament' : 'Pause Tournament'}
              onClick={() =>
                roomState.isPaused ? roomClient?.resumeTournament() : roomClient?.pauseTournament()
              }
            >
              {roomState.isPaused ? <IconPlay size={13} /> : <IconPause size={13} />}
              <span className={styles.hdrLabelDesktop}>
                {roomState.isPaused ? 'RESUME' : 'PAUSE'}
              </span>
            </button>
          )}

          {onOpenSquadPitch && (
            <button
              type="button"
              className={`${styles.hdrIconBtn} ${styles.hdrSquadBtn}`}
              title="View Squad Pitch"
              onClick={onOpenSquadPitch}
            >
              <IconShield size={13} />
              <span className={styles.hdrLabelDesktop}>SQUAD</span>
            </button>
          )}

          {isSpectating && (
            <span className={`${styles.bcastPill} ${styles.bcastPillCyan}`}>SPEC</span>
          )}

          <span className={`${styles.timerPill} ${timerClass} tabular-nums`} aria-label="Match timer">
            {roomState.isPaused ? (
              <>
                <span className={styles.timerPrefixWide}>PAUSE </span>
                {String(secondsLeft).padStart(2, '0')}s
              </>
            ) : isRevealingOver ? (
              <>
                <span className={styles.timerPrefixWide}>BALL </span>
                {String(secondsLeft).padStart(2, '0')}s
              </>
            ) : (
              timerText
            )}
          </span>
        </div>
      </header>

      {activeTab === 'MATCH' && activeMatchesList.length > 1 && (
        <div className={styles.fixtureSwitcher} role="tablist" aria-label="Round matches">
          {activeMatchesList.map((fx) => {
            const active = fx.matchId === selectedMatch.matchId;
            const includesMe =
              myTeamCode && (fx.teamACode === myTeamCode || fx.teamBCode === myTeamCode);
            return (
              <button
                key={fx.matchId}
                type="button"
                role="tab"
                aria-selected={active}
                className={`${styles.fixtureChip} ${active ? styles.fixtureChipActive : ''}`}
                onClick={() => setSelectedMatchId(fx.matchId)}
              >
                <TeamCrest teamCode={fx.teamACode} size={16} />
                <span>
                  {fx.teamACode} v {fx.teamBCode}
                </span>
                {includesMe && <span>(YOU)</span>}
              </button>
            );
          })}
        </div>
      )}

      {roomState.phase === 'COMPLETED' && roomState.tournament && (
        <div className={styles.statusBannerInfo} role="status">
          <IconTrophy size={15} />
          <span>
            TOURNAMENT CHAMPION: <strong>{roomState.tournament.championTeamCode || 'TBD'}</strong>
            {roomState.tournament.runnerUpTeamCode
              ? ` · RUNNER-UP: ${roomState.tournament.runnerUpTeamCode}`
              : ''}
          </span>
        </div>
      )}

      {!wsConnected && (
        <div className={styles.statusBannerDanger} role="alert">
          <IconAlert size={15} />
          <span>Disconnected — reconnecting automatically. Unsubmitted choice preserved.</span>
        </div>
      )}

      {roomState.isPaused && roomState.restoredPauseNotice && (
        <div className={styles.statusBannerWarn} role="status">
          <IconAlert size={15} />
          <span>
            {isHost
              ? 'Server restarted and paused matches. Tap RESUME when ready.'
              : 'Match paused after server restart. Waiting for host to resume.'}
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

      {selectedMatch.turnState !== 'COMPLETED' &&
        isCaptainInSelectedMatch &&
        iVotedAutoPlay &&
        !oppVotedAutoPlay && (
          <div className={styles.autoPlayWaitBar} role="status" aria-label="Auto match request pending">
            <div className={styles.autoPlayPromptText}>
              <IconBolt size={15} />
              <span>
                Auto Match requested — waiting for <strong>{opponentTeamCode}</strong> to agree
                (remaining state simulates at once).
              </span>
            </div>
            <div className={styles.autoPlayActions}>
              <button
                type="button"
                className={styles.autoPlayCancelBtn}
                disabled={!wsConnected}
                onClick={() => {
                  selfCancelledAutoPlayMatchRef.current = selectedMatch.matchId;
                  roomClient?.autoPlayMatch(selectedMatch.matchId, true);
                }}
              >
                <IconClose size={13} />
                <span>CANCEL REQUEST</span>
              </button>
            </div>
          </div>
        )}

      {selectedMatch.turnState !== 'COMPLETED' &&
        isCaptainInSelectedMatch &&
        oppVotedAutoPlay &&
        !iVotedAutoPlay && (
          <div className={styles.autoPlayPromptBar} role="alertdialog" aria-label="Auto match request">
            <div className={styles.autoPlayPromptText}>
              <IconBolt size={15} />
              <span>
                <strong>{opponentTeamCode}</strong> requests Auto Match — simulate remaining state &amp;
                show final scorecard?
              </span>
            </div>
            <div className={styles.autoPlayActions}>
              <button
                type="button"
                className={styles.autoPlayAcceptBtn}
                disabled={!wsConnected}
                onClick={() => roomClient?.autoPlayMatch(selectedMatch.matchId, false)}
              >
                <IconCheck size={13} />
                <span>AGREE &amp; SIMULATE</span>
              </button>
              <button
                type="button"
                className={styles.autoPlayDeclineBtn}
                disabled={!wsConnected}
                onClick={() => roomClient?.autoPlayMatch(selectedMatch.matchId, true)}
              >
                <IconClose size={13} />
                <span>DECLINE</span>
              </button>
            </div>
          </div>
        )}

      {renderMainBody()}
    </div>
  );
};
