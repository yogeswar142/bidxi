import React from 'react';
import {
  MatchInningsPublicState,
  MatchPublicState,
  MatchTossDecision,
  Player,
  TournamentFixtureResult,
  toSimPlayer,
} from '@ipl-mock-auction/shared';
import styles from './TournamentUI.module.css';
import { TeamCrest } from './TeamCrest';
import { formatOversText, formatPitchLabel, formatTeamScoreSummary } from './tournamentFormatters';

interface TossCardProps {
  match: MatchPublicState;
  resolvePlayer: (id: string | null | undefined) => Player | null;
  isTossWinnerCaptain: boolean;
  selectedDecision: MatchTossDecision;
  onSelectDecision: (decision: MatchTossDecision) => void;
  onLockDecision: () => void;
  isSubmitting?: boolean;
  disabled?: boolean;
  disabledReason?: string | null;
}

export const TossBroadcastCard: React.FC<TossCardProps> = ({
  match,
  resolvePlayer,
  isTossWinnerCaptain,
  selectedDecision,
  onSelectDecision,
  onLockDecision,
  isSubmitting = false,
  disabled = false,
  disabledReason,
}) => {
  const tossWinner = match.tossWinnerCode || match.teamACode;
  const opponentCode = tossWinner === match.teamACode ? match.teamBCode : match.teamACode;
  const winnerXi = match.submittedXIs?.[tossWinner] || [];
  const oppXi = match.submittedXIs?.[opponentCode] || [];
  const winnerPreview = winnerXi
    .slice(0, 2)
    .map((id) => resolvePlayer(id))
    .filter((p): p is Player => Boolean(p));
  const oppBowlOptions = oppXi
    .map((id) => resolvePlayer(id))
    .filter((p): p is Player => Boolean(p && toSimPlayer(p).attrs.canBowl))
    .slice(0, 3);

  return (
    <div className={styles.stageOneView}>
      <article className={styles.bcastHeroCard} aria-label="Match toss">
        <div className={styles.bcastBadgeRow}>
          <span className={styles.bcastPill}>
            ROUND {match.roundNumber} · {match.label.toUpperCase()}
          </span>
          <span className={`${styles.bcastPill} ${styles.bcastPillCyan}`}>
            {formatPitchLabel(match.pitch)} PITCH{match.dewSecondInnings ? ' · DEW 2ND INN' : ''}
          </span>
        </div>

        <div className={styles.tossMatchup}>
          <div className={styles.tossTeamBlock}>
            <TeamCrest teamCode={tossWinner} size={52} />
            <span className={styles.tossTeamCode}>{tossWinner}</span>
            <span className={`${styles.tossRolePill} ${styles.tossRoleBat}`}>TOSS WINNER</span>
          </div>
          <div className={styles.tossVsCenter}>
            <div className={styles.coinEmblem}>COIN</div>
            <span className={styles.tossVsLabel}>VS</span>
          </div>
          <div className={styles.tossTeamBlock}>
            <TeamCrest teamCode={opponentCode} size={52} />
            <span className={styles.tossTeamCode}>{opponentCode}</span>
            <span className={`${styles.tossRolePill} ${styles.tossRoleBowl}`}>AWAITING CALL</span>
          </div>
        </div>

        <div className={styles.tossOpenersBox}>
          <div className={styles.tossOpenersHdr}>CONDITIONS &amp; LINEUP PREVIEW</div>
          <div className={styles.tossOpenersGrid}>
            <div className={styles.tossMiniItem}>
              <span className={styles.tossMiniLbl}>{tossWinner} TOP ORDER</span>
              <span className={styles.tossMiniVal}>
                {winnerPreview.length >= 2
                  ? `${winnerPreview[0].name} & ${winnerPreview[1].name}`
                  : 'Submitted XI Ready'}
              </span>
            </div>
            <div className={styles.tossMiniItem}>
              <span className={styles.tossMiniLbl}>{opponentCode} BOWLING THREAT</span>
              <span className={styles.tossMiniVal}>
                {oppBowlOptions.length > 0
                  ? oppBowlOptions.map((p) => toSimPlayer(p).shortName).join(', ')
                  : 'Full XI attack ready'}
              </span>
            </div>
          </div>
        </div>

        {isTossWinnerCaptain ? (
          <>
            <div className={styles.tossChoiceGrid} role="radiogroup" aria-label="Toss decision">
              {(['BAT', 'BOWL'] as const).map((choice) => {
                const active = selectedDecision === choice;
                return (
                  <button
                    key={choice}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={disabled}
                    className={`${styles.tossChoiceBtn} ${active ? styles.tossChoiceBtnActive : ''}`}
                    onClick={() => onSelectDecision(choice)}
                  >
                    <strong>{choice === 'BAT' ? 'BAT FIRST' : 'BOWL FIRST'}</strong>
                    <span>
                      {choice === 'BAT'
                        ? `Set a 20-over target (${tossWinner} opens batting)`
                        : match.dewSecondInnings
                        ? `Chase under 2nd-innings dew (${opponentCode} bats first)`
                        : `Bowl first & chase (${opponentCode} bats first)`}
                    </span>
                  </button>
                );
              })}
            </div>
            {disabledReason && (
              <div className={styles.disabledInlineBanner} role="status">
                {disabledReason}
              </div>
            )}
            <button
              type="button"
              className={styles.lockCtaBtn}
              disabled={disabled}
              onClick={onLockDecision}
            >
              {isSubmitting
                ? 'LOCKING TOSS…'
                : `LOCK TOSS: ${tossWinner} WILL ${selectedDecision === 'BAT' ? 'BAT FIRST' : 'BOWL FIRST'}`}
            </button>
          </>
        ) : (
          <div className={styles.tossWaitingBox} role="status">
            <strong>{tossWinner} won the toss</strong> — waiting for their captain to choose BAT or BOWL first…
          </div>
        )}
      </article>
    </div>
  );
};

