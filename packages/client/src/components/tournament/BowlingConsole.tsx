import React, { useEffect, useRef, useState } from 'react';
import {
  BowlingPlacement,
  MatchInningsPublicState,
  Player,
  toSimPlayer,
} from '@ipl-mock-auction/shared';
import styles from './TournamentUI.module.css';
import {
  BOWLING_PLANS_META,
  formatBowlerFiguresShort,
  formatOversLeft,
  formatPlayerRoleStyle,
  getBowlerDisabledReason,
} from './tournamentFormatters';
import { IconChevronDown, IconChevronUp } from '../icons/BidIcons';

interface BowlingConsoleProps {
  innings: MatchInningsPublicState;
  xiPlayers: Player[];
  selectedBowlerId: string;
  onSelectBowler: (id: string) => void;
  selectedPlacement: BowlingPlacement;
  onSelectPlacement: (placement: BowlingPlacement) => void;
  disabled?: boolean;
  disabledReason?: string | null;
}

const KEY_TO_PLAN: Record<string, BowlingPlacement> = {
  a: 'Attacking',
  b: 'Balanced',
  c: 'Defending',
};

// Fielder dot coordinates inside 120x120 radar SVG per formation
const RADAR_FIELDERS: Record<BowlingPlacement, { inner: Array<[number, number]>; outer: Array<[number, number]> }> = {
  Attacking: {
    inner: [
      [50, 34],
      [60, 32],
      [70, 34],
      [40, 48],
      [80, 48],
      [44, 68],
      [76, 68],
    ],
    outer: [
      [26, 28],
      [94, 28],
    ],
  },
  Balanced: {
    inner: [
      [44, 44],
      [76, 44],
      [38, 70],
      [82, 70],
    ],
    outer: [
      [60, 18],
      [22, 42],
      [98, 42],
      [28, 92],
      [92, 92],
    ],
  },
  Defending: {
    inner: [
      [46, 50],
      [74, 50],
      [46, 72],
      [74, 72],
    ],
    outer: [
      [34, 18],
      [86, 18],
      [16, 54],
      [104, 54],
      [32, 96],
      [88, 96],
    ],
  },
};

