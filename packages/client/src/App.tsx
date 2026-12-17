import React, { useEffect, useRef, useState } from 'react';
import { setupDiscordSdk, discordSdk, isRunningInDiscord, AuthenticatedUser } from './discord/sdk';
import { CANONICAL_PLAYERS } from './data/players';
import { Header, ActiveScreen } from './components/Header';
import { OpeningScreen } from './components/OpeningScreen';
import { AuthEntryScreen } from './components/AuthEntryScreen';
import { HomeLobby, RoomConfigDraft, ActiveMatchPrompt } from './components/HomeLobby';
import { AuctionStage } from './components/AuctionStage';
import { LobbyView } from './components/LobbyView';
import { SquadPitchView } from './components/SquadPitchView';
import { HostSettingsModal } from './components/HostSettingsModal';
import { TournamentStage } from './components/TournamentStage';
import { IconAlert, IconArrowRight, IconClose } from './components/icons/BidIcons';

import { RoomClient } from './ws/roomClient';
import { AuthSessionResponse, RoomState, hydrateWireRoomState } from '@ipl-mock-auction/shared';
import {
  authenticatedFetch,
  logoutWebsiteSession,
  profileToAuthenticatedUser,
  restoreWebsiteSession,
  upgradeGuestAccount,
} from './auth/authClient';
import { getPastAuctions, savePastAuction, PastAuctionRecord } from './utils/pastAuctions';
import { audioManager } from './utils/audioManager';

const SESSION_ACTIVE_ROOM_KEY = 'bidxi_active_room';

function saveActiveRoomMarker(roomCode: string | null) {
  try {
    if (roomCode) sessionStorage.setItem(SESSION_ACTIVE_ROOM_KEY, roomCode);
    else sessionStorage.removeItem(SESSION_ACTIVE_ROOM_KEY);
  } catch {
    // Ignore storage errors
  }
}

function getActiveRoomMarker(): string | null {
  try {
    return sessionStorage.getItem(SESSION_ACTIVE_ROOM_KEY);
  } catch {
    return null;
  }
}

function buildRoomStateFromPastRecord(
  record: PastAuctionRecord,
  user: AuthenticatedUser | null
): RoomState {
  const startingPurseCr = record.config?.startingPurseCr ?? record.startingPurseCr ?? 100;
  const fallbackRoster = {
    teamCode: record.teamCode,
    purseRemainingLakhs: record.purseRemainingLakhs,
    players: record.players || [],
  };
  const teamRosters =
    record.teamRosters && Object.keys(record.teamRosters).length > 0
      ? record.teamRosters
      : { [record.teamCode]: fallbackRoster };
  const teamAssignments =
    record.teamAssignments && Object.keys(record.teamAssignments).length > 0
      ? record.teamAssignments
      : user?.id
      ? { [record.teamCode]: user.id }
      : {};

  return {
    roomId: `past_${record.roomCode}`,
    roomCode: record.roomCode,
    phase: 'COMPLETED',
    hostId: '',
    config: record.config ?? {
      startingPurseCr,
      bidTimerSeconds: 15,
      minSquadSize: Math.max(11, record.players?.length || 18),
      maxSquadSize: Math.max(11, record.players?.length || 18),
      maxOverseas: 8,
      bidIncrementLakhs: 20,
    },
    participants: {},
    teamAssignments,
    teamRosters,
    currentLotIndex: 0,
    teamRatings: record.teamRatings,
    soldLog: [],
  };
}