interface InningsBreakCardProps {
  match: MatchPublicState;
  innings1: MatchInningsPublicState;
  innings2: MatchInningsPublicState;
  onContinue: () => void;
}

export const InningsBreakBroadcastCard: React.FC<InningsBreakCardProps> = ({
  match,
  innings1,
  innings2,
  onContinue,
}) => {
  const topBatters = Object.values(innings1.batters || {})
    .filter((b) => b.balls > 0)
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls)
    .slice(0, 3);
  const topBowlers = Object.values(innings1.bowlers || {})
    .filter((b) => b.legalBalls > 0)
    .sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)
    .slice(0, 3);
  const target = innings2.target ?? innings1.runs + 1;
  const reqRpo = (target / Math.max(1, innings2.maxOvers)).toFixed(2);

  return (
    <div className={styles.stageOneView}>
      <article className={styles.bcastHeroCard} aria-label="Innings break summary">
        <div className={styles.ibHeader}>
          <div>
            <span className={styles.bcastPill}>INNINGS BREAK</span>
            <h2 className={`${styles.ibHeadline} tabular-nums`}>
              {innings1.battingTeamCode} {innings1.runs}/{innings1.wickets}{' '}
              <span>
                ({formatOversText(innings1.legalBalls)} / {innings1.maxOvers} ov)
              </span>
            </h2>
          </div>
          <TeamCrest teamCode={innings1.battingTeamCode} size={46} />
        </div>

        <div className={styles.ibTargetStrip}>
          <TeamCrest teamCode={innings2.battingTeamCode} size={28} />
          <div className={`${styles.ibTargetText} tabular-nums`}>
            <strong>
              {innings2.battingTeamCode} TARGET: {target} RUNS
            </strong>
            <span>
              Need {reqRpo} RPO in {innings2.maxOvers} overs · {formatPitchLabel(match.pitch)}
              {match.dewSecondInnings ? ' · Dew Expected' : ''}
            </span>
          </div>
        </div>

        <div className={styles.ibPerfsGrid}>
          <div className={styles.ibPerfBox}>
            <div className={styles.ibPerfHdr}>TOP BATTERS ({innings1.battingTeamCode})</div>
            {topBatters.map((b) => (
              <div key={b.playerId} className={styles.ibPerfRow}>
                <span>
                  {b.name}
                  {!b.isOut ? '*' : ''}
                </span>
                <strong className="tabular-nums">
                  {b.runs} ({b.balls})
                </strong>
              </div>
            ))}
          </div>
          <div className={styles.ibPerfBox}>
            <div className={styles.ibPerfHdr}>TOP BOWLERS ({innings1.bowlingTeamCode})</div>
            {topBowlers.map((b) => (
              <div key={b.playerId} className={styles.ibPerfRow}>
                <span>{b.name}</span>
                <strong className="tabular-nums">
                  {b.wickets}/{b.runsConceded} ({formatOversText(b.legalBalls)})
                </strong>
              </div>
            ))}
          </div>
        </div>

        <button type="button" className={styles.lockCtaBtn} onClick={onContinue}>
          START 2ND INNINGS CHASE ({innings2.battingTeamCode})
        </button>
      </article>
    </div>
  );
};

