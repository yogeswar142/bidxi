import React, { useState, useMemo } from 'react';
import styles from './LobbyView.module.css';
import { AuthenticatedUser } from '../discord/sdk';
import { RoomClient } from '../ws/roomClient';
import { RoomState } from '@ipl-mock-auction/shared';
import {
  IconArrowRight,
  IconBolt,
  IconCheck,
  IconCopy,
  IconPrev,
  IconTrophy,
  IconUsers,
} from './icons/BidIcons';

interface LobbyViewProps {
  user: AuthenticatedUser | null;
  onEnterAuction: () => void;
  onBackToLobby?: () => void;
  roomCode?: string;
  startingPurseCr?: number;
  roomClient?: RoomClient | null;
  roomState?: RoomState | null;
}

interface FranchiseDef {
  code: string;
  name: string;
  color: string;
}

const IPL_TEAMS: FranchiseDef[] = [
  { code: 'CSK', name: 'Chennai Super Kings', color: '#FBBF24' },
  { code: 'MI', name: 'Mumbai Indians', color: '#2563EB' },
  { code: 'RCB', name: 'Royal Challengers Bengaluru', color: '#DC2626' },
  { code: 'KKR', name: 'Kolkata Knight Riders', color: '#7C3AED' },
  { code: 'RR', name: 'Rajasthan Royals', color: '#EC4899' },
  { code: 'SRH', name: 'Sunrisers Hyderabad', color: '#F97316' },
  { code: 'GT', name: 'Gujarat Titans', color: '#1E3A8A' },
  { code: 'LSG', name: 'Lucknow Super Giants', color: '#06B6D4' },
  { code: 'DC', name: 'Delhi Capitals', color: '#1D4ED8' },
  { code: 'PK', name: 'Punjab Kings', color: '#B91C1C' },
];