export const App: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [channelName, setChannelName] = useState<string>('Detecting channel...');
  const [activeScreen, setActiveScreen] = useState<ActiveScreen>('HOME');
  const [currentRoomCode, setCurrentRoomCode] = useState<string>('ROOM-XI-4091');
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  const [roomClient, setRoomClient] = useState<RoomClient | null>(null);
  const [pastAuctions, setPastAuctions] = useState<PastAuctionRecord[]>([]);
  const [selectedPastAuction, setSelectedPastAuction] = useState<PastAuctionRecord | null>(null);
  const [pastRoomState, setPastRoomState] = useState<RoomState | null>(null);
  const [squadReturnScreen, setSquadReturnScreen] = useState<'HOME' | 'WAR_ROOM' | 'AUCTION' | 'TOURNAMENT'>('HOME');
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [serverError, setServerError] = useState<{ message: string; code?: string; at: number } | null>(null);
  const [roomConfig, setRoomConfig] = useState<RoomConfigDraft>({
    startingPurseCr: 100,
    bidTimerSeconds: 15,
    squadTarget: 18,
    overseasLimit: 8,
  });

  const [discardBanner, setDiscardBanner] = useState<string | null>(null);
  const [showHostSettingsModal, setShowHostSettingsModal] = useState<boolean>(false);
  const [activeMatch, setActiveMatch] = useState<ActiveMatchPrompt | null>(null);

  useEffect(() => {
    if (!discardBanner) return;
    const timer = setTimeout(() => setDiscardBanner(null), 6000);
    return () => clearTimeout(timer);
  }, [discardBanner]);

  const refreshPastAuctions = async (uid?: string) => {
    const localList = getPastAuctions(uid);
    if (!uid) {
      setPastAuctions(localList);
      return;
    }
    try {
      const res = await authenticatedFetch('/api/user/past-rooms');
      if (!res.ok) {
        setPastAuctions(localList);
        return;
      }
      const data = await res.json();
      const remoteList: PastAuctionRecord[] = Array.isArray(data?.rooms) ? data.rooms : [];
      const seen = new Set(remoteList.map((r) => r.roomCode));
      const merged = [...remoteList, ...localList.filter((r) => !seen.has(r.roomCode))].slice(0, 30);
      setPastAuctions(merged);
    } catch {
      setPastAuctions(localList);
    }
  };

  useEffect(() => {
    refreshPastAuctions(user?.id);
  }, [user]);

  // Background music lifecycle:
  // Starts on app launch and stays active through Home, War Room, Squad Pitch.
  // Smoothly fades out to silence when an auction begins for the player, and fades back in on return.
  useEffect(() => {
    if (activeScreen === 'AUCTION') {
      audioManager.fadeOut(1200);
    } else {
      audioManager.fadeIn(1200);
    }
  }, [activeScreen]);

  const lastSavedPastKeyRef = useRef<string | null>(null);
  const soldLogCount = roomState?.soldLog?.length ?? 0;

  // Save past auction only when a lot finishes or the auction ends
  useEffect(() => {
    if (!roomState || !user) return;
    const isCompleted = roomState.phase === 'COMPLETED';
    const isAuctionLotFinished = roomState.phase === 'AUCTION' && soldLogCount > 0;
    if (!isCompleted && !isAuctionLotFinished) return;

    const myTeam = Object.entries(roomState.teamAssignments || {}).find(([_, uid]) => uid === user.id)?.[0];
    if (!myTeam) return;

    const saveKey = `${roomState.roomCode}:${roomState.phase}:${soldLogCount}:${myTeam}`;
    if (lastSavedPastKeyRef.current === saveKey) return;
    lastSavedPastKeyRef.current = saveKey;

    const roster = roomState.teamRosters?.[myTeam];
    const signedPlayers = roster?.players || [];

    const record: PastAuctionRecord = {
      roomCode: roomState.roomCode,
      timestamp: Date.now(),
      teamCode: myTeam,
      teamName: myTeam,
      startingPurseCr: roomState.config.startingPurseCr,
      purseRemainingLakhs: roster?.purseRemainingLakhs ?? roomState.config.startingPurseCr * 100,
      players: signedPlayers,
      config: roomState.config,
      teamAssignments: roomState.teamAssignments,
      teamRosters: roomState.teamRosters,
      teamRatings: roomState.teamRatings,
      hasTournament: Boolean(roomState.tournament),
    };
    savePastAuction(record, user.id);
    setPastAuctions(getPastAuctions(user.id));
  }, [roomState?.roomCode, roomState?.phase, soldLogCount, user?.id]);

  const fetchActiveMatch = async (): Promise<ActiveMatchPrompt | null> => {
    try {
      const res = await authenticatedFetch('/api/user/active-match');
      if (!res.ok) {
        setActiveMatch(null);
        return null;
      }
      const data = await res.json();
      if (data?.hasActiveMatch && data?.roomCode) {
        const match: ActiveMatchPrompt = {
          roomCode: data.roomCode,
          phase: data.phase || 'LOBBY',
        };
        setActiveMatch(match);
        return match;
      }
      setActiveMatch(null);
      return null;
    } catch (matchErr) {
      console.warn('[AUTO-RECONNECT] Failed to query active match:', matchErr);
      return null;
    }
  };

  useEffect(() => {
    async function init() {
      try {
        setLoading(true);
        setError(null);

        if (isRunningInDiscord) {
          const { user: authUser } = await setupDiscordSdk();
          setUser(authUser);

          if (discordSdk.channelId && discordSdk.guildId) {
            try {
              const channel = await discordSdk.commands.getChannel({ channel_id: discordSdk.channelId });
              if (channel && channel.name) {
                setChannelName(channel.name);
              }
            } catch (e) {
              console.warn('Channel fetch skipped or failed:', e);
              setChannelName('Direct Channel / GDM');
            }
          } else {
            setChannelName('Direct Message / App Context');
          }

          const match = await fetchActiveMatch();
          if (match) {
            setCurrentRoomCode(match.roomCode);
            connectToRoom(match.roomCode, authUser);
            setActiveScreen(
              match.phase === 'TOURNAMENT'
                ? 'TOURNAMENT'
                : match.phase === 'AUCTION' || match.phase === 'COMPLETED'
                ? 'AUCTION'
                : 'WAR_ROOM'
            );
          }
          return;
        }

        // Website path: restore guest or account session using verified token / guest secret
        setChannelName('Web Auction Arena');
        const restored = await restoreWebsiteSession();
        if (restored) {
          const authUser = profileToAuthenticatedUser(restored.user);
          setUser(authUser);
          const match = await fetchActiveMatch();
          const sameTabRoom = getActiveRoomMarker();
          if (match && sameTabRoom === match.roomCode) {
            setCurrentRoomCode(match.roomCode);
            connectToRoom(match.roomCode, authUser);
            setActiveScreen(
              match.phase === 'TOURNAMENT'
                ? 'TOURNAMENT'
                : match.phase === 'AUCTION' || match.phase === 'COMPLETED'
                ? 'AUCTION'
                : 'WAR_ROOM'
            );
          }
        }
      } catch (err: any) {
        console.error('Initialization error:', err);
        setError(err.message || 'Failed to initialize BID XI');
      } finally {
        setLoading(false);
      }
    }

    init();
  }, []);

  // Refresh active-room prompt & retained past rooms whenever returning to Home on an authenticated user
  useEffect(() => {
    if (user && activeScreen === 'HOME' && !roomClient) {
      fetchActiveMatch();
      refreshPastAuctions(user.id);
    }
  }, [user, activeScreen, roomClient]);

  // Connect to room when roomCode and user are ready
  const connectToRoom = (code: string, userOverride?: AuthenticatedUser, initialConfig?: RoomConfigDraft) => {
    const currentUser = userOverride || user;
    if (!currentUser) return;
    if (roomClient) {
      roomClient.disconnect();
    }

    saveActiveRoomMarker(code);
    setWsConnected(false);
    setServerError(null);

    const configPayload = initialConfig ? {
      startingPurseCr: initialConfig.startingPurseCr,
      bidTimerSeconds: initialConfig.bidTimerSeconds,
      minSquadSize: initialConfig.squadTarget,
      maxSquadSize: initialConfig.squadTarget,
      maxOverseas: initialConfig.overseasLimit,
    } : undefined;

    const client = new RoomClient(
      code,
      {
        id: currentUser.id,
        username: currentUser.global_name || currentUser.username || 'Manager',
        avatarUrl: currentUser.avatar || undefined,
      },
      {
        onConnected: () => {
          setWsConnected(true);
          setServerError(null);
          if (configPayload) {
            client.updateConfig(configPayload);
          }
        },
        onDisconnected: () => {
          setWsConnected(false);
        },
        onStateUpdate: (state) => {
          setWsConnected(true);
          setRoomState({ ...state });
        },
        onAuctionStarted: () => {
          setRoomState((prev) => (prev ? { ...prev, phase: 'AUCTION' } : prev));
          setActiveScreen('AUCTION');
        },
        onTournamentStarted: () => {
          setRoomState((prev) => (prev ? { ...prev, phase: 'TOURNAMENT' } : prev));
          setActiveScreen('TOURNAMENT');
        },
        onError: (errMsg, code) => {
          setServerError({ message: errMsg, code, at: Date.now() });
          setDiscardBanner(errMsg);
          if (code === 'ROOM_NOT_FOUND' || code === 'ROOM_FULL') {
            saveActiveRoomMarker(null);
            client.disconnect();
            setRoomClient(null);
            setRoomState(null);
            setActiveScreen('HOME');
          }
        },
        onRoomDiscarded: (reason) => {
          console.warn('[ROOM DISCARDED]', reason);
          saveActiveRoomMarker(null);
          setActiveMatch(null);
          setDiscardBanner(reason || 'The host left the lobby before the auction started. This room has been closed.');
          setRoomClient(null);
          setRoomState(null);
          setActiveScreen('HOME');
        },
      },
      configPayload
    );

    client.connect();
    setRoomClient(client);
  };

  useEffect(() => {
    if (roomClient && roomState?.phase === 'LOBBY' && (activeScreen === 'AUCTION' || activeScreen === 'TOURNAMENT')) {
      setActiveScreen('WAR_ROOM');
    } else if (roomClient && roomState?.phase === 'TOURNAMENT' && activeScreen === 'WAR_ROOM') {
      setActiveScreen('TOURNAMENT');
    }
  }, [roomClient, roomState?.phase, activeScreen]);

  const handleAuthComplete = async (session: AuthSessionResponse) => {
    const authUser = profileToAuthenticatedUser(session.user);
    setUser(authUser);
    setDiscardBanner(null);
    await fetchActiveMatch();
  };

  const handleLogout = async () => {
    if (roomClient) {
      roomClient.disconnect();
      setRoomClient(null);
      setRoomState(null);
    }
    saveActiveRoomMarker(null);
    await logoutWebsiteSession();
    setUser(null);
    setActiveMatch(null);
    setActiveScreen('HOME');
  };

  const handleUpgradeAccount = async (params: { username: string; password: string; displayName?: string }) => {
    const upgraded = await upgradeGuestAccount(params);
    setUser(profileToAuthenticatedUser(upgraded.user));
    setDiscardBanner('Profile upgraded! Your room and squads are now secured by your account.');
  };

  const handleResumeRoom = (roomCode: string, phase: ActiveMatchPrompt['phase']) => {
    setSelectedPastAuction(null);
    setPastRoomState(null);
    setCurrentRoomCode(roomCode);
    connectToRoom(roomCode);
    setActiveScreen(
      phase === 'TOURNAMENT'
        ? 'TOURNAMENT'
        : phase === 'AUCTION' || phase === 'COMPLETED'
        ? 'AUCTION'
        : 'WAR_ROOM'
    );
  };

  const handleCreateRoom = async (config: RoomConfigDraft) => {
    if (!user) return;
    setSelectedPastAuction(null);
    setPastRoomState(null);
    const configPayload = {
      startingPurseCr: config.startingPurseCr,
      bidTimerSeconds: config.bidTimerSeconds,
      minSquadSize: config.squadTarget,
      maxSquadSize: config.squadTarget,
      maxOverseas: config.overseasLimit,
    };

    try {
      const res = await authenticatedFetch('/api/rooms', {
        method: 'POST',
        body: JSON.stringify({ config: configPayload }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.roomCode) {
        setDiscardBanner(data?.error || 'Could not create auction room.');
        return;
      }
      setCurrentRoomCode(data.roomCode);
      if (data?.state) {
        setRoomState(hydrateWireRoomState(data.state));
      }
      setRoomConfig(config);
      connectToRoom(data.roomCode, undefined, config);
      setActiveScreen('WAR_ROOM');
    } catch (err: any) {
      setDiscardBanner(err?.message || 'Unable to reach auction server to create room.');
    }
  };

  const handleJoinRoom = async (code: string) => {
    const normalizedCode = code.trim().toUpperCase();
    if (!normalizedCode) {
      setDiscardBanner('Please enter a valid room code.');
      return;
    }
    setSelectedPastAuction(null);
    setPastRoomState(null);

    try {
      const res = await authenticatedFetch(`/api/rooms/${encodeURIComponent(normalizedCode)}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDiscardBanner(data?.error || `Room ${normalizedCode} does not exist.`);
        return;
      }
      setCurrentRoomCode(normalizedCode);
      if (data?.state) {
        setRoomState(hydrateWireRoomState(data.state));
      }
      connectToRoom(normalizedCode);
      const joinedPhase = data?.state?.phase;
      const joinedHasTournament = Boolean(data?.state?.tournament);
      setActiveScreen(
        joinedPhase === 'TOURNAMENT' || (joinedPhase === 'COMPLETED' && joinedHasTournament)
          ? 'TOURNAMENT'
          : joinedPhase === 'AUCTION' || joinedPhase === 'COMPLETED'
          ? 'AUCTION'
          : 'WAR_ROOM'
      );
    } catch (err: any) {
      setDiscardBanner(err?.message || 'Unable to reach auction server.');
    }
  };

  const handleScreenChange = (screen: ActiveScreen) => {
    const activeState = selectedPastAuction ? pastRoomState : roomState;
    if (screen === 'HOME') {
      setSelectedPastAuction(null);
      setPastRoomState(null);
    }
    if (roomClient && activeState?.phase === 'LOBBY' && (screen === 'AUCTION' || screen === 'TOURNAMENT')) {
      setDiscardBanner('The auction has not started yet. Only the host can start from the lobby.');
      return;
    }
    if (
      (roomClient || selectedPastAuction) &&
      screen === 'TOURNAMENT' &&
      activeState?.phase !== 'TOURNAMENT' &&
      !activeState?.tournament
    ) {
      setDiscardBanner('Tournament mode starts after the auction concludes.');
      return;
    }
    if (activeScreen === 'WAR_ROOM' && screen === 'HOME') {
      saveActiveRoomMarker(null);
      roomClient?.leaveRoom();
      roomClient?.disconnect();
      setRoomClient(null);
      setRoomState(null);
    }
    if (screen === 'SQUAD_PITCH') {
      if (activeScreen !== 'SQUAD_PITCH') {
        setSquadReturnScreen(
          activeScreen === 'TOURNAMENT'
            ? 'TOURNAMENT'
            : activeScreen === 'AUCTION'
            ? 'AUCTION'
            : activeScreen === 'WAR_ROOM'
            ? 'WAR_ROOM'
            : 'HOME'
        );
      }
    }
    setActiveScreen(screen);
  };

  if (loading) {
    return <OpeningScreen statusText="CONNECTING TO AUCTION..." />;
  }

  if (error) {
    return (
      <div style={errorStyles.container}>
        <div style={errorStyles.scrim} />
        <div style={errorStyles.card}>
          <div style={errorStyles.badge}>
            <IconAlert size={13} />
            <span>CONNECTION NOTICE</span>
          </div>
          <h2 style={errorStyles.heading}>Handshake Interrupted</h2>
          <p style={errorStyles.errorText}>{error}</p>
          <div style={errorStyles.instructions}>
            <p style={{ margin: '0 0 8px 0', fontWeight: 'bold', color: 'var(--gold-bright)' }}>Troubleshooting:</p>
            <ul style={{ margin: 0, paddingLeft: '20px', fontSize: '13px', color: 'var(--text-secondary)' }}>
              <li>Ensure <code>VITE_DISCORD_CLIENT_ID</code> is configured in <code>.env</code></li>
              <li>Verify the backend auth server is active on port 8787</li>
              <li>Ensure the Activity URL mapping matches your cloudflared tunnel</li>
            </ul>
          </div>
          <button
            type="button"
            style={errorStyles.retryBtn}
            onClick={() => window.location.reload()}
          >
            <span>RETRY HANDSHAKE</span>
            <IconArrowRight size={15} />
          </button>
        </div>
      </div>
    );
  }

  if (!user && !isRunningInDiscord) {
    return <AuthEntryScreen onAuthenticated={handleAuthComplete} initialNotice={discardBanner} />;
  }

  const isPastRoom = Boolean(selectedPastAuction);
  const effectiveRoomState = isPastRoom ? pastRoomState : roomState;
  const isPracticeMode =
    !roomClient &&
    !isPastRoom &&
    (activeScreen === 'AUCTION' || (activeScreen === 'SQUAD_PITCH' && squadReturnScreen === 'AUCTION'));
  const isHost = Boolean(
    user && (!roomClient ? !isPastRoom : effectiveRoomState?.hostId === user.id)
  );

  const handleLeaveAuction = () => {
    saveActiveRoomMarker(null);
    setSelectedPastAuction(null);
    setPastRoomState(null);
    if (roomClient) {
      roomClient.leaveRoom();
      roomClient.disconnect();
      setRoomClient(null);
      setRoomState(null);
    }
    setActiveScreen('HOME');
  };

  return (
    <div style={{ width: '100vw', height: '100vh', maxHeight: '100vh', display: 'flex', flexDirection: 'column', backgroundColor: 'var(--bg-void)', overflow: 'hidden' }}>
      {discardBanner && (
        <div style={{
          position: 'fixed',
          top: 16,
          left: '50%',
          transform: 'translateX(-50%)',
          backgroundColor: '#b91c1c',
          color: '#ffffff',
          padding: '10px 20px',
          borderRadius: '8px',
          boxShadow: '0 8px 24px rgba(0, 0, 0, 0.7)',
          zIndex: 9999,
          fontFamily: 'var(--font-display)',
          fontWeight: 700,
          fontSize: '13px',
          letterSpacing: '0.04em',
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
          border: '1px solid rgba(255, 255, 255, 0.2)',
        }}>
          <IconAlert size={16} />
          <span>{discardBanner}</span>
          <button
            type="button"
            onClick={() => setDiscardBanner(null)}
            aria-label="Dismiss notice"
            style={{
              background: 'transparent',
              border: 'none',
              color: '#ffffff',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '4px',
            }}
          >
            <IconClose size={14} />
          </button>
        </div>
      )}

      {activeScreen !== 'TOURNAMENT' && (
        <Header
          user={user}
          isRunningInDiscord={isRunningInDiscord}
          channelName={channelName}
          activeScreen={activeScreen}
          onScreenChange={handleScreenChange}
          isPracticeAuction={isPracticeMode}
          onLeaveAuction={handleLeaveAuction}
          isHost={isHost}
          roomPhase={effectiveRoomState?.phase}
          hasTournament={Boolean(effectiveRoomState?.tournament)}
          isPastRoom={isPastRoom}
          onOpenHostSettings={() => setShowHostSettingsModal(true)}
        />
      )}

      <HostSettingsModal
        isOpen={showHostSettingsModal}
        onClose={() => setShowHostSettingsModal(false)}
        currentTimerSec={roomState?.config?.bidTimerSeconds ?? roomConfig.bidTimerSeconds ?? 15}
        onUpdateTimer={(sec) => {
          if (roomClient && roomState) {
            roomClient.updateConfig({ bidTimerSeconds: sec });
          } else {
            setRoomConfig((prev) => ({ ...prev, bidTimerSeconds: sec }));
          }
        }}
        currentLotSet={roomState?.currentLot?.player?.auctionSet}
        queuedNextSet={roomState?.queuedNextSet}
        upcomingSets={roomState?.upcomingSets}
        remainingSetCounts={roomState?.remainingSetCounts}
        roomPhase={roomState?.phase}
        onSelectNextSet={(setCode) => {
          if (roomClient && roomState) {
            roomClient.selectNextSet(setCode);
          }
        }}
        currentLotIndex={roomState?.currentLotIndex ?? 0}
        auctionLots={CANONICAL_PLAYERS}
      />

      <main style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        {activeScreen === 'HOME' && (
          <HomeLobby
            user={user}
            channelName={channelName}
            pastAuctions={pastAuctions}
            activeMatch={activeMatch}
            isWebMode={!isRunningInDiscord}
            onResumeRoom={handleResumeRoom}
            onUpgradeAccount={handleUpgradeAccount}
            onLogout={handleLogout}
            onCreateRoom={handleCreateRoom}
            onJoinRoom={handleJoinRoom}
            onDirectEnterAuction={() => {
              setSelectedPastAuction(null);
              setPastRoomState(null);
              setActiveScreen('AUCTION');
            }}
            onSelectPastAuction={(record) => {
              setSelectedPastAuction(record);
              setPastRoomState(buildRoomStateFromPastRecord(record, user));
              setSquadReturnScreen('HOME');
              setActiveScreen('SQUAD_PITCH');

              // Hydrate full archived room state (all teams' rosters, sold log, tournament) cleanly
              authenticatedFetch(`/api/rooms/${encodeURIComponent(record.roomCode)}`)
                .then(async (res) => {
                  if (!res.ok) return;
                  const data = await res.json().catch(() => null);
                  if (data?.state) {
                    const hydrated = hydrateWireRoomState(data.state);
                    setPastRoomState((prev) =>
                      prev && prev.roomCode === record.roomCode
                        ? { ...hydrated, phase: hydrated.tournament ? hydrated.phase : 'COMPLETED' }
                        : prev
                    );
                  }
                })
                .catch(() => {});
            }}
            onViewSampleSquad={() => {
              setSelectedPastAuction(null);
              setPastRoomState(null);
              setSquadReturnScreen('HOME');
              setActiveScreen('SQUAD_PITCH');
            }}
          />
        )}
        {activeScreen === 'WAR_ROOM' && (
          <LobbyView
            user={user}
            roomCode={currentRoomCode}
            roomClient={roomClient}
            roomState={roomState}
            startingPurseCr={roomConfig.startingPurseCr}
            onBackToLobby={() => {
              saveActiveRoomMarker(null);
              roomClient?.leaveRoom();
              roomClient?.disconnect();
              setRoomClient(null);
              setRoomState(null);
              setActiveScreen('HOME');
            }}
            onEnterAuction={() => {
              if (roomState?.phase === 'AUCTION' || roomState?.phase === 'COMPLETED') {
                setActiveScreen('AUCTION');
              }
            }}
          />
        )}
        {activeScreen === 'AUCTION' && (
          <AuctionStage
            players={CANONICAL_PLAYERS}
            user={user}
            roomClient={isPastRoom ? null : roomClient}
            roomState={effectiveRoomState}
            isHost={isHost}
            wsConnected={isPastRoom ? false : wsConnected}
            onStartTournament={isPastRoom ? undefined : () => roomClient?.startTournament()}
            onViewSquadPitch={() => {
              setSquadReturnScreen('AUCTION');
              setActiveScreen('SQUAD_PITCH');
            }}
            onReturnHome={() => {
              saveActiveRoomMarker(null);
              setSelectedPastAuction(null);
              setPastRoomState(null);
              roomClient?.disconnect();
              setRoomClient(null);
              setRoomState(null);
              setActiveScreen('HOME');
            }}
          />
        )}
        {activeScreen === 'TOURNAMENT' && effectiveRoomState && (
          <TournamentStage
            user={user}
            roomClient={isPastRoom ? null : roomClient}
            roomState={effectiveRoomState}
            wsConnected={isPastRoom ? false : wsConnected}
            serverError={serverError}
            onClearServerError={() => setServerError(null)}
            onOpenSquadPitch={() => {
              setSquadReturnScreen('TOURNAMENT');
              setActiveScreen('SQUAD_PITCH');
            }}
            onReturnHome={() => {
              saveActiveRoomMarker(null);
              setSelectedPastAuction(null);
              setPastRoomState(null);
              roomClient?.disconnect();
              setRoomClient(null);
              setRoomState(null);
              setActiveScreen('HOME');
            }}
          />
        )}
        {activeScreen === 'SQUAD_PITCH' && (
          <SquadPitchView
            players={CANONICAL_PLAYERS}
            user={user}
            roomState={effectiveRoomState}
            pastAuction={selectedPastAuction}
            backLabel={
              squadReturnScreen === 'TOURNAMENT'
                ? '← TOURNAMENT'
                : squadReturnScreen === 'AUCTION'
                ? '← AUCTION'
                : squadReturnScreen === 'WAR_ROOM'
                ? '← LOBBY'
                : '← HOME'
            }
            onBack={() => setActiveScreen(squadReturnScreen)}
            onBackToAuction={
              effectiveRoomState?.phase === 'AUCTION' ? () => setActiveScreen('AUCTION') : undefined
            }
          />
        )}
      </main>
    </div>
  );
};

const errorStyles: Record<string, React.CSSProperties> = {
  container: {
    position: 'relative',
    minHeight: '100dvh',
    backgroundColor: 'var(--bg-void)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '16px',
    backgroundImage: 'url(/assets/backgrounds/bg-stadium-night.webp)',
    backgroundSize: 'cover',
    backgroundPosition: 'center',
  },
  scrim: {
    position: 'absolute',
    inset: 0,
    background: 'radial-gradient(circle at center, rgba(5, 8, 17, 0.55) 0%, rgba(5, 8, 17, 0.94) 100%)',
    pointerEvents: 'none',
  },
  card: {
    position: 'relative',
    zIndex: 2,
    background: 'linear-gradient(165deg, rgba(20, 34, 58, 0.96) 0%, rgba(9, 16, 30, 0.98) 100%)',
    backdropFilter: 'blur(16px)',
    border: '1px solid rgba(245, 200, 75, 0.45)',
    borderTop: '2px solid var(--gold-bright)',
    borderRadius: '12px',
    padding: '28px 24px',
    maxWidth: '500px',
    width: '100%',
    boxShadow: 'inset 0 1px 0 rgba(253, 224, 71, 0.2), 0 20px 50px rgba(0, 0, 0, 0.85)',
    textAlign: 'center',
  },
  badge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    fontFamily: 'var(--font-display)',
    fontSize: '11px',
    fontWeight: 800,
    letterSpacing: '0.1em',
    color: '#fca5a5',
    background: 'rgba(239, 68, 68, 0.14)',
    border: '1px solid var(--red-hammer)',
    padding: '4px 12px',
    borderRadius: '4px',
    marginBottom: '14px',
  },
  heading: {
    fontFamily: 'var(--font-display)',
    fontSize: '26px',
    fontWeight: 800,
    letterSpacing: '0.04em',
    color: '#ffffff',
    margin: '0 0 10px 0',
  },
  errorText: {
    color: '#fca5a5',
    fontSize: '14px',
    marginBottom: '18px',
    lineHeight: 1.5,
  },
  instructions: {
    textAlign: 'left',
    backgroundColor: 'rgba(5, 8, 17, 0.72)',
    border: '1px solid var(--border-subtle)',
    padding: '14px 16px',
    borderRadius: '8px',
    marginBottom: '22px',
  },
  retryBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    minHeight: '44px',
    background: 'var(--gold-gradient)',
    border: '1px solid #FFE082',
    borderBottom: '3px solid #8C6D1F',
    borderRadius: '6px',
    color: '#050811',
    fontFamily: 'var(--font-display)',
    fontSize: '15px',
    fontWeight: 800,
    letterSpacing: '0.06em',
    padding: '10px 24px',
    cursor: 'pointer',
    boxShadow: '0 4px 16px rgba(212, 175, 55, 0.4)',
  },
};