interface MatchResultCardProps {
  matchLabel: string;
  teamACode: string;
  teamBCode: string;
  result: TournamentFixtureResult;
  innings1?: MatchInningsPublicState | null;
  innings2?: MatchInningsPublicState | null;
  onOpenScorecard: () => void;
  onOpenFixtures: () => void;
  otherActionLabel?: string | null;
  onOtherAction?: (() => void) | null;
}

export const MatchResultBroadcastCard: React.FC<MatchResultCardProps> = ({
  matchLabel,
  teamACode,
  teamBCode,
  result,
  innings1,
  innings2,
  onOpenScorecard,
  onOpenFixtures,
  otherActionLabel,
  onOtherAction,
}) => {
  const potmId = result.playerOfMatchId;
  const potmBat =
    (potmId && innings1?.batters?.[potmId]) || (potmId && innings2?.batters?.[potmId]) || null;
  const potmBowl =
    (potmId && innings1?.bowlers?.[potmId]) || (potmId && innings2?.bowlers?.[potmId]) || null;

  return (
    <div className={styles.stageOneView}>
      <article className={styles.bcastHeroCard} aria-label="Official match result">
        <div className={styles.resultHero}>
          <TeamCrest teamCode={result.winnerTeamCode || teamACode} size={56} />
          <span className={styles.bcastPill}>OFFICIAL RESULT · {matchLabel.toUpperCase()}</span>
          <h2 className={styles.resultMargin}>{result.marginText.toUpperCase()}</h2>
          {result.isSuperOverTieBreaker && (
            <span className={styles.superOverPill}>DECIDED BY SUPER OVER</span>
          )}
        </div>

        <div className={styles.resultScoresPair}>
          <div
            className={`${styles.rspBox} ${
              result.winnerTeamCode === teamACode ? styles.rspWinner : ''
            }`}
          >
            <div className={styles.rspTeam}>
              <TeamCrest teamCode={teamACode} size={22} />
              <strong>{teamACode}</strong>
            </div>
            <div className={`${styles.rspVal} tabular-nums`}>
              {formatTeamScoreSummary(result.teamAScore)}
            </div>
          </div>

          <div
            className={`${styles.rspBox} ${
              result.winnerTeamCode === teamBCode ? styles.rspWinner : ''
            }`}
          >
            <div className={styles.rspTeam}>
              <TeamCrest teamCode={teamBCode} size={22} />
              <strong>{teamBCode}</strong>
            </div>
            <div className={`${styles.rspVal} tabular-nums`}>
              {formatTeamScoreSummary(result.teamBScore)}
            </div>
          </div>
        </div>

        {result.playerOfMatchName && (
          <div className={styles.potmSpotlight}>
            <span className={styles.potmTag}>PLAYER OF THE MATCH</span>
            <div className={styles.potmName}>{result.playerOfMatchName}</div>
            {(potmBat || potmBowl) && (
              <div className={`${styles.potmFigs} tabular-nums`}>
                {potmBat && potmBat.balls > 0 ? `Bat: ${potmBat.runs}(${potmBat.balls})` : ''}
                {potmBat && potmBat.balls > 0 && potmBowl && potmBowl.legalBalls > 0 ? ' · ' : ''}
                {potmBowl && potmBowl.legalBalls > 0
                  ? `Bowl: ${formatOversText(potmBowl.legalBalls)}-${potmBowl.maidens}-${potmBowl.runsConceded}-${potmBowl.wickets}`
                  : ''}
              </div>
            )}
          </div>
        )}

        <div className={styles.resultActionPair}>
          <button type="button" className={styles.lockCtaBtn} onClick={onOpenScorecard}>
            FULL SCORECARD
          </button>
          <button type="button" className={styles.secCtaBtn} onClick={onOpenFixtures}>
            FIXTURES &amp; TABLE
          </button>
        </div>

        {otherActionLabel && onOtherAction && (
          <button type="button" className={styles.secCtaBtn} onClick={onOtherAction}>
            {otherActionLabel}
          </button>
        )}
      </article>
    </div>
  );
};
