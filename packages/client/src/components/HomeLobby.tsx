import React, { useState } from 'react';
import styles from './HomeLobby.module.css';
import { AuthenticatedUser } from '../discord/sdk';
import {
  validateDisplayNameInput,
  validatePasswordInput,
  validateUsernameInput,
} from '@ipl-mock-auction/shared';
import { PastAuctionRecord } from '../utils/pastAuctions';
import { SettingsModal } from './SettingsModal';
import { useAudio } from '../utils/useAudio';
import {
  IconArrowRight,
  IconBolt,
  IconCheck,
  IconClose,
  IconCoins,
  IconCrown,
  IconExit,
  IconGavel,
  IconPlane,
  IconScroll,
  IconSettings,
  IconShield,
  IconStadium,
  IconTrophy,
  IconUsers,
  IconVolumeMute,
  IconVolumeOn,
} from './icons/BidIcons';

export interface ActiveMatchPrompt {
  roomCode: string;
  phase: 'LOBBY' | 'AUCTION' | 'TOURNAMENT' | 'COMPLETED';
}

export interface RoomConfigDraft {
  startingPurseCr: number;
  bidTimerSeconds: number;
  squadTarget: number;
  overseasLimit: number;
}

interface HomeLobbyProps {
  user: AuthenticatedUser | null;
  channelName: string;
  pastAuctions?: PastAuctionRecord[];
  activeMatch?: ActiveMatchPrompt | null;
  isWebMode?: boolean;
  onResumeRoom?: (roomCode: string, phase: ActiveMatchPrompt['phase']) => void;
  onUpgradeAccount?: (params: { username: string; password: string; displayName?: string }) => Promise<void>;
  onLogout?: () => void;
  onCreateRoom: (config: RoomConfigDraft) => void;
  onJoinRoom: (roomCode: string) => void;
  onDirectEnterAuction: () => void;
  onSelectPastAuction?: (auction: PastAuctionRecord) => void;
  onViewSampleSquad?: () => void;
}

