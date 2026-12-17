import React from 'react';
import {
  BallEvent,
  MatchInningsPublicState,
  MatchPublicState,
  Player,
  toSimPlayer,
} from '@ipl-mock-auction/shared';
import styles from './TournamentUI.module.css';
import { TeamCrest } from './TeamCrest';
import {
  formatBallChip,
  formatBowlerFiguresLine,
  formatOversLeft,
  formatOversText,
  formatPitchLabel,
  formatPlayerRoleStyle,
} from './tournamentFormatters';

interface BroadcastScoreBugProps {
  match: MatchPublicState;
  innings: MatchInningsPublicState;
  dispRuns: number;
  dispWickets: number;
  dispLegalBalls: number;
  visibleBalls: BallEvent[];
  latestBall: BallEvent | null;
  totalRevealBatch: number;
  isRevealingOver: boolean;
  strikerPlayer: Player | null;
  nonStrikerPlayer: Player | null;
  bowlerPlayer: Player | null;
  strikerStats?: MatchInningsPublicState['batters'][string];
  nonStrikerStats?: MatchInningsPublicState['batters'][string];
  bowlerStats?: MatchInningsPublicState['bowlers'][string];
  isBattingCaptain: boolean;
  isBowlingCaptain: boolean;
  isLastOverBowler?: boolean;
  showDesktopOverLog?: boolean;
}

