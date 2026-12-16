import React, { useEffect, useMemo, useRef, useState } from 'react';
import styles from './TournamentStage.module.css';
import {
  MatchPublicState,
  Player,
  RoomState,
  TOURNAMENT_MAX_OVERSEAS_XI,
  TOURNAMENT_MIN_WK_XI,
  TOURNAMENT_XI_SIZE,
  buildOptimalLegalXI,
  isPlayerWicketKeeper,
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
  IconTrophy,
} from './icons/BidIcons';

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

  const draftKey =
    selectedMatch && myTeamCode && isCaptainInSelectedMatch
      ? getDraftStorageKey(roomState.roomCode, selectedMatch.matchId, myTeamCode)
      : null;

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [submittingTurnKey, setSubmittingTurnKey] = useState<string | null>(null);
  const [submitFailureNotice, setSubmitFailureNotice] = useState<string | null>(null);
  const lastLoadedDraftKeyRef = useRef<string | null>(null);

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
      setSubmitFailureNotice('Connection lost before the server confirmed your XI. Check your lineup and lock again when reconnected.');
    }
  }, [wsConnected, submittingTurnKey]);

  // Surface server XI rejection cleanly and unlock controls
  useEffect(() => {
    if (!serverError) return;
    if (
      submittingTurnKey ||
      serverError.code === 'INVALID_MATCH_XI' ||
      serverError.code === 'NOT_MATCH_CAPTAIN' ||
      serverError.code === 'NOT_IN_ROOM'
    ) {
      setSubmittingTurnKey(null);
      setSubmitFailureNotice(serverError.message);
    }
  }, [serverError, submittingTurnKey]);

  // Clock-synced countdown tick (driven by server timestamps + clockOffsetMs)
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  useEffect(() => {
    const computeRemaining = () => {
      if (!selectedMatch) {
        setSecondsLeft(0);
        return;
      }
      if (roomState.isPaused) {
        const rem = selectedMatch.pausedRemainingMs ?? 0;
        setSecondsLeft(Math.max(0, Math.ceil(rem / 1000)));
        return;
      }
      const deadline =
        selectedMatch.turnState === 'XI_PREP'
          ? selectedMatch.xiPrepEndsAt
          : selectedMatch.turnEndsAt;
      if (!deadline) {
        setSecondsLeft(0);
        return;
      }
      const serverNow = roomClient ? roomClient.getServerNow() : Date.now();
      setSecondsLeft(Math.max(0, Math.ceil((deadline - serverNow) / 1000)));
    };

    computeRemaining();
    const interval = setInterval(computeRemaining, 200);
    return () => clearInterval(interval);
  }, [selectedMatch, roomState.isPaused, roomClient]);

  // Shared server XI validation check
  const xiValidation = useMemo(
    () => validateMatchXI(selectedIds, mySquadPlayers, TOURNAMENT_MAX_OVERSEAS_XI),
    [selectedIds, mySquadPlayers]
  );

  const currentTurnKey = selectedMatch ? `${selectedMatch.matchId}:${selectedMatch.turnId}` : null;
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

  // Completed tournament state fallback (full results built in Stage 3)
  if (roomState.phase === 'COMPLETED' && roomState.tournament) {
    const trn = roomState.tournament;
    return (
      <div className={styles.stageShell}>
        <div className={styles.scrollBody}>
          <div className={styles.infoCenterCard}>
            <div className={styles.matchLabelRow}>
              <span className={styles.roundTag}>
                <IconTrophy size={13} /> TOURNAMENT CONCLUDED
              </span>
            </div>
            <h2 className={styles.matchTeamsHeading}>
              CHAMPION: {trn.championTeamCode || 'TBD'}
              {trn.runnerUpTeamCode ? ` · RUNNER-UP: ${trn.runnerUpTeamCode}` : ''}
            </h2>
            <p className={styles.sectionHint} style={{ margin: 0 }}>
              Full tournament points table, fixtures &amp; scorecards are next in Stage 3.
            </p>
            <div>
              <button type="button" className={styles.lockCtaBtn} onClick={onReturnHome}>
                <IconHome size={15} />
                <span>RETURN HOME</span>
              </button>
            </div>
          </div>
        </div>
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
              roomState.isPaused ? styles.timerPillPaused : isUrgent ? styles.timerPillUrgent : ''
            }`}
            aria-label="Turn countdown timer"
          >
            <IconClock size={14} />
            <span>
              {roomState.isPaused
                ? `PAUSED (${String(secondsLeft).padStart(2, '0')}s)`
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

      {/* Parallel Round Match Switcher */}
      {activeMatchesList.length > 1 && (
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

      {/* Connection / Restored Pause Notices */}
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

      {/* Stage 1 Core: XI Selection & Batting Order */}
      {selectedMatch.turnState === 'XI_PREP' ? (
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
        /* Match Started / Stage 2 Handoff Preview */
        <div className={styles.scrollBody}>
          <div className={styles.infoCenterCard}>
            <div className={styles.matchLabelRow}>
              <span className={styles.roundTag}>XI LOCKED · MATCH LIVE</span>
            </div>
            <h3 className={styles.matchTeamsHeading}>
              {selectedMatch.battingFirstCode} BATTING FIRST · PITCH: {selectedMatch.pitch || 'BALANCED'}
            </h3>
            {selectedMatch.innings1 && (
              <p className={styles.sectionHint} style={{ margin: 0, color: 'var(--text-primary)' }}>
                Score: {selectedMatch.innings1.battingTeamCode} {selectedMatch.innings1.runs}/
                {selectedMatch.innings1.wickets} ({Math.floor(selectedMatch.innings1.legalBalls / 6)}.
                {selectedMatch.innings1.legalBalls % 6} ov) · Turn #{selectedMatch.turnId} (
                {selectedMatch.turnState})
              </p>
            )}
            <p className={styles.sectionHint} style={{ margin: 0 }}>
              Both Playing XIs are locked cleanly on the server. Stage 2 will add the live over-by-over tactical cockpit &amp; ball-by-ball reveal here.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
