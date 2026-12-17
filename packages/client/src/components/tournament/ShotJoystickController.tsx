import React, { useEffect } from 'react';
import { BattingTactic, Player } from '@ipl-mock-auction/shared';
import styles from './TournamentUI.module.css';
import { BATTING_TACTICS_META } from './tournamentFormatters';

interface ShotJoystickControllerProps {
  battingTeamCode: string;
  selectedTactic: BattingTactic;
  onSelectTactic: (tactic: BattingTactic) => void;
  disabled?: boolean;
  disabledReason?: string | null;
  needsLastBallBatter?: boolean;
  unusedBatterIds?: string[];
  selectedNextBatterId?: string;
  onSelectNextBatter?: (id: string) => void;
  resolvePlayer?: (id: string) => Player | null;
}

const KEY_TO_TACTIC: Record<string, BattingTactic> = {
  l: 'Loft',
  d: 'Drive',
  s: 'Slog',
  b: 'Defend',
};

const STICK_POSE: Record<BattingTactic, string> = {
  Loft: styles.stickUp,
  Drive: styles.stickLeft,
  Slog: styles.stickRight,
  Defend: styles.stickDown,
};

export const ShotJoystickController: React.FC<ShotJoystickControllerProps> = ({
  battingTeamCode,
  selectedTactic,
  onSelectTactic,
  disabled = false,
  disabledReason,
  needsLastBallBatter = false,
  unusedBatterIds = [],
  selectedNextBatterId = '',
  onSelectNextBatter,
  resolvePlayer,
}) => {
  // Keyboard shortcuts: L = Loft, D = Drive, S = Slog, B = Defend
  useEffect(() => {
    if (disabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const tactic = KEY_TO_TACTIC[e.key.toLowerCase()];
      if (tactic) {
        e.preventDefault();
        onSelectTactic(tactic);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [disabled, onSelectTactic]);

  const activeMeta =
    BATTING_TACTICS_META.find((t) => t.id === selectedTactic) ?? BATTING_TACTICS_META[0];

  return (
    <section className={styles.compactControlBox} aria-label="Batting shot joystick controller">
      <div className={styles.ctrlTopBar}>
        <span className={styles.ctrlTitle}>SHOT CONTROLLER ({battingTeamCode})</span>
        <span className={styles.ctrlKeysHint}>KEYS: L · D · S · B</span>
      </div>

      {needsLastBallBatter && unusedBatterIds.length > 0 && onSelectNextBatter && (
        <div className={styles.lastBallBatterBar}>
          <label htmlFor="last-ball-batter-select" className={styles.lastBallLabel}>
            NEXT BATTER (LAST-BALL WKT):
          </label>
          <select
            id="last-ball-batter-select"
            className={styles.lastBallSelect}
            value={selectedNextBatterId}
            disabled={disabled}
            onChange={(e) => onSelectNextBatter(e.target.value)}
          >
            {unusedBatterIds.map((pid) => {
              const p = resolvePlayer?.(pid);
              return (
                <option key={pid} value={pid}>
                  {p ? `${p.name} (BAT ${p.auction.battingRating})` : pid}
                </option>
              );
            })}
          </select>
        </div>
      )}

      <div className={styles.ctrlChassis}>
        <div className={styles.ctrlJoystickBody}>
          {/* Left Analog Aim Stick */}
          <div className={styles.stickZone} aria-hidden="true">
            <div className={styles.stickWell}>
              <span
                className={`${styles.stickDir} ${styles.stickN} ${
                  selectedTactic === 'Loft' ? styles.stickDirActive : ''
                }`}
              >
                L
              </span>
              <span
                className={`${styles.stickDir} ${styles.stickW} ${
                  selectedTactic === 'Drive' ? styles.stickDirActive : ''
                }`}
              >
                D
              </span>
              <span
                className={`${styles.stickDir} ${styles.stickE} ${
                  selectedTactic === 'Slog' ? styles.stickDirActive : ''
                }`}
              >
                S
              </span>
              <span
                className={`${styles.stickDir} ${styles.stickS} ${
                  selectedTactic === 'Defend' ? styles.stickDirActive : ''
                }`}
              >
                B
              </span>
              <div className={`${styles.stickCap} ${STICK_POSE[selectedTactic]}`}>
                <div className={styles.stickCapRing} />
              </div>
            </div>
          </div>

          {/* Right 4-Button Diamond Pad */}
          <div className={styles.diamondPad} role="radiogroup" aria-label="Batting shot tactics">
            {BATTING_TACTICS_META.map((item) => {
              const active = selectedTactic === item.id;
              const posClass =
                item.id === 'Loft'
                  ? styles.gpTop
                  : item.id === 'Drive'
                  ? styles.gpLeft
                  : item.id === 'Slog'
                  ? styles.gpRight
                  : styles.gpBottom;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={disabled}
                  onClick={() => onSelectTactic(item.id)}
                  className={`${styles.gpBtn} ${posClass} ${active ? styles.gpBtnActive : ''}`}
                >
                  <span className={styles.gpKey}>{item.keyChar}</span>
                  <span className={styles.gpLbl}>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className={styles.ctrlReadout}>
          <span className={styles.ctrlSelPill}>
            {activeMeta.keyChar} · {activeMeta.label}
          </span>
          <span className={styles.ctrlSelDesc}>
            {disabled && disabledReason ? disabledReason : activeMeta.hint}
          </span>
        </div>
      </div>
    </section>
  );
};