export const BroadcastScoreBug: React.FC<BroadcastScoreBugProps> = ({
  match,
  innings,
  dispRuns,
  dispWickets,
  dispLegalBalls,
  visibleBalls,
  latestBall,
  totalRevealBatch,
  isRevealingOver,
  strikerPlayer,
  nonStrikerPlayer,
  bowlerPlayer,
  strikerStats,
  nonStrikerStats,
  bowlerStats,
  isBattingCaptain,
  isBowlingCaptain,
  isLastOverBowler = false,
  showDesktopOverLog = true,
}) => {
  const runRate = dispLegalBalls > 0 ? ((dispRuns * 6) / dispLegalBalls).toFixed(2) : '0.00';
  const targetRuns = innings.target;
  const ballsRemaining = Math.max(0, innings.maxOvers * 6 - dispLegalBalls);
  const runsNeeded = targetRuns !== null ? Math.max(0, targetRuns - dispRuns) : null;
  const reqRunRate =
    runsNeeded !== null && ballsRemaining > 0
      ? ((runsNeeded * 6) / ballsRemaining).toFixed(2)
      : null;

  const matchingSummaries = match.overSummaries.filter(
    (ov) =>
      ov.innings === innings.inningsNumber &&
      Boolean(ov.isSuperOver) === Boolean(innings.isSuperOver)
  );
  const latestOverSummary =
    matchingSummaries.length > 0 ? matchingSummaries[matchingSummaries.length - 1] : null;

  const strikerSim = strikerPlayer ? toSimPlayer(strikerPlayer) : null;
  const nonStrikerSim = nonStrikerPlayer ? toSimPlayer(nonStrikerPlayer) : null;
  const bowlerSim = bowlerPlayer ? toSimPlayer(bowlerPlayer) : null;

  const renderEventStinger = () => {
    if (!latestBall) return null;
    if (latestBall.isWicket) {
      const dismissedStat = latestBall.dismissedBatterId
        ? innings.batters?.[latestBall.dismissedBatterId]
        : undefined;
      return (
        <div className={`${styles.eventStinger} ${styles.eventWicket}`} role="status">
          <div className={styles.stingerNum}>W</div>
          <div className={styles.stingerBody}>
            <div className={styles.stingerTitle}>
              WICKET! {(dismissedStat?.name || 'BATTER').toUpperCase()}
              {dismissedStat ? ` · ${dismissedStat.runs} (${dismissedStat.balls})` : ''}
            </div>
            <div className={styles.stingerSub}>
              {dismissedStat?.dismissalText ? `${dismissedStat.dismissalText} — ` : ''}
              {latestBall.commentary || 'Dismissed!'}
            </div>
          </div>
        </div>
      );
    }
    if (latestBall.isSix) {
      return (
        <div className={`${styles.eventStinger} ${styles.eventSix}`} role="status">
          <div className={styles.stingerNum}>6</div>
          <div className={styles.stingerBody}>
            <div className={styles.stingerTitle}>MAXIMUM · SIX RUNS!</div>
            <div className={styles.stingerSub}>{latestBall.commentary || 'Over the ropes for six!'}</div>
          </div>
        </div>
      );
    }
    if (latestBall.isBoundary) {
      return (
        <div className={`${styles.eventStinger} ${styles.eventFour}`} role="status">
          <div className={styles.stingerNum}>4</div>
          <div className={styles.stingerBody}>
            <div className={styles.stingerTitle}>BOUNDARY · FOUR RUNS!</div>
            <div className={styles.stingerSub}>{latestBall.commentary || 'Cracking boundary four!'}</div>
          </div>
        </div>
      );
    }
    return null;
  };

  const eventStinger = renderEventStinger();
  const recentOvers = [...matchingSummaries].reverse().slice(0, 6);

  return (
    <div className={styles.scorePriorityCol}>
      <section className={styles.scoreBug} aria-label="Broadcast live scoreboard">
        {/* Top Broadcast Score Row */}
        <div className={styles.bugTopRow}>
          <div className={styles.bugTeamScore}>
            <TeamCrest teamCode={innings.battingTeamCode} size={32} />
            <div className={styles.bugScoreMain}>
              <div className={styles.bugScoreDigitsRow}>
                <span className={styles.bugTeamCode}>{innings.battingTeamCode}</span>
                <span className={`${styles.bugDigits} tabular-nums`}>
                  {dispRuns}/{dispWickets}
                </span>
                <span className={`${styles.bugOvers} tabular-nums`}>
                  {formatOversText(dispLegalBalls)}/{innings.maxOvers}
                </span>
              </div>
              <div className={styles.bugMetaRow}>
                <span className={styles.bugInnTag}>
                  {innings.isSuperOver
                    ? `SUPER OVER ${innings.inningsNumber}`
                    : innings.inningsNumber === 1
                    ? '1ST INNINGS'
                    : '2ND INNINGS'}
                </span>
                <span className={styles.bugCondTag}>
                  {formatPitchLabel(match.pitch)}
                  {match.dewSecondInnings && innings.inningsNumber === 2 ? ' · DEW' : ''}
                  {dispLegalBalls === 0 && match.tossWinnerCode && match.tossDecision
                    ? ` · ${match.tossWinnerCode} ${match.tossDecision}`
                    : ''}
                </span>
                <span className={`${styles.bugCrr} tabular-nums`}>CRR {runRate}</span>
              </div>
            </div>
          </div>

          <div className={styles.bugRightColumn}>
            {runsNeeded !== null ? (
              <div className={`${styles.bugTargetPill} tabular-nums`}>
                NEED {runsNeeded} ({ballsRemaining}B){reqRunRate ? ` · RRR ${reqRunRate}` : ''}
              </div>
            ) : (
              <div className={styles.bugBowlPill}>
                <TeamCrest teamCode={innings.bowlingTeamCode} size={18} />
                <span>VS {innings.bowlingTeamCode}</span>
              </div>
            )}

            {match.turnState === 'OVER_LOCK' && (
              <div className={styles.lockPairPills}>
                <span
                  className={`${styles.miniLockChip} ${
                    match.battingLocked ? styles.miniLockDone : ''
                  }`}
                >
                  {innings.battingTeamCode} {match.battingLocked ? 'LOCKED' : isBattingCaptain ? 'YOU' : 'WAIT'}
                </span>
                <span
                  className={`${styles.miniLockChip} ${
                    match.bowlingLocked ? styles.miniLockDone : ''
                  }`}
                >
                  {innings.bowlingTeamCode} {match.bowlingLocked ? 'LOCKED' : isBowlingCaptain ? 'YOU' : 'WAIT'}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Crease & Bowler Live Player Cards */}
        <div className={styles.creaseCardsGrid}>
          <div className={`${styles.creasePlayerCard} ${styles.creaseStrikerCard}`}>
            <div className={styles.cpcTop}>
              <span className={styles.cpcName}>
                {strikerPlayer?.name || strikerStats?.name || 'Waiting Batter'}
                {strikerPlayer || strikerStats ? '*' : ''}
              </span>
              <span className={`${styles.cpcScore} tabular-nums`}>
                {strikerStats ? `${strikerStats.runs} (${strikerStats.balls})` : '0 (0)'}
              </span>
            </div>
            <div className={`${styles.cpcSub} tabular-nums`}>
              <span>{strikerPlayer ? formatPlayerRoleStyle(strikerPlayer) : 'STRIKER'}</span>
              <span>
                {strikerStats ? `${strikerStats.fours}x4 ${strikerStats.sixes}x6` : '0x4 0x6'}
                {strikerSim ? ` · BAT ${strikerSim.battingRating}` : ''}
              </span>
            </div>
          </div>

          <div className={styles.creasePlayerCard}>
            <div className={styles.cpcTop}>
              <span className={styles.cpcName}>
                {nonStrikerPlayer?.name || nonStrikerStats?.name || 'Waiting Batter'}
              </span>
              <span className={`${styles.cpcScore} tabular-nums`}>
                {nonStrikerStats ? `${nonStrikerStats.runs} (${nonStrikerStats.balls})` : '0 (0)'}
              </span>
            </div>
            <div className={`${styles.cpcSub} tabular-nums`}>
              <span>{nonStrikerPlayer ? formatPlayerRoleStyle(nonStrikerPlayer) : 'NON-STRIKER'}</span>
              <span>
                {nonStrikerStats ? `${nonStrikerStats.fours}x4 ${nonStrikerStats.sixes}x6` : '0x4 0x6'}
                {nonStrikerSim ? ` · BAT ${nonStrikerSim.battingRating}` : ''}
              </span>
            </div>
          </div>

          <div className={`${styles.creasePlayerCard} ${styles.creaseBowlerCard}`}>
            <div className={styles.cpcTop}>
              <span className={styles.cpcName}>
                {bowlerPlayer?.name || bowlerStats?.name || 'Select Bowler'}
              </span>
              <span className={`${styles.cpcScore} tabular-nums`}>
                {bowlerStats ? formatBowlerFiguresLine(bowlerStats) : 'Opening Over'}
              </span>
            </div>
            <div className={`${styles.cpcSub} tabular-nums`}>
              <span>
                {bowlerPlayer
                  ? formatPlayerRoleStyle(bowlerPlayer)
                  : `BOWLER (${innings.bowlingTeamCode})`}
              </span>
              <span>
                {bowlerPlayer && bowlerStats
                  ? `${isLastOverBowler ? 'LAST OVER · ' : ''}${formatOversLeft(
                      bowlerStats.legalBalls,
                      innings.maxBowlerOvers
                    )}`
                  : bowlerSim
                  ? `BOWL ${bowlerSim.bowlingRating}`
                  : ''}
              </span>
            </div>
          </div>
        </div>

        {/* Boundary / Wicket Stinger OR Ball-by-Ball Commentary Strip */}
        {eventStinger}

        <div className={styles.bugBallFeed}>
          <div className={styles.ballFeedMetaRow}>
            <span className={styles.ballFeedBadge}>
              {isRevealingOver
                ? `LIVE REVEAL ${visibleBalls.length}/${totalRevealBatch}`
                : visibleBalls.length > 0
                ? `OVER ${visibleBalls[0].over} BALLS`
                : dispLegalBalls === 0
                ? 'OPENING OVER'
                : 'OVER READY'}
            </span>
            {latestOverSummary && !isRevealingOver && (
              <span className={`${styles.ballFeedOverTag} tabular-nums`}>
                Ov {latestOverSummary.overNumber}: {latestOverSummary.runsInOver}r/{latestOverSummary.wicketsInOver}w
              </span>
            )}
          </div>

          {visibleBalls.length > 0 && (
            <div className={styles.ballChipsRow}>
              {visibleBalls.map((b, i) => {
                const chip = formatBallChip(b);
                const toneClass =
                  chip.tone === 'wicket'
                    ? styles.ballW
                    : chip.tone === 'six'
                    ? styles.ball6
                    : chip.tone === 'four'
                    ? styles.ball4
                    : chip.tone === 'extra'
                    ? styles.ballEx
                    : styles.ballRun;
                return (
                  <span
                    key={`${b.seq}-${i}`}
                    className={`${styles.ballChip} ${toneClass} ${
                      isRevealingOver && i === visibleBalls.length - 1 ? styles.ballChipLatest : ''
                    }`}
                  >
                    {chip.label}
                  </span>
                );
              })}
            </div>
          )}

          {!eventStinger && (
            <div className={styles.commentaryLine} aria-live="polite">
              {latestBall?.commentary ||
                latestOverSummary?.summaryLine ||
                (innings.target !== null
                  ? `Target ${innings.target} runs in ${innings.maxOvers} overs — lock opening tactics & bowler.`
                  : 'Openers at the crease — lock Over 1 batting tactic & opening bowler.')}
            </div>
          )}
        </div>
      </section>

      {/* Desktop Recent Over Log (keeps main Score Card column authoritative on 1440x900) */}
      {showDesktopOverLog && (
        <section className={styles.desktopOverLog} aria-label="Recent overs log">
          <div className={styles.dolHeader}>
            <span>RECENT OVER SUMMARY</span>
            <span className="tabular-nums">{matchingSummaries.length} overs</span>
          </div>
          <div className={styles.dolList}>
            {recentOvers.length === 0 ? (
              <div className={styles.dolEmpty}>
                Over-by-over tactical results and commentary appear here as play progresses.
              </div>
            ) : (
              recentOvers.map((ov, i) => (
                <div key={`${ov.innings}-${ov.overNumber}-${i}`} className={styles.dolItem}>
                  <div className={styles.dolTop}>
                    <span className={`${styles.dolOv} tabular-nums`}>
                      OV {ov.overNumber} · {ov.bowlerName}
                    </span>
                    <span className={`${styles.dolScore} tabular-nums`}>
                      {ov.runsInOver}r/{ov.wicketsInOver}w · {ov.scoreAfter}/{ov.wicketsAfter}
                    </span>
                  </div>
                  <div className={styles.dolSub}>
                    {ov.tactic} vs {ov.placement} — {ov.summaryLine}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      )}
    </div>
  );
};
