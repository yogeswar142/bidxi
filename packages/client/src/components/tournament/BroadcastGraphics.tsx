import React from 'react';
import {
  MatchInningsPublicState,
  MatchPublicState,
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
  onContinue: () => void;
}

export const TossBroadcastCard: React.FC<TossCardProps> = ({
  match,
  resolvePlayer,
  onContinue,
}) => {
  const batFirst = match.battingFirstCode || match.teamACode;
  const bowlFirst = match.bowlingFirstCode || match.teamBCode;
  const inn1 = match.innings1;
  const opener1 = resolvePlayer(inn1?.strikerId);
  const opener2 = resolvePlayer(inn1?.nonStrikerId);
  const bowlXiIds = match.submittedXIs?.[bowlFirst] || [];
  const bowlOptions = bowlXiIds
    .map((id) => resolvePlayer(id))
    .filter((p): p is Player => Boolean(p && toSimPlayer(p).attrs.canBowl))
    .slice(0, 3);

  return (
    <div className={styles.stageOneView}>
      <article className={styles.bcastHeroCard} aria-label="Toss and match intro">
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
            <TeamCrest teamCode={batFirst} size={52} />
            <span className={styles.tossTeamCode}>{batFirst}</span>
            <span className={`${styles.tossRolePill} ${styles.tossRoleBat}`}>BATS FIRST</span>
          </div>
          <div className={styles.tossVsCenter}>
            <div className={styles.coinEmblem}>TOSS</div>
            <span className={styles.tossVsLabel}>VS</span>
          </div>
          <div className={styles.tossTeamBlock}>
            <TeamCrest teamCode={bowlFirst} size={52} />
            <span className={styles.tossTeamCode}>{bowlFirst}</span>
            <span className={`${styles.tossRolePill} ${styles.tossRoleBowl}`}>BOWLS FIRST</span>
          </div>
        </div>

        <div className={styles.tossOpenersBox}>
          <div className={styles.tossOpenersHdr}>CONFIRMED OPENERS &amp; ATTACK</div>
          <div className={styles.tossOpenersGrid}>
            <div className={styles.tossMiniItem}>
              <span className={styles.tossMiniLbl}>{batFirst} OPENERS</span>
              <span className={styles.tossMiniVal}>
                {opener1 && opener2
                  ? `${opener1.name} & ${opener2.name}`
                  : 'Top 2 in Batting Order'}
              </span>
            </div>
            <div className={styles.tossMiniItem}>
              <span className={styles.tossMiniLbl}>{bowlFirst} BOWLING OPTIONS</span>
              <span className={styles.tossMiniVal}>
                {bowlOptions.length > 0
                  ? bowlOptions.map((p) => toSimPlayer(p).shortName).join(', ')
                  : 'Full XI attack ready'}
              </span>
            </div>
          </div>
        </div>

        <button type="button" className={styles.lockCtaBtn} onClick={onContinue}>
          ENTER OVER 1 ({batFirst} BATTING)
        </button>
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
          <button type="button" className={styles.secCtaBtn} onClick={onOpenScorecard}>
            FULL SCORECARD
          </button>
          <button type="button" className={styles.lockCtaBtn} onClick={onOpenFixtures}>
            FIXTURES &amp; TABLE
          </button>
        </div>
      </article>
    </div>
  );
};