export const BowlingConsole: React.FC<BowlingConsoleProps> = ({
  innings,
  xiPlayers,
  selectedBowlerId,
  onSelectBowler,
  selectedPlacement,
  onSelectPlacement,
  disabled = false,
  disabledReason,
}) => {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  // Keyboard shortcuts: A = Attack, B = Balanced, C = Contain
  useEffect(() => {
    if (disabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape' && dropdownOpen) {
        setDropdownOpen(false);
        return;
      }
      const plan = KEY_TO_PLAN[e.key.toLowerCase()];
      if (plan) {
        e.preventDefault();
        onSelectPlacement(plan);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [disabled, dropdownOpen, onSelectPlacement]);

  const sortedPlayers = [...xiPlayers].sort((a, b) => {
    const da = getBowlerDisabledReason(a, innings) ? 1 : 0;
    const db = getBowlerDisabledReason(b, innings) ? 1 : 0;
    if (da !== db) return da - db;
    const ca = toSimPlayer(a).attrs.canBowl ? 0 : 1;
    const cb = toSimPlayer(b).attrs.canBowl ? 0 : 1;
    if (ca !== cb) return ca - cb;
    return b.auction.bowlingRating - a.auction.bowlingRating;
  });

  const selectedPlayer =
    sortedPlayers.find((p) => p.id === selectedBowlerId) ??
    sortedPlayers.find((p) => !getBowlerDisabledReason(p, innings)) ??
    sortedPlayers[0];

  const selectedStats = selectedPlayer ? innings.bowlers?.[selectedPlayer.id] : undefined;
  const selectedQuota = selectedPlayer
    ? formatOversLeft(selectedStats?.legalBalls ?? 0, innings.maxBowlerOvers)
    : `0.0/${innings.maxBowlerOvers} ov left`;
  const selectedFigs = formatBowlerFiguresShort(selectedStats);
  const fieldDots = RADAR_FIELDERS[selectedPlacement];

  return (
    <section
      ref={wrapRef}
      className={`${styles.compactControlBox} ${dropdownOpen ? styles.compactControlBoxOpen : ''}`}
      aria-label="Bowling selection and field formation radar"
    >
      <div className={styles.ctrlTopBar}>
        <span className={styles.ctrlTitle}>
          BOWLER &amp; FIELD ({innings.bowlingTeamCode})
        </span>
        <span className={styles.ctrlKeysHint}>KEYS: A · B · C</span>
      </div>

      {/* Clean Bowler Dropdown */}
      <div className={`${styles.bowlerDdWrap} ${dropdownOpen ? styles.bowlerDdWrapOpen : ''}`}>
        <button
          type="button"
          className={styles.bowlerDdTrigger}
          aria-expanded={dropdownOpen}
          disabled={disabled}
          onClick={() => setDropdownOpen((v) => !v)}
        >
          <div className={styles.ddTrigLeft}>
            <span className={styles.ddTrigName}>
              {selectedPlayer ? selectedPlayer.name : 'Choose Bowler'}
            </span>
            {selectedPlayer && (
              <span className={`${styles.ddTrigSub} tabular-nums`}>
                {formatPlayerRoleStyle(selectedPlayer)} · <strong>{selectedQuota}</strong> ·{' '}
                {selectedFigs} · OVR {selectedPlayer.auction.overallRating}
              </span>
            )}
          </div>
          <span className={styles.ddCaret}>
            {dropdownOpen ? <IconChevronUp size={16} /> : <IconChevronDown size={16} />}
          </span>
        </button>

        {dropdownOpen && (
          <div className={styles.bowlerDdMenu} role="listbox" aria-label="Bowler options">
            {sortedPlayers.map((p) => {
              const reason = getBowlerDisabledReason(p, innings);
              const isDisabled = Boolean(reason);
              const isActive = p.id === selectedBowlerId && !isDisabled;
              const st = innings.bowlers?.[p.id];
              const sim = toSimPlayer(p);
              const quotaText = sim.attrs.canBowl
                ? formatOversLeft(st?.legalBalls ?? 0, innings.maxBowlerOvers)
                : `0.0/${innings.maxBowlerOvers} ov left`;
              const figText = sim.attrs.canBowl ? formatBowlerFiguresShort(st) : 'Not a bowler';

              return (
                <button
                  key={p.id}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  disabled={isDisabled || disabled}
                  className={`${styles.ddOption} ${isActive ? styles.ddOptionActive : ''} ${
                    isDisabled ? styles.ddOptionDisabled : ''
                  }`}
                  onClick={() => {
                    if (isDisabled || disabled) return;
                    onSelectBowler(p.id);
                    setDropdownOpen(false);
                  }}
                >
                  <div className={styles.ddOptMain}>
                    <div className={styles.ddOptTitleRow}>
                      <span className={styles.ddOptName}>{p.name}</span>
                      <span className={styles.ddOptRole}>{formatPlayerRoleStyle(p)}</span>
                    </div>
                    <div className={`${styles.ddOptDesc} tabular-nums`}>
                      <span className={styles.ddQuota}>{quotaText}</span>
                      <span>·</span>
                      <span className={styles.ddFigs}>{figText}</span>
                      <span>·</span>
                      <span>
                        OVR {p.auction.overallRating} · BOWL {p.auction.bowlingRating}
                      </span>
                    </div>
                    {reason && <div className={styles.ddOptDisabledMsg}>{reason}</div>}
                  </div>
                  {isActive && <span className={styles.ddActiveTag}>SELECTED</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Field Formation Radar (shown when dropdown is closed) */}
      {!dropdownOpen && (
        <div className={styles.radarChassis}>
          <div className={styles.radarLayout}>
            <svg className={styles.radarSvg} viewBox="0 0 120 120" aria-hidden="true">
              <circle
                cx="60"
                cy="60"
                r="55"
                fill="#0b2216"
                stroke="rgba(16,185,129,0.38)"
                strokeWidth="1.5"
              />
              <circle
                cx="60"
                cy="60"
                r="34"
                fill="none"
                stroke="rgba(255,255,255,0.2)"
                strokeDasharray="3 3"
              />
              <rect x="55" y="46" width="10" height="28" rx="2" fill="#c2a375" opacity="0.65" />
              {fieldDots.outer.map(([cx, cy], idx) => (
                <circle key={`o-${idx}`} cx={cx} cy={cy} r="3.4" fill="#f5c84b" />
              ))}
              {fieldDots.inner.map(([cx, cy], idx) => (
                <circle key={`i-${idx}`} cx={cx} cy={cy} r="3.4" fill="#00e5ff" />
              ))}
            </svg>

            <div className={styles.radarOptions} role="radiogroup" aria-label="Field formations">
              {BOWLING_PLANS_META.map((plan) => {
                const active = selectedPlacement === plan.id;
                const keyTone =
                  plan.keyChar === 'A'
                    ? styles.keyToneRed
                    : plan.keyChar === 'B'
                    ? styles.keyToneGold
                    : styles.keyToneCyan;
                return (
                  <button
                    key={plan.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={disabled}
                    onClick={() => onSelectPlacement(plan.id)}
                    className={`${styles.radarOpt} ${active ? styles.radarOptActive : ''}`}
                  >
                    <span className={`${styles.radarKey} ${keyTone}`}>{plan.keyChar}</span>
                    <div className={styles.radarOptText}>
                      <strong>{plan.label}</strong>
                      <span>{plan.hint}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
          {disabled && disabledReason && (
            <div className={styles.disabledInlineBanner}>{disabledReason}</div>
          )}
        </div>
      )}
    </section>
  );
};
