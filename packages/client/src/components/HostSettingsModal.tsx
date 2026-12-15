import React, { useState } from 'react';
import styles from './HostSettingsModal.module.css';
import { Player, AuctionSetDefinition, AUCTION_SET_ORDER, AUCTION_SET_MAP } from '@ipl-mock-auction/shared';
import {
  IconArrowRight,
  IconBolt,
  IconCheck,
  IconClock,
  IconClose,
  IconStadium,
} from './icons/BidIcons';

interface HostSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentTimerSec: number;
  onUpdateTimer: (newSeconds: number) => void;
  currentLotSet?: string | null;
  queuedNextSet?: string | null;
  upcomingSets?: string[];
  remainingSetCounts?: Record<string, number>;
  roomPhase?: 'LOBBY' | 'AUCTION' | 'COMPLETED';
  onSelectNextSet: (setCode: string) => void;
  currentLotIndex?: number;
  auctionLots?: Player[];
}

export const HostSettingsModal: React.FC<HostSettingsModalProps> = ({
  isOpen,
  onClose,
  currentTimerSec,
  onUpdateTimer,
  currentLotSet,
  queuedNextSet,
  upcomingSets,
  remainingSetCounts: authoritativeRemainingCounts,
  roomPhase,
  onSelectNextSet,
  currentLotIndex = 0,
  auctionLots = [],
}) => {
  const [timerToast, setTimerToast] = useState<string | null>(null);
  const [setToast, setSetToast] = useState<string | null>(null);

  if (!isOpen) return null;

  // Active ongoing set (from the current lot)
  const ongoingSetCode = currentLotSet || (roomPhase !== 'LOBBY' ? auctionLots[currentLotIndex]?.auctionSet : null) || null;

  // 1. Calculate remaining players per set (preferring authoritative server counts)
  const fallbackSetCounts: Record<string, number> = {};
  if (!authoritativeRemainingCounts && auctionLots.length > 0) {
    for (const p of auctionLots.slice(currentLotIndex + 1)) {
      const code = p.auctionSet || 'ACCEL';
      fallbackSetCounts[code] = (fallbackSetCounts[code] || 0) + 1;
    }
  }
  const remainingSetCounts = authoritativeRemainingCounts || fallbackSetCounts;

  // 2. Filter available sets: unstarted & unfinished ONLY, excluding the ongoing set!
  // If the server provides authoritative upcomingSets, use that; otherwise fallback to remaining counts
  const eligibleSets = upcomingSets && upcomingSets.length > 0
    ? upcomingSets
        .filter((code) => code !== ongoingSetCode)
        .map((code) => AUCTION_SET_MAP[code])
        .filter((def): def is AuctionSetDefinition => Boolean(def))
    : AUCTION_SET_ORDER.filter((setDef) => {
        if (ongoingSetCode && setDef.code === ongoingSetCode) {
          return false;
        }
        const count = remainingSetCounts[setDef.code] || 0;
        return count > 0;
      });

  const handleTimerClick = (sec: number) => {
    onUpdateTimer(sec);
    setTimerToast(`Timer set to ${sec}s for upcoming lots`);
    setTimeout(() => setTimerToast(null), 3000);
  };

  const handleSetSelect = (setCode: string) => {
    onSelectNextSet(setCode);
    const setName = AUCTION_SET_MAP[setCode]?.name || setCode;
    setSetToast(`Set ${setName} queued to enter next!`);
    setTimeout(() => setSetToast(null), 3500);
  };

  return (
    <div className={styles.modalOverlay} onClick={onClose} role="dialog" aria-modal="true">
      <div className={styles.modalCard} onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className={styles.cardHeader}>
          <div className={styles.headerTitleGroup}>
            <div className={styles.hostBadge}>HOST AUCTIONEER CONTROLS</div>
            <h2 className={styles.modalHeading}>AUCTION SETTINGS</h2>
          </div>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            title="Close Settings"
            aria-label="Close"
          >
            <IconClose size={16} />
          </button>
        </div>

        <div className={styles.cardBody}>
          {/* SECTION 1: COUNTDOWN TIMER */}
          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <div className={styles.sectionLabelGroup}>
                <span className={styles.sectionIcon}><IconClock size={15} /></span>
                <span className={styles.sectionTitle}>HAMMER COUNTDOWN TIMER</span>
              </div>
              <span className={`${styles.currentValBadge} tabular-nums`}>CURRENT: {currentTimerSec}s</span>
            </div>
            <p className={styles.sectionDesc}>
              Choose the bidding timer per lot. Changes take effect starting from the <strong>upcoming player lot</strong>.
            </p>

            <div className={styles.timerPillsGrid}>
              {[5, 10, 15, 20, 30].map((sec) => (
                <button
                  type="button"
                  key={sec}
                  className={`${styles.timerPill} ${
                    currentTimerSec === sec ? styles.timerPillActive : ''
                  }`}
                  onClick={() => handleTimerClick(sec)}
                >
                  <span className={`${styles.timerPillNum} tabular-nums`}>{sec}s</span>
                  <span className={styles.timerPillSub}>
                    {sec === 5 ? (
                      <span className={styles.pillSubInline}><IconBolt size={10} /> BLITZ</span>
                    ) : sec === 10 ? (
                      'FAST'
                    ) : sec === 15 ? (
                      'STANDARD'
                    ) : sec === 20 ? (
                      'RELAXED'
                    ) : (
                      'EXTENDED'
                    )}
                  </span>
                </button>
              ))}
            </div>

            {timerToast && (
              <div className={styles.feedbackToast}>
                <IconCheck size={13} />
                <span>{timerToast}</span>
              </div>
            )}
          </section>

          {/* SECTION 2: NEXT COMING SET / POOL SELECTION */}
          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <div className={styles.sectionLabelGroup}>
                <span className={styles.sectionIcon}><IconStadium size={15} /></span>
                <span className={styles.sectionTitle}>NEXT COMING SET / POOL</span>
              </div>
              {queuedNextSet ? (
                <span className={styles.queuedBadge}>
                  QUEUED: {AUCTION_SET_MAP[queuedNextSet]?.name || queuedNextSet}
                </span>
              ) : (
                <span className={styles.defaultSeqBadge}>DEFAULT IPL ORDER</span>
              )}
            </div>

            {ongoingSetCode && (
              <div className={styles.ongoingBanner}>
                <span className={styles.ongoingDot} />
                <span>
                  <strong>ACTIVE SET:</strong> {AUCTION_SET_MAP[ongoingSetCode]?.name || ongoingSetCode} ({ongoingSetCode}) · Currently On Stage
                </span>
              </div>
            )}

            <p className={styles.sectionDesc}>
              Select which unstarted/unfinished set will enter the auction stage immediately after the current set finishes:
            </p>

            {roomPhase === 'LOBBY' ? (
              <div className={styles.emptySetsNotice}>
                Next-set queue selection unlocks once the live auction starts.
              </div>
            ) : eligibleSets.length === 0 ? (
              <div className={styles.emptySetsNotice}>
                No remaining unstarted sets in this auction. Current sequence will conclude naturally.
              </div>
            ) : (
              <div className={styles.setsList}>
                {eligibleSets.map((def) => {
                  const remaining = remainingSetCounts[def.code] || 0;
                  const isQueued = queuedNextSet === def.code;

                  return (
                    <button
                      type="button"
                      key={def.code}
                      className={`${styles.setItem} ${isQueued ? styles.setItemQueued : ''}`}
                      onClick={() => handleSetSelect(def.code)}
                    >
                      <div className={styles.setItemLeft}>
                        <div className={styles.setCodeBadge}>{def.code}</div>
                        <div className={styles.setItemDetails}>
                          <div className={styles.setItemNameRow}>
                            <span className={styles.setName}>{def.name}</span>
                            <span className={styles.setTierBadge}>{def.tier}</span>
                          </div>
                          <span className={styles.setDesc}>{def.description}</span>
                        </div>
                      </div>

                      <div className={styles.setItemRight}>
                        <span className={`${styles.playerCountBadge} tabular-nums`}>{remaining} players</span>
                        <span className={`${styles.queueBtn} ${isQueued ? styles.queueBtnActive : ''}`}>
                          {isQueued ? (
                            <span className={styles.queueBtnInline}>QUEUED NEXT <IconCheck size={12} /></span>
                          ) : (
                            <span className={styles.queueBtnInline}>QUEUE NEXT <IconArrowRight size={12} /></span>
                          )}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {setToast && (
              <div className={styles.feedbackToast}>
                <IconCheck size={13} />
                <span>{setToast}</span>
              </div>
            )}
          </section>
        </div>

        {/* Footer */}
        <div className={styles.cardFooter}>
          <button type="button" className={styles.doneBtn} onClick={onClose}>
            <span>DONE</span>
            <IconArrowRight size={14} />
          </button>
        </div>
      </div>
    </div>
  );
};