export const LobbyView: React.FC<LobbyViewProps> = ({
  user,
  onEnterAuction,
  onBackToLobby,
  roomCode = 'ROOM-XI-4091',
  startingPurseCr = 100,
  roomClient,
  roomState: parentRoomState,
}) => {
  const [copied, setCopied] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const roomState = parentRoomState || null;
  const client = roomClient;
  const isConnected = Boolean(client);

  const handleCopyCode = () => {
    navigator.clipboard.writeText(roomCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSelectTeam = (code: string) => {
    if (!client || !user) return;
    if (isSpectator) {
      setErrorMessage('You joined as a read-only spectator after the auction started.');
      setTimeout(() => setErrorMessage(null), 3000);
      return;
    }
    if (isAuctionInProgress) {
      setErrorMessage('Teams are locked once the auction has started.');
      setTimeout(() => setErrorMessage(null), 3000);
      return;
    }
    const currentOwner = roomState?.teamAssignments?.[code];
    if (currentOwner === user.id) {
      client.unclaimTeam();
    } else if (!currentOwner) {
      client.claimTeam(code);
    } else {
      setErrorMessage(`${code} is already claimed by another manager.`);
      setTimeout(() => setErrorMessage(null), 3000);
    }
  };

  const myTeamCode = useMemo(() => {
    if (!user || !roomState?.teamAssignments) return null;
    return Object.entries(roomState.teamAssignments).find(([_, uid]) => uid === user.id)?.[0] || null;
  }, [user, roomState]);

  const isHost = useMemo(() => {
    if (!user || !roomState) return false;
    return roomState.hostId === user.id;
  }, [user, roomState]);

  const isSpectator = Boolean(user && roomState?.participants?.[user.id]?.role === 'SPECTATOR');
  const claimedCount = Object.keys(roomState?.teamAssignments || {}).length;
  const isAuctionInProgress = roomState?.phase === 'AUCTION' || roomState?.phase === 'COMPLETED';

  const handleStartAuction = () => {
    if (isAuctionInProgress) {
      onEnterAuction();
      return;
    }
    if (!isHost) {
      setErrorMessage('Only the room host can start the auction.');
      setTimeout(() => setErrorMessage(null), 3000);
      return;
    }
    if (claimedCount < 1) {
      setErrorMessage('At least 1 franchise must be claimed before starting.');
      setTimeout(() => setErrorMessage(null), 3000);
      return;
    }
    client?.startAuction();
  };

  return (
    <div className={styles.lobbyContainer}>
      <div className={styles.scrim} />

      <div className={styles.content}>
        <div className={styles.lobbyHeader}>
          <div className={styles.roomInfo}>
            {onBackToLobby && (
              <button
                type="button"
                className={styles.copyBtn}
                onClick={onBackToLobby}
              >
                <IconPrev size={13} />
                <span>LEAVE</span>
              </button>
            )}
            <div className={styles.roomTitle}>TEAM SELECTION</div>
            <div className={styles.roomCodePill}>{roomCode}</div>
            <button type="button" className={styles.copyBtn} onClick={handleCopyCode}>
              {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
              <span>{copied ? 'COPIED' : 'COPY CODE'}</span>
            </button>
            <span className={`${styles.syncIndicator} ${isConnected ? styles.syncIndicatorOnline : ''}`}>
              <span className={`${styles.syncDot} ${isConnected ? styles.syncDotOnline : ''}`} />
              <span>{isConnected ? 'SYNCED' : 'OFFLINE'}</span>
            </span>
          </div>

          <div className={styles.roomMetaRight}>
            {roomState?.config && (
              <span className={`${styles.modePill} ${roomState.config.maxSquadSize <= 5 ? styles.modePillBlitz : ''}`}>
                {roomState.config.maxSquadSize <= 5 ? <IconBolt size={12} /> : <IconTrophy size={12} />}
                <span>
                  {roomState.config.maxSquadSize <= 5 ? 'FAST BLITZ' : 'STANDARD IPL'} (
                  {roomState.config.maxSquadSize}P · {roomState.config.maxOverseas} OS · {roomState.config.bidTimerSeconds}s)
                </span>
              </span>
            )}

            <div className={styles.purseGroup}>
              <span className={styles.purseLabel}>PURSE:</span>
              <span className={`${styles.purseVal} tabular-nums`}>
                ₹ {(roomState?.config?.startingPurseCr || startingPurseCr).toFixed(2)} CR
              </span>
            </div>
          </div>
        </div>

        {errorMessage && (
          <div className={styles.errorBanner} role="alert">
            {errorMessage}
          </div>
        )}

        <div className={styles.franchiseGrid}>
          {IPL_TEAMS.map((f) => {
            const ownerId = roomState?.teamAssignments?.[f.code];
            const isUserTeam = ownerId ? ownerId === user?.id : f.code === myTeamCode;
            const ownerParticipant = ownerId && roomState?.participants ? roomState.participants[ownerId] : null;

            let ownerDisplay = 'Available Slot';
            let avatar = null;

            if (isUserTeam) {
              ownerDisplay = `${user?.global_name || user?.username || 'You'} (You)`;
              avatar = user?.avatar
                ? (user.avatar.startsWith('http')
                    ? user.avatar
                    : `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=32`)
                : null;
            } else if (ownerParticipant) {
              ownerDisplay = ownerParticipant.username;
              avatar = ownerParticipant.avatarUrl || null;
            }

            const isReady = ownerParticipant?.isReady ?? isUserTeam;

            return (
              <button
                type="button"
                key={f.code}
                className={`${styles.franchiseCard} ${isUserTeam ? styles.franchiseSelected : ''}`}
                onClick={() => handleSelectTeam(f.code)}
                style={{ '--team-accent': f.color } as React.CSSProperties}
              >
                <div className={styles.franchiseAccentBar} aria-hidden="true" />
                <div className={styles.cardTop}>
                  <div className={styles.teamBadge} style={{ background: f.color }}>
                    {f.code}
                  </div>
                  <span
                    className={`${styles.readyBadge} ${
                      ownerId ? (isReady ? styles.readyOn : styles.readyOff) : styles.readyOff
                    }`}
                  >
                    {ownerId ? (isReady ? 'READY' : 'WAITING') : 'OPEN'}
                  </span>
                </div>

                <div className={styles.teamFullName}>{f.name}</div>

                <div className={styles.ownerRow}>
                  {avatar ? (
                    <img
                      src={avatar}
                      alt={ownerDisplay}
                      className={styles.ownerAvatar}
                    />
                  ) : (
                    <span className={styles.ownerPlaceholderIcon}>
                      <IconUsers size={13} />
                    </span>
                  )}
                  <span className={styles.ownerNameText}>{ownerDisplay}</span>
                </div>
              </button>
            );
          })}
        </div>

        <div className={styles.bottomActionRow}>
          {isAuctionInProgress ? (
            <button
              type="button"
              className={`${styles.launchBtn} ${styles.launchBtnResume}`}
              onClick={onEnterAuction}
            >
              <span>
                {isSpectator ? 'SPECTATE LIVE AUCTION' : 'RETURN TO LIVE AUCTION'} (LOT #{roomState?.currentLot?.lotNumber || 1})
              </span>
              <IconArrowRight size={16} />
            </button>
          ) : isHost ? (
            <button
              type="button"
              className={styles.launchBtn}
              onClick={handleStartAuction}
              disabled={!isConnected || claimedCount < 1}
              title={claimedCount < 1 ? 'Claim at least 1 franchise before starting' : 'Start live multiplayer auction'}
            >
              <span>{claimedCount < 1 ? 'CLAIM AT LEAST 1 TEAM TO START' : 'START AUCTION'}</span>
              <IconArrowRight size={16} />
            </button>
          ) : (
            <button
              type="button"
              className={styles.launchBtn}
              disabled
              title="Only the room host can start the auction"
            >
              <span>WAITING FOR HOST TO START...</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
