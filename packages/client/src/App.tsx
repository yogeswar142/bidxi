import React, { useEffect, useState } from 'react';
import { setupDiscordSdk, discordSdk, isRunningInDiscord, AuthenticatedUser } from './discord/sdk';
import { CANONICAL_PLAYERS } from './data/players';
import { Header, ActiveScreen } from './components/Header';
import { OpeningScreen } from './components/OpeningScreen';
import { HomeLobby, RoomConfigDraft } from './components/HomeLobby';
import { AuctionStage } from './components/AuctionStage';
import { LobbyView } from './components/LobbyView';
import { SquadPitchView } from './components/SquadPitchView';
import { HostSettingsModal } from './components/HostSettingsModal';
import { IconAlert, IconArrowRight, IconClose } from './components/icons/BidIcons';

import { RoomClient } from './ws/roomClient';
import { RoomState } from '@ipl-mock-auction/shared';
import { getPastAuctions, savePastAuction, PastAuctionRecord } from './utils/pastAuctions';
import { audioManager } from './utils/audioManager';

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
  const [squadReturnScreen, setSquadReturnScreen] = useState<'HOME' | 'AUCTION'>('HOME');
  const [roomConfig, setRoomConfig] = useState<RoomConfigDraft>({
    startingPurseCr: 100,
    bidTimerSeconds: 15,
    squadTarget: 18,
    overseasLimit: 8,
  });

  const [discardBanner, setDiscardBanner] = useState<string | null>(null);
  const [showHostSettingsModal, setShowHostSettingsModal] = useState<boolean>(false);

  useEffect(() => {
    if (!discardBanner) return;
    const timer = setTimeout(() => setDiscardBanner(null), 6000);
    return () => clearTimeout(timer);
  }, [discardBanner]);

  useEffect(() => {
    setPastAuctions(getPastAuctions(user?.id));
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

  // Automatically record / update past auction whenever an auction is started or concluded
  useEffect(() => {
    if (!roomState || !user) return;
    const myTeam = Object.entries(roomState.teamAssignments || {}).find(([_, uid]) => uid === user.id)?.[0];
    if (!myTeam) return;

    const roster = roomState.teamRosters?.[myTeam];
    const signedPlayers = roster?.players || [];

    if (
      roomState.phase === 'COMPLETED' ||
      (roomState.phase === 'AUCTION' && (signedPlayers.length > 0 || roomState.currentLotIndex > 0))
    ) {
      const record: PastAuctionRecord = {
        roomCode: roomState.roomCode,
        timestamp: Date.now(),
        teamCode: myTeam,
        teamName: myTeam,
        startingPurseCr: roomState.config.startingPurseCr,
        purseRemainingLakhs: roster?.purseRemainingLakhs ?? roomState.config.startingPurseCr * 100,
        players: signedPlayers,
      };
      savePastAuction(record, user.id);
      setPastAuctions(getPastAuctions(user.id));
    }
  }, [roomState, user]);

  useEffect(() => {
    async function init() {
      try {
        setLoading(true);
        setError(null);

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
          setChannelName(isRunningInDiscord ? 'Direct Message / App Context' : 'Local Browser Preview');
        }

        // Check if this user is part of an ongoing live match
        try {
          const res = await fetch(`/api/user/active-match?userId=${encodeURIComponent(authUser.id)}`);
          if (res.ok) {
            const data = await res.json();
            if (data.hasActiveMatch && data.roomCode) {
              console.log('[AUTO-RECONNECT] Found ongoing live auction room:', data.roomCode);
              setCurrentRoomCode(data.roomCode);
              connectToRoom(data.roomCode, authUser);
              setActiveScreen('AUCTION');
              setLoading(false);
              return;
            }
          }
        } catch (matchErr) {
          console.warn('[AUTO-RECONNECT] Failed to query active match:', matchErr);
        }
      } catch (err: any) {
        console.error('Initialization error:', err);
        setError(err.message || 'Failed to initialize Discord Activity');
      } finally {
        setLoading(false);
      }
    }

    init();
  }, []);

  // Connect to room when roomCode and user are ready
  const connectToRoom = (code: string, userOverride?: AuthenticatedUser, initialConfig?: RoomConfigDraft) => {
    const currentUser = userOverride || user;
    if (!currentUser) return;
    if (roomClient) {
      roomClient.disconnect();
    }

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
        avatarUrl: currentUser.avatar
          ? `https://cdn.discordapp.com/avatars/${currentUser.id}/${currentUser.avatar}.png?size=64`
          : undefined,
      },
      {
        onConnected: () => {
          if (configPayload) {
            client.updateConfig(configPayload);
          }
        },
        onStateUpdate: (state) => {
          setRoomState((prev) => ({
            ...(prev || {}),
            ...state,
            participants: state.participants !== undefined ? state.participants : prev?.participants,
            teamAssignments: state.teamAssignments !== undefined ? state.teamAssignments : prev?.teamAssignments,
            teamRosters: state.teamRosters !== undefined ? state.teamRosters : prev?.teamRosters,
            currentLot: state.currentLot
              ? {
                  ...((prev && prev.currentLot) || {}),
                  ...state.currentLot,
                }
              : prev?.currentLot,
          } as RoomState));
        },
        onAuctionStarted: () => {
          setActiveScreen('AUCTION');
        },
        onRoomDiscarded: (reason) => {
          console.warn('[ROOM DISCARDED]', reason);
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

  const handleCreateRoom = (config: RoomConfigDraft) => {
    const randomCode = 'XI-' + Math.floor(1000 + Math.random() * 9000);
    setCurrentRoomCode(randomCode);
    setRoomConfig(config);
    connectToRoom(randomCode, undefined, config);
    setActiveScreen('WAR_ROOM');
  };

  const handleJoinRoom = (code: string) => {
    setCurrentRoomCode(code);
    connectToRoom(code);
    setActiveScreen('WAR_ROOM');
  };

  const handleScreenChange = (screen: ActiveScreen) => {
    if (activeScreen === 'WAR_ROOM' && screen === 'HOME') {
      roomClient?.leaveRoom();
      setRoomClient(null);
      setRoomState(null);
    }
    if (screen === 'SQUAD_PITCH') {
      setSelectedPastAuction(null);
      setSquadReturnScreen(activeScreen === 'AUCTION' ? 'AUCTION' : 'HOME');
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

  const isMultiplayer = Boolean(roomClient && roomState);
  const isPracticeMode = !isMultiplayer && (activeScreen === 'AUCTION' || (activeScreen === 'SQUAD_PITCH' && squadReturnScreen === 'AUCTION'));
  const isHost = Boolean(
    user && (
      !isMultiplayer ||
      roomState?.hostId === user.id ||
      Object.keys(roomState?.participants || {}).length <= 1
    )
  );

  const handleLeaveAuction = () => {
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

      <Header
        user={user}
        isRunningInDiscord={isRunningInDiscord}
        channelName={channelName}
        activeScreen={activeScreen}
        onScreenChange={handleScreenChange}
        isPracticeAuction={isPracticeMode}
        onLeaveAuction={handleLeaveAuction}
        isHost={isHost}
        onOpenHostSettings={() => setShowHostSettingsModal(true)}
      />

      <HostSettingsModal
        isOpen={showHostSettingsModal}
        onClose={() => setShowHostSettingsModal(false)}
        currentTimerSec={roomState?.config?.bidTimerSeconds ?? roomConfig.bidTimerSeconds ?? 15}
        onUpdateTimer={(sec) => {
          if (roomClient && isMultiplayer) {
            roomClient.updateConfig({ bidTimerSeconds: sec });
          } else {
            setRoomConfig((prev) => ({ ...prev, bidTimerSeconds: sec }));
          }
        }}
        currentLotSet={roomState?.currentLot?.player?.auctionSet}
        queuedNextSet={roomState?.queuedNextSet}
        upcomingSets={roomState?.upcomingSets}
        onSelectNextSet={(setCode) => {
          if (roomClient && isMultiplayer) {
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
            onCreateRoom={handleCreateRoom}
            onJoinRoom={handleJoinRoom}
            onDirectEnterAuction={() => setActiveScreen('AUCTION')}
            onSelectPastAuction={(record) => {
              setSelectedPastAuction(record);
              setSquadReturnScreen('HOME');
              setActiveScreen('SQUAD_PITCH');
            }}
            onViewSampleSquad={() => {
              setSelectedPastAuction(null);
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
              roomClient?.leaveRoom();
              setRoomClient(null);
              setRoomState(null);
              setActiveScreen('HOME');
            }}
            onEnterAuction={() => setActiveScreen('AUCTION')}
          />
        )}
        {activeScreen === 'AUCTION' && (
          <AuctionStage
            players={CANONICAL_PLAYERS}
            user={user}
            roomClient={roomClient}
            roomState={roomState}
            onViewSquadPitch={() => {
              setSelectedPastAuction(null);
              setSquadReturnScreen('AUCTION');
              setActiveScreen('SQUAD_PITCH');
            }}
            onReturnHome={() => {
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
            roomState={squadReturnScreen === 'AUCTION' ? roomState : null}
            pastAuction={selectedPastAuction}
            backLabel={squadReturnScreen === 'AUCTION' ? '← AUCTION' : '← HOME'}
            onBack={() => {
              if (squadReturnScreen === 'AUCTION') {
                setActiveScreen('AUCTION');
              } else {
                setActiveScreen('HOME');
              }
            }}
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
