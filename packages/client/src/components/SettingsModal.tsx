import React, { useEffect } from 'react';
import styles from './SettingsModal.module.css';
import { useAudio } from '../utils/useAudio';
import {
  IconArrowRight,
  IconClose,
  IconInfo,
  IconVolumeMute,
  IconVolumeOn,
} from './icons/BidIcons';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({ isOpen, onClose }) => {
  const { volume, isMuted, isPlaying, setVolume, setMuted, toggleMute } = useAudio();

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const currentPercent = Math.round(volume * 100);

  const presets = [
    { label: 'MUTE', value: 0 },
    { label: '25%', value: 0.25 },
    { label: '50%', value: 0.5 },
    { label: '75%', value: 0.75 },
    { label: '100%', value: 1.0 },
  ];

  const handleSliderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    setVolume(val);
    if (isMuted && val > 0) {
      setMuted(false);
    }
  };

  const handlePresetClick = (presetVal: number) => {
    if (presetVal === 0) {
      setMuted(true);
    } else {
      if (isMuted) setMuted(false);
      setVolume(presetVal);
    }
  };

  return (
    <div className={styles.modalBackdrop} onClick={onClose}>
      <div
        className={styles.modalBox}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
      >
        {/* Header */}
        <div className={styles.modalHeader}>
          <div className={styles.modalTitleGroup}>
            <span className={styles.modalBadge}>ACTIVITY SETTINGS</span>
            <h3 id="settings-title" className={styles.modalTitle}>
              AUDIO & BROADCAST
            </h3>
          </div>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={onClose}
            aria-label="Close settings"
          >
            <IconClose size={16} />
          </button>
        </div>

        {/* Music Settings Section */}
        <div className={styles.sectionCard}>
          <div className={styles.trackHeader}>
            <div className={styles.trackInfo}>
              <div className={styles.trackIcon}>
                <IconVolumeOn size={20} />
              </div>
              <div>
                <div className={styles.trackName}>IPL Championship Theme</div>
                <div className={styles.trackSub}>Lobby &amp; Pre-Auction Broadcast</div>
              </div>
            </div>
            <div>
              {isMuted ? (
                <span className={`${styles.statusPill} ${styles.statusMuted}`}>MUTED</span>
              ) : isPlaying ? (
                <span className={`${styles.statusPill} ${styles.statusPlaying}`}>
                  <span className={styles.playingDot} />
                  <span>PLAYING</span>
                </span>
              ) : (
                <span className={`${styles.statusPill} ${styles.statusMuted}`}>STANDBY</span>
              )}
            </div>
          </div>

          {/* Volume Slider & Controls */}
          <div className={styles.volumeRow}>
            <div className={styles.volumeLabelGroup}>
              <span className={styles.volumeLabel}>MUSIC VOLUME</span>
              <span className={`${styles.volumeValue} tabular-nums`}>
                {isMuted ? 'MUTED' : `${currentPercent}%`}
              </span>
            </div>

            <div className={styles.sliderContainer}>
              <button
                type="button"
                className={`${styles.sliderIconBtn} ${isMuted ? styles.sliderIconBtnActive : ''}`}
                onClick={toggleMute}
                title={isMuted ? 'Unmute music' : 'Mute music'}
                aria-label={isMuted ? 'Unmute music' : 'Mute music'}
              >
                {isMuted || volume === 0 ? <IconVolumeMute size={18} /> : <IconVolumeOn size={18} />}
              </button>

              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={isMuted ? 0 : volume}
                onChange={handleSliderChange}
                className={styles.slider}
                aria-label="Music volume slider"
              />
            </div>

            {/* Preset Buttons */}
            <div className={styles.presetsRow}>
              {presets.map((preset) => {
                const isActive = preset.value === 0
                  ? isMuted || volume === 0
                  : !isMuted && Math.abs(volume - preset.value) < 0.05;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    className={`${styles.presetBtn} ${isActive ? styles.presetBtnActive : ''}`}
                    onClick={() => handlePresetClick(preset.value)}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Broadcast Behavior Info */}
          <div className={styles.hintBox}>
            <span className={styles.hintIcon}><IconInfo size={15} /></span>
            <span>
              Background theme plays across lobby and squad preparation. It automatically fades away to complete silence when the live bidding auction starts.
            </span>
          </div>
        </div>

        {/* Footer Actions */}
        <div className={styles.modalActions}>
          <button type="button" className={styles.confirmBtn} onClick={onClose}>
            <span>DONE</span>
            <IconArrowRight size={14} />
          </button>
        </div>
      </div>
    </div>
  );
};
