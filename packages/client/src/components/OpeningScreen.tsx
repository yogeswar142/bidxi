import React from 'react';
import styles from './OpeningScreen.module.css';
import { audioManager } from '../utils/audioManager';

interface OpeningScreenProps {
  statusText?: string;
}

export const OpeningScreen: React.FC<OpeningScreenProps> = ({
  statusText = 'SYNCHRONIZING EMBEDDED ACTIVITY...',
}) => {
  return (
    <div
      className={styles.overlay}
      onClick={() => audioManager.fadeIn(1500)}
    >
      <div className={styles.scrim} />
      <div className={styles.content}>
        <div className={styles.logoContainer}>
          <div className={styles.title}>
            <span>BID</span>
            <span className={styles.logoXi}>XI</span>
          </div>
          <div className={styles.tagline}>CRICKET AUCTION ARENA</div>
        </div>

        <div className={styles.progressBox}>
          <div className={styles.telemetryRow}>
            <span className={styles.telemetryLabel}>CONNECTING</span>
            <span className={styles.telemetryPercent}>READY</span>
          </div>
          <div className={styles.progressBarBg}>
            <div className={styles.progressBarFill} />
          </div>
          <div className={styles.statusMessage}>{statusText}</div>
        </div>
      </div>
    </div>
  );
};