export const HomeLobby: React.FC<HomeLobbyProps> = ({
  user,
  channelName: _channelName,
  pastAuctions = [],
  activeMatch = null,
  isWebMode = false,
  onResumeRoom,
  onUpgradeAccount,
  onLogout,
  onCreateRoom,
  onJoinRoom,
  onDirectEnterAuction,
  onSelectPastAuction,
  onViewSampleSquad,
}) => {
  const [activeModal, setActiveModal] = useState<'NONE' | 'CREATE' | 'JOIN' | 'HOW_TO_PLAY' | 'PAST_AUCTIONS' | 'SETTINGS' | 'UPGRADE'>('NONE');
  const [roomCodeInput, setRoomCodeInput] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [upgradeUsername, setUpgradeUsername] = useState('');
  const [upgradeDisplayName, setUpgradeDisplayName] = useState('');
  const [upgradePassword, setUpgradePassword] = useState('');
  const [upgradeError, setUpgradeError] = useState<string | null>(null);
  const [upgradeLoading, setUpgradeLoading] = useState(false);
  const { volume, isMuted } = useAudio();

  // Room creation settings with defaults matching IPL official/spec
  const [selectedPreset, setSelectedPreset] = useState<'STANDARD' | 'FAST'>('STANDARD');
  const [purseCr, setPurseCr] = useState<number>(100);
  const [timerSec, setTimerSec] = useState<number>(15);
  const [squadTarget, setSquadTarget] = useState<number>(18);
  const [overseasLimit, setOverseasLimit] = useState<number>(8);

  const applyPreset = (preset: 'STANDARD' | 'FAST') => {
    setSelectedPreset(preset);
    if (preset === 'FAST') {
      setPurseCr(60);
      setTimerSec(5);
      setSquadTarget(5);
      setOverseasLimit(2);
    } else {
      setPurseCr(100);
      setTimerSec(15);
      setSquadTarget(18);
      setOverseasLimit(8);
    }
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onCreateRoom({
      startingPurseCr: purseCr,
      bidTimerSeconds: timerSec,
      squadTarget,
      overseasLimit,
    });
  };

  const handleJoinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = roomCodeInput.trim().toUpperCase();
    if (!clean) {
      setJoinError('Please enter a valid 6-character room code.');
      return;
    }
    setJoinError(null);
    onJoinRoom(clean);
  };

  const userName = user?.global_name || user?.username || 'Guest Manager';
  const avatarUrl = user?.avatar
    ? (user.avatar.startsWith('http')
        ? user.avatar
        : `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=64`)
    : null;

  const handleUpgradeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUpgradeAccount || upgradeLoading) return;

    const uCheck = validateUsernameInput(upgradeUsername);
    if (!uCheck.ok) {
      setUpgradeError(uCheck.error);
      return;
    }
    const pCheck = validatePasswordInput(upgradePassword);
    if (!pCheck.ok) {
      setUpgradeError(pCheck.error);
      return;
    }
    if (upgradeDisplayName.trim().length > 0) {
      const dCheck = validateDisplayNameInput(upgradeDisplayName);
      if (!dCheck.ok) {
        setUpgradeError(dCheck.error);
        return;
      }
    }

    setUpgradeError(null);
    setUpgradeLoading(true);
    try {
      await onUpgradeAccount({
        username: uCheck.username,
        password: pCheck.password,
        displayName: upgradeDisplayName.trim() || undefined,
      });
      setActiveModal('NONE');
      setUpgradeUsername('');
      setUpgradePassword('');
      setUpgradeDisplayName('');
    } catch (err: any) {
      setUpgradeError(err?.message || 'Could not upgrade account.');
    } finally {
      setUpgradeLoading(false);
    }
  };

  return (
    <div className={styles.lobbyScreen}>
      <div className={styles.backgroundScrim} />
      <div className={styles.vignetteOverlay} />

      {/* Top Ticker */}
      <div className={styles.topBroadcastBar}>
        <div className={styles.liveIndicator}>
          <span className={styles.pulseDot} />
          <span className={styles.liveTag}>LIVE</span>
        </div>
        <div className={styles.broadcastTicker}>
          <span className={styles.tickerItem}>IPL MEGA AUCTION</span>
          <span className={styles.tickerDivider}>•</span>
          <span className={styles.tickerItem}>182 PLAYERS</span>
          <span className={`${styles.tickerDivider} ${styles.hideOnMobile}`}>•</span>
          <span className={`${styles.tickerItem} ${styles.hideOnMobile}`}>10 TEAMS</span>
          <span className={`${styles.tickerDivider} ${styles.hideOnMobile}`}>•</span>
          <span className={`${styles.tickerItem} ${styles.hideOnMobile}`}>PURSE: ₹100 CR</span>
        </div>
      </div>

      {/* Main Section */}
      <div className={styles.mainStage}>
        <div className={styles.sectionHeader}>
          <span className={styles.sectionSubtitle}>SELECT GAME MODE</span>
          <h1 className={styles.sectionTitle}>IPL AUCTION</h1>
        </div>

        {activeMatch && onResumeRoom && (
          <div className={styles.resumeBanner} role="region" aria-label="Active room resume">
            <div className={styles.resumeInfo}>
              <div className={styles.resumeTitle}>
                ACTIVE ROOM READY · {activeMatch.roomCode}
              </div>
              <div className={styles.resumeSub}>
                {activeMatch.phase === 'AUCTION'
                  ? 'Your live auction is still in progress. Rejoin your franchise seat.'
                  : 'Your room lobby is waiting for you to pick a team or start.'}
              </div>
            </div>
            <button
              type="button"
              className={styles.resumeActionBtn}
              onClick={() => onResumeRoom(activeMatch.roomCode, activeMatch.phase)}
            >
              <span>RESUME ROOM</span>
              <IconArrowRight size={15} />
            </button>
          </div>
        )}

        <div className={styles.hubGrid}>
          <div className={styles.cardsGrid}>
            {/* 1. Create Room */}
            <button
              type="button"
              className={`${styles.modeCard} ${styles.modeCardPrimary}`}
              onClick={() => setActiveModal('CREATE')}
            >
              <div className={styles.cardHeroArt}>
                <img
                  src="/assets/modes/mode-host.webp"
                  alt=""
                  className={styles.cardHeroImg}
                  loading="eager"
                />
                <div className={styles.cardHeroScrim} />
                <div className={styles.cardHeaderRibbon}>
                  <span className={styles.badgeGold}>HOST</span>
                </div>
              </div>

              <div className={styles.cardBody}>
                <div className={styles.cardTitleLine}>
                  <h2 className={styles.cardHeading}>CREATE ROOM</h2>
                </div>
                <p className={styles.cardDesc}>
                  Host a private auction with your friends in voice chat. Pick your rules, timer, and purse.
                </p>
                <div className={styles.cardFeatures}>
                  <span className={styles.featureLine}><IconCheck size={12} /> Custom Purse &amp; Timer</span>
                  <span className={styles.featureLine}><IconCheck size={12} /> Host Controls</span>
                </div>
              </div>
              <div className={styles.cardActionWrap}>
                <span className={styles.actionBtnPrimary}>
                  <span>CREATE ROOM</span>
                  <IconArrowRight size={14} className={styles.btnArrow} />
                </span>
              </div>
            </button>

            {/* 2. Join Room */}
            <button
              type="button"
              className={`${styles.modeCard} ${styles.modeCardSecondary}`}
              onClick={() => setActiveModal('JOIN')}
            >
              <div className={styles.cardHeroArt}>
                <img
                  src="/assets/modes/mode-join.webp"
                  alt=""
                  className={styles.cardHeroImg}
                  loading="eager"
                />
                <div className={styles.cardHeroScrim} />
                <div className={styles.cardHeaderRibbon}>
                  <span className={styles.badgeCyan}>JOIN</span>
                </div>
              </div>

              <div className={styles.cardBody}>
                <div className={styles.cardTitleLine}>
                  <h2 className={styles.cardHeading}>JOIN ROOM</h2>
                </div>
                <p className={styles.cardDesc}>
                  Enter the room code shared by your friend to join the lobby and pick your IPL team.
                </p>
                <div className={styles.cardFeatures}>
                  <span className={styles.featureLine}><IconCheck size={12} /> Fast Join</span>
                  <span className={styles.featureLine}><IconCheck size={12} /> Pick Any Open Team</span>
                </div>
              </div>
              <div className={styles.cardActionWrap}>
                <span className={styles.actionBtnCyan}>
                  <span>ENTER CODE</span>
                  <IconArrowRight size={14} className={styles.btnArrow} />
                </span>
              </div>
            </button>

            {/* 3. Practice Auction */}
            <button
              type="button"
              className={`${styles.modeCard} ${styles.modeCardTertiary}`}
              onClick={onDirectEnterAuction}
            >
              <div className={styles.cardHeroArt}>
                <img
                  src="/assets/modes/mode-practice.webp"
                  alt=""
                  className={styles.cardHeroImg}
                  loading="eager"
                />
                <div className={styles.cardHeroScrim} />
                <div className={styles.cardHeaderRibbon}>
                  <span className={styles.badgeAmber}>SOLO</span>
                </div>
              </div>

              <div className={styles.cardBody}>
                <div className={styles.cardTitleLine}>
                  <h2 className={styles.cardHeading}>PRACTICE AUCTION</h2>
                </div>
                <p className={styles.cardDesc}>
                  Test out bidding, player cards, and the auction hammer on your own right away.
                </p>
                <div className={styles.cardFeatures}>
                  <span className={styles.featureLine}><IconCheck size={12} /> Try Bidding Now</span>
                  <span className={styles.featureLine}><IconCheck size={12} /> Browse Player Cards</span>
                </div>
              </div>
              <div className={styles.cardActionWrap}>
                <span className={styles.actionBtnAmber}>
                  <span>START PRACTICE</span>
                  <IconArrowRight size={14} className={styles.btnArrow} />
                </span>
              </div>
            </button>
          </div>

          {/* Right Side: Team Owner Card & Quick Links */}
          <div className={styles.sideProfilePanel}>
            {/* Owner VIP Card */}
            <div className={styles.managerProfileCard}>
              <div className={styles.ownerPassTopBar}>
                <span className={styles.panelLabel}>
                  <IconCrown size={11} /> FRANCHISE CREDENTIAL
                </span>
                <div className={styles.ownerPassBadges}>
                  {pastAuctions.length > 0 && (
                    <span className={styles.ownerPassCount}>{pastAuctions.length} PAST</span>
                  )}
                  <span className={styles.profileTierBadge}>ONLINE</span>
                </div>
              </div>

              <div className={styles.profileBody}>
                <div className={styles.avatarWrap}>
                  {avatarUrl ? (
                    <img src={avatarUrl} alt={userName} className={styles.avatarImg} />
                  ) : (
                    <div className={styles.avatarPlaceholder}>{userName.charAt(0)}</div>
                  )}
                  <div className={styles.onlinePing} />
                </div>
                <div className={styles.profileMeta}>
                  <div className={styles.profileName} title={userName}>{userName}</div>
                  <div className={styles.profileSubtitleRow}>
                    <span className={styles.profileRole}>
                      {user?.accountType === 'guest'
                        ? 'GUEST PASS'
                        : user?.handle
                        ? `@${user.handle}`
                        : 'TEAM OWNER'}
                    </span>
                    <span className={styles.profileDot}>•</span>
                    <span className={styles.profileStatus}>Ready to bid</span>
                  </div>
                </div>
              </div>

              {isWebMode && (
                <div className={styles.profileActionsRow}>
                  {user?.accountType === 'guest' && onUpgradeAccount && (
                    <button
                      type="button"
                      className={styles.upgradeProfileBtn}
                      onClick={() => {
                        setUpgradeError(null);
                        setUpgradeDisplayName(user?.global_name || '');
                        setActiveModal('UPGRADE');
                      }}
                    >
                      <IconShield size={13} />
                      <span>SAVE AS ACCOUNT</span>
                    </button>
                  )}
                  {onLogout && (
                    <button
                      type="button"
                      className={styles.logoutProfileBtn}
                      onClick={onLogout}
                    >
                      <IconExit size={13} />
                      <span>LOG OUT</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Quick Nav */}
            <div className={styles.quickNavCard}>
              <div className={styles.quickNavHeader}>HELP &amp; TACTICS</div>
              
              <div className={styles.quickNavGrid}>
                <button
                  type="button"
                  className={styles.quickNavBtn}
                  onClick={() => setActiveModal('PAST_AUCTIONS')}
                >
                  <span className={styles.quickNavIcon}><IconStadium size={17} /></span>
                  <div className={styles.quickNavContent}>
                    <span className={styles.quickNavTitle}>PAST ROOMS</span>
                    <span className={styles.quickNavSub}>
                      {pastAuctions.length > 0
                        ? `${pastAuctions.length} room${pastAuctions.length > 1 ? 's' : ''} recorded`
                        : 'Inspect past squads'}
                    </span>
                  </div>
                  <span className={styles.quickNavArrow}><IconArrowRight size={13} /></span>
                </button>

                <button
                  type="button"
                  className={styles.quickNavBtn}
                  onClick={() => setActiveModal('HOW_TO_PLAY')}
                >
                  <span className={styles.quickNavIcon}><IconScroll size={17} /></span>
                  <div className={styles.quickNavContent}>
                    <span className={styles.quickNavTitle}>AUCTION RULES</span>
                    <span className={styles.quickNavSub}>Purse, timer &amp; limits</span>
                  </div>
                  <span className={styles.quickNavArrow}><IconArrowRight size={13} /></span>
                </button>

                <button
                  type="button"
                  className={styles.quickNavBtn}
                  onClick={() => setActiveModal('SETTINGS')}
                >
                  <span className={styles.quickNavIcon}><IconSettings size={17} /></span>
                  <div className={styles.quickNavContent}>
                    <span className={styles.quickNavTitle}>SETTINGS</span>
                    <span className={styles.quickNavSub}>
                      {isMuted ? (
                        <span className={styles.audioStatusInline}><IconVolumeMute size={11} /> Audio muted</span>
                      ) : (
                        <span className={styles.audioStatusInline}><IconVolumeOn size={11} /> Volume: {Math.round(volume * 100)}%</span>
                      )}
                    </span>
                  </div>
                  <span className={styles.quickNavArrow}><IconArrowRight size={13} /></span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* =========================================================================
          MODAL: CREATE ROOM CONFIGURATION
          ========================================================================= */}
      {activeModal === 'CREATE' && (
        <div className={styles.modalBackdrop} onClick={() => setActiveModal('NONE')}>
          <div className={styles.modalBox} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <div className={styles.modalTitleGroup}>
                <span className={styles.modalBadge}>HOST SETTINGS</span>
                <h3 className={styles.modalTitle}>CREATE AUCTION ROOM</h3>
              </div>
              <button type="button" className={styles.closeBtn} onClick={() => setActiveModal('NONE')} aria-label="Close">
                <IconClose size={16} />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className={styles.modalForm}>
              {/* Game Preset Mode Selector */}
              <div className={styles.formRow}>
                <label className={styles.formLabel}>
                  AUCTION FORMAT
                  <span className={styles.labelHint}>Choose standard IPL rules or fast blitz</span>
                </label>
                <div className={styles.presetToggleRow}>
                  <button
                    type="button"
                    className={`${styles.presetBtn} ${selectedPreset === 'STANDARD' ? styles.presetBtnActive : ''}`}
                    onClick={() => applyPreset('STANDARD')}
                  >
                    <span className={styles.presetTitle}><IconTrophy size={14} /> STANDARD IPL</span>
                    <span className={styles.presetSub}>18 Players · 8 OS · ₹100 Cr · 15s</span>
                  </button>
                  <button
                    type="button"
                    className={`${styles.presetBtn} ${styles.presetBtnFast} ${selectedPreset === 'FAST' ? styles.presetBtnFastActive : ''}`}
                    onClick={() => applyPreset('FAST')}
                  >
                    <span className={styles.presetTitle}><IconBolt size={14} /> FAST AUCTION</span>
                    <span className={styles.presetSub}>5 Players · 2 OS · ₹60 Cr · 5s</span>
                  </button>
                </div>
              </div>

              <div className={styles.formRow}>
                <label className={styles.formLabel}>
                  STARTING PURSE
                  <span className={styles.labelHint}>Total purse balance per franchise</span>
                </label>
                <div className={styles.pillSelector}>
                  {[60, 80, 100, 120].map((amt) => (
                    <button
                      type="button"
                      key={amt}
                      className={`${styles.pillBtn} ${purseCr === amt ? styles.pillBtnActive : ''}`}
                      onClick={() => {
                        setPurseCr(amt);
                        if (amt !== 60) setSelectedPreset('STANDARD');
                      }}
                    >
                      ₹{amt} Cr
                    </button>
                  ))}
                </div>
              </div>

              <div className={styles.formRow}>
                <label className={styles.formLabel}>
                  BID TIMER
                  <span className={styles.labelHint}>Hammer clock duration per lot</span>
                </label>
                <div className={styles.pillSelector}>
                  {[5, 10, 15, 20, 30].map((sec) => (
                    <button
                      type="button"
                      key={sec}
                      className={`${styles.pillBtn} ${timerSec === sec ? styles.pillBtnActive : ''}`}
                      onClick={() => {
                        setTimerSec(sec);
                        if (sec !== 5) setSelectedPreset('STANDARD');
                      }}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>
              </div>

              <div className={styles.formSplitGrid}>
                <div className={styles.formRow}>
                  <label className={styles.formLabel}>SQUAD TARGET</label>
                  <select
                    className={styles.formSelect}
                    value={squadTarget}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setSquadTarget(v);
                      if (v !== 5) setSelectedPreset('STANDARD');
                    }}
                  >
                    <option value={5}>5 Players (Fast Mode)</option>
                    <option value={11}>11 Players (Min XI)</option>
                    <option value={15}>15 Players (Quick)</option>
                    <option value={18}>18 Players (Standard)</option>
                    <option value={20}>20 Players</option>
                    <option value={25}>25 Players (Max)</option>
                  </select>
                </div>

                <div className={styles.formRow}>
                  <label className={styles.formLabel}>OVERSEAS LIMIT</label>
                  <select
                    className={styles.formSelect}
                    value={overseasLimit}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      setOverseasLimit(v);
                      if (v !== 2) setSelectedPreset('STANDARD');
                    }}
                  >
                    <option value={2}>2 Max (Fast Mode)</option>
                    <option value={4}>4 Max</option>
                    <option value={6}>6 Max</option>
                    <option value={8}>8 Max (IPL Standard)</option>
                  </select>
                </div>
              </div>

              <div className={styles.modalActions}>
                <button
                  type="button"
                  className={styles.modalCancelBtn}
                  onClick={() => setActiveModal('NONE')}
                >
                  CANCEL
                </button>
                <button type="submit" className={styles.modalConfirmBtn}>
                  CREATE ROOM <IconArrowRight size={14} />
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL: JOIN ROOM CODE
          ========================================================================= */}
      {activeModal === 'JOIN' && (
        <div className={styles.modalBackdrop} onClick={() => setActiveModal('NONE')}>
          <div className={styles.modalBox} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <div className={styles.modalTitleGroup}>
                <span className={styles.modalBadge}>ENTER LEAGUE</span>
                <h3 className={styles.modalTitle}>ENTER ROOM CODE</h3>
              </div>
              <button type="button" className={styles.closeBtn} onClick={() => setActiveModal('NONE')} aria-label="Close">
                <IconClose size={16} />
              </button>
            </div>

            <form onSubmit={handleJoinSubmit} className={styles.modalForm}>
              <p className={styles.modalExplain}>
                Paste the room code shared by your friend.
              </p>

              <div className={styles.codeEntryBox}>
                <input
                  type="text"
                  maxLength={12}
                  className={styles.codeInput}
                  placeholder="e.g. XI-4091"
                  value={roomCodeInput}
                  onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
                  autoFocus
                />
              </div>

              {joinError && <div className={styles.errorBanner}>{joinError}</div>}

              <div className={styles.modalActions}>
                <button
                  type="button"
                  className={styles.modalCancelBtn}
                  onClick={() => setActiveModal('NONE')}
                >
                  CANCEL
                </button>
                <button type="submit" className={styles.modalConfirmBtn}>
                  JOIN ROOM <IconArrowRight size={14} />
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL: HOW TO PLAY / RULES
          ========================================================================= */}
      {activeModal === 'HOW_TO_PLAY' && (
        <div className={styles.modalBackdrop} onClick={() => setActiveModal('NONE')}>
          <div className={`${styles.modalBox} ${styles.modalBoxWide}`} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <div className={styles.modalTitleGroup}>
                <span className={styles.modalBadge}>OFFICIAL RULEBOOK</span>
                <h3 className={styles.modalTitle}>TATA IPL MOCK AUCTION RULES</h3>
              </div>
              <button type="button" className={styles.closeBtn} onClick={() => setActiveModal('NONE')} aria-label="Close">
                <IconClose size={16} />
              </button>
            </div>

            <div className={styles.rulebookContent}>
              <div className={styles.ruleCard}>
                <div className={styles.ruleIcon}><IconCoins size={20} /></div>
                <div className={styles.ruleText}>
                  <h4>1. Purse & Minimum Spend</h4>
                  <p>
                    Every team starts with ₹100.00 Cr. You must reserve enough purse to fill your minimum squad requirement (at least 20L per vacant slot).
                  </p>
                </div>
              </div>

              <div className={styles.ruleCard}>
                <div className={styles.ruleIcon}><IconGavel size={20} /></div>
                <div className={styles.ruleText}>
                  <h4>2. Bid Increments & Hammer</h4>
                  <p>
                    Bids under ₹1 Cr increase in +₹5 Lakh / +₹10 Lakh steps; bids between ₹1-5 Cr in +₹20 Lakh; above ₹5 Cr in +₹25-50 Lakh steps.
                    Any bid in the final 5 seconds resets the hammer timer.
                  </p>
                </div>
              </div>

              <div className={styles.ruleCard}>
                <div className={styles.ruleIcon}><IconPlane size={20} /></div>
                <div className={styles.ruleText}>
                  <h4>3. Overseas Player Ceiling</h4>
                  <p>
                    Franchises can sign a maximum of 8 overseas cricketers. Any bid exceeding your remaining overseas slots will be automatically rejected.
                  </p>
                </div>
              </div>

              <div className={styles.ruleCard}>
                <div className={styles.ruleIcon}><IconTrophy size={20} /></div>
                <div className={styles.ruleText}>
                  <h4>4. Unsold Re-entries</h4>
                  <p>
                    Once all sets finish, if any franchise still has room below its max squad size, managers vote whether to re-run unsold players.
                  </p>
                </div>
              </div>
            </div>

            <div className={styles.modalActions}>
              <button
                type="button"
                className={styles.modalConfirmBtn}
                onClick={() => setActiveModal('NONE')}
              >
                GOT IT, LET&apos;S PLAY <IconArrowRight size={14} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL: PAST AUCTION ROOMS LIST
          ========================================================================= */}
      {activeModal === 'PAST_AUCTIONS' && (
        <div className={styles.modalBackdrop} onClick={() => setActiveModal('NONE')}>
          <div className={styles.pastAuctionsModal} onClick={(e) => e.stopPropagation()}>
            <div className={styles.modalHeader}>
              <div>
                <h3 className={styles.modalTitle}>PAST AUCTION ROOMS</h3>
                <p className={styles.modalSub}>
                  Select a room you played in to view your full signed squad, spent purse, and formation
                </p>
              </div>
              <button type="button" className={styles.closeBtn} onClick={() => setActiveModal('NONE')} aria-label="Close">
                <IconClose size={16} />
              </button>
            </div>

            <div className={styles.pastAuctionsList}>
              {pastAuctions.length === 0 ? (
                <div className={styles.pastAuctionsEmpty}>
                  <div style={{ marginBottom: '10px', color: 'var(--gold-bright)', display: 'flex', justifyContent: 'center' }}>
                    <IconStadium size={38} />
                  </div>
                  <h4 style={{ color: '#ffffff', margin: '0 0 6px 0', fontSize: '15px' }}>
                    No Past Auction Rooms Yet
                  </h4>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '12px', margin: '0 0 16px 0', lineHeight: 1.4 }}>
                    Rooms you join or host will automatically appear here once started, complete with your final signed roster and stats.
                  </p>
                  {onViewSampleSquad && (
                    <button
                      type="button"
                      className={styles.actionBtnAmber}
                      onClick={() => {
                        setActiveModal('NONE');
                        onViewSampleSquad();
                      }}
                    >
                      VIEW PRACTICE FORMATION (SAMPLE XI) <IconArrowRight size={14} />
                    </button>
                  )}
                </div>
              ) : (
                pastAuctions.map((rec) => {
                  const spentCr = (
                    rec.players.reduce((sum, p) => sum + p.priceLakhs, 0) / 100
                  ).toFixed(2);
                  const remainingCr = (rec.purseRemainingLakhs / 100).toFixed(2);
                  const dateStr = new Date(rec.timestamp).toLocaleDateString(undefined, {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  });

                  return (
                    <div
                      key={rec.roomCode}
                      className={styles.pastAuctionCard}
                      onClick={() => {
                        setActiveModal('NONE');
                        onSelectPastAuction?.(rec);
                      }}
                    >
                      <div className={styles.pastAuctionLeft}>
                        <div className={styles.pastTeamBadge}>{rec.teamCode}</div>
                        <div>
                          <div className={styles.pastRoomCode}>
                            <span>ROOM {rec.roomCode}</span>
                            <span className={styles.pastDateBadge}>{dateStr}</span>
                          </div>
                          <div className={styles.pastTeamName}>{rec.teamName}</div>
                          <div className={styles.pastStatsRow}>
                            <span className={`${styles.pastPlayersCount} tabular-nums`}><IconUsers size={13} /> <strong>{rec.players.length}</strong> Players</span>
                            <span>•</span>
                            <span className="tabular-nums">Spent: <strong>₹{spentCr} Cr</strong></span>
                            <span>•</span>
                            <span className="tabular-nums">Left: <strong>₹{remainingCr} Cr</strong></span>
                          </div>
                        </div>
                      </div>

                      <button type="button" className={styles.pastInspectBtn}>
                        INSPECT SQUAD <IconArrowRight size={13} />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {pastAuctions.length > 0 && (
              <div
                style={{
                  marginTop: '10px',
                  paddingTop: '8px',
                  borderTop: '1px solid var(--border-subtle)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                {onViewSampleSquad && (
                  <button
                    type="button"
                    className={styles.modalCancelBtn}
                    onClick={() => {
                      setActiveModal('NONE');
                      onViewSampleSquad();
                    }}
                    style={{ fontSize: '11px' }}
                  >
                    View Sample Practice XI <IconArrowRight size={12} />
                  </button>
                )}
                <button type="button" className={styles.modalCancelBtn} onClick={() => setActiveModal('NONE')}>
                  CLOSE
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL: UPGRADE GUEST TO FULL ACCOUNT
          ========================================================================= */}
      {activeModal === 'UPGRADE' && (
        <div className={styles.modalBackdrop} onClick={() => setActiveModal('NONE')}>
          <div className={styles.modalBox} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className={styles.modalHeader}>
              <div className={styles.modalTitleGroup}>
                <span className={styles.modalBadge}>ACCOUNT UPGRADE</span>
                <h3 className={styles.modalTitle}>PROTECT YOUR PROFILE</h3>
              </div>
              <button type="button" className={styles.closeBtn} onClick={() => setActiveModal('NONE')} aria-label="Close">
                <IconClose size={16} />
              </button>
            </div>

            <form onSubmit={handleUpgradeSubmit} className={styles.modalForm}>
              <p className={styles.modalExplain}>
                Lock in a permanent username and password. Your current room, franchise seat, and saved squads transfer seamlessly.
              </p>

              <div className={styles.formRow}>
                <label className={styles.formLabel} htmlFor="upgrade-username">
                  USERNAME
                  <span className={styles.labelHint}>3–24 characters (letters, numbers, _)</span>
                </label>
                <input
                  id="upgrade-username"
                  type="text"
                  maxLength={24}
                  className={styles.upgradeInput}
                  placeholder="e.g. royal_skipper"
                  value={upgradeUsername}
                  onChange={(e) => setUpgradeUsername(e.target.value)}
                  disabled={upgradeLoading}
                  required
                />
              </div>

              <div className={styles.formRow}>
                <label className={styles.formLabel} htmlFor="upgrade-display">
                  DISPLAY NAME
                  <span className={styles.labelHint}>Shown on the auction stage</span>
                </label>
                <input
                  id="upgrade-display"
                  type="text"
                  maxLength={32}
                  className={styles.upgradeInput}
                  placeholder="Display Name"
                  value={upgradeDisplayName}
                  onChange={(e) => setUpgradeDisplayName(e.target.value)}
                  disabled={upgradeLoading}
                />
              </div>

              <div className={styles.formRow}>
                <label className={styles.formLabel} htmlFor="upgrade-password">
                  PASSWORD
                  <span className={styles.labelHint}>8 characters minimum · 72 bytes max</span>
                </label>
                <input
                  id="upgrade-password"
                  type="password"
                  maxLength={72}
                  className={styles.upgradeInput}
                  placeholder="Choose a strong password"
                  value={upgradePassword}
                  onChange={(e) => setUpgradePassword(e.target.value)}
                  disabled={upgradeLoading}
                  required
                />
              </div>

              {upgradeError && <div className={styles.errorBanner} role="alert">{upgradeError}</div>}

              <div className={styles.modalActions}>
                <button
                  type="button"
                  className={styles.modalCancelBtn}
                  onClick={() => setActiveModal('NONE')}
                  disabled={upgradeLoading}
                >
                  CANCEL
                </button>
                <button type="submit" className={styles.modalConfirmBtn} disabled={upgradeLoading}>
                  <span>{upgradeLoading ? 'UPGRADING...' : 'CREATE ACCOUNT'}</span>
                  <IconArrowRight size={14} />
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL: AUDIO & ACTIVITY SETTINGS
          ========================================================================= */}
      <SettingsModal
        isOpen={activeModal === 'SETTINGS'}
        onClose={() => setActiveModal('NONE')}
      />
    </div>
  );
};
