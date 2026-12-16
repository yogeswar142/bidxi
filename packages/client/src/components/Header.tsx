import React from 'react';
import styles from './Header.module.css';
import { AuthenticatedUser } from '../discord/sdk';
import { RoomState } from '@ipl-mock-auction/shared';
import { useAudio } from '../utils/useAudio';
import { IconExit, IconSettings, IconVolumeMute, IconVolumeOn } from './icons/BidIcons';

export type ActiveScreen = 'HOME' | 'WAR_ROOM' | 'AUCTION' | 'TOURNAMENT' | 'SQUAD_PITCH';

interface HeaderProps {
  user: AuthenticatedUser | null;
  isRunningInDiscord: boolean;
  channelName: string;
  activeScreen: ActiveScreen;
  onScreenChange: (screen: ActiveScreen) => void;
  isPracticeAuction?: boolean;
  onLeaveAuction?: () => void;
  isHost?: boolean;
  roomPhase?: RoomState['phase'];
  hasTournament?: boolean;
  isPastRoom?: boolean;
  onOpenHostSettings?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  user,
  isRunningInDiscord,
  channelName,
  activeScreen,
  onScreenChange,
  isPracticeAuction = false,
  onLeaveAuction,
  isHost = false,
  roomPhase,
  hasTournament = false,
  isPastRoom = false,
  onOpenHostSettings,
}) => {
  const { volume, isMuted, toggleMute } = useAudio();
  return (
    <header className={styles.header}>
      <button
        type="button"
        className={styles.brandGroup}
        onClick={() => onScreenChange('HOME')}
        title="Return to Command Center"
      >
        <div className={styles.logoText}>
          <span>BID</span>
          <span className={styles.logoXi}>XI</span>
        </div>
        <div className={styles.brandDivider} />
        <span className={styles.subBrand}>{channelName}</span>
      </button>

      {activeScreen !== 'HOME' && (
        isPracticeAuction ? (
          <div className={styles.practiceNavGroup}>
            <button
              type="button"
              className={styles.leaveAuctionBtn}
              onClick={onLeaveAuction || (() => onScreenChange('HOME'))}
              title="End practice auction and return to Home"
            >
              <IconExit size={15} className={styles.leaveBtnIcon} />
              <span className={styles.leaveBtnText}>LEAVE AUCTION</span>
            </button>
          </div>
        ) : (
          <nav className={styles.navTabs} aria-label="Auction sections">
            {!isPastRoom && (
              <button
                type="button"
                className={`${styles.navTab} ${activeScreen === 'WAR_ROOM' ? styles.navTabActive : ''}`}
                onClick={() => onScreenChange('WAR_ROOM')}
              >
                <span className={styles.tabFull}>TEAMS</span>
                <span className={styles.tabShort}>TEAMS</span>
              </button>
            )}
            {roomPhase !== 'LOBBY' && (
              <button
                type="button"
                className={`${styles.navTab} ${activeScreen === 'AUCTION' ? styles.navTabActive : ''}`}
                onClick={() => onScreenChange('AUCTION')}
              >
                <span className={styles.tabFull}>AUCTION</span>
                <span className={styles.tabShort}>AUCTION</span>
              </button>
            )}
            {(roomPhase === 'TOURNAMENT' || hasTournament) && (
              <button
                type="button"
                className={`${styles.navTab} ${activeScreen === 'TOURNAMENT' ? styles.navTabActive : ''}`}
                onClick={() => onScreenChange('TOURNAMENT')}
              >
                <span className={styles.tabFull}>MATCHES</span>
                <span className={styles.tabShort}>MATCH</span>
              </button>
            )}
            <button
              type="button"
              className={`${styles.navTab} ${activeScreen === 'SQUAD_PITCH' ? styles.navTabActive : ''}`}
              onClick={() => onScreenChange('SQUAD_PITCH')}
            >
              <span className={styles.tabFull}>SQUAD</span>
              <span className={styles.tabShort}>SQUAD</span>
            </button>
            {isHost && !isPastRoom && onOpenHostSettings && (
              <button
                type="button"
                className={`${styles.navTab} ${styles.hostSettingsTab}`}
                onClick={onOpenHostSettings}
                title="Host Auctioneer Settings: Timer & Next Set"
                aria-label="Host Auctioneer Settings"
              >
                <IconSettings size={14} className={styles.hostGearIcon} />
                <span className={styles.tabFull}>SETTINGS</span>
              </button>
            )}
          </nav>
        )
      )}

      <div className={styles.userGroup}>
        <button
          type="button"
          className={styles.audioBtn}
          onClick={toggleMute}
          title={isMuted ? 'Unmute music' : `BGM Volume: ${Math.round(volume * 100)}% (Click to mute)`}
          aria-label={isMuted ? 'Unmute music' : 'Mute music'}
        >
          {isMuted || volume === 0 ? <IconVolumeMute size={16} /> : <IconVolumeOn size={16} />}
        </button>

        <div className={styles.modeBadge}>
          <span className={`${styles.statusDot} animate-pulse-live`} />
          <span className={styles.modeBadgeText}>{isRunningInDiscord ? 'DISCORD' : 'PREVIEW'}</span>
        </div>

        <div className={styles.userCard}>
          {user?.avatar ? (
            <img
              src={
                user.avatar.startsWith('http')
                  ? user.avatar
                  : `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=64`
              }
              alt="Avatar"
              className={styles.avatar}
            />
          ) : (
            <div className={styles.avatarPlaceholder}>
              {(user?.global_name || user?.username || 'U')[0].toUpperCase()}
            </div>
          )}
          <div className={styles.userInfo}>
            <div className={styles.userName}>{user?.global_name || user?.username || 'Owner'}</div>
            <div className={styles.userTag}>
              {user?.handle ? `@${user.handle}` : user?.accountType === 'guest' ? 'GUEST PASS' : `@${user?.username || 'bidxi'}`}
            </div>
          </div>
        </div>
      </div>
    </header>
  );
};
