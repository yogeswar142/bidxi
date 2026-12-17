import React, { useMemo, useState } from 'react';
import {
  MatchInningsPublicState,
  MatchPublicState,
  RoomState,
  TournamentFixture,
} from '@ipl-mock-auction/shared';
import styles from './TournamentUI.module.css';
import { TeamCrest } from './TeamCrest';
import {
  computeTournamentCapLeaderboards,
  formatOversText,
  formatPitchLabel,
  formatStandingNrr,
  formatTeamScoreSummary,
  resolveAuthoritativeInnings,
} from './tournamentFormatters';
import { IconClose, IconTrophy } from '../icons/BidIcons';

interface ScorecardViewProps {
  match: MatchPublicState | null;
  onClose?: (() => void) | null;
  closeLabel?: string | null;
}

const InningsCard: React.FC<{ title: string; inn: MatchInningsPublicState }> = ({ title, inn }) => {
  const batters = Object.values(inn.batters || {}).sort((a, b) => a.battingOrder - b.battingOrder);
  const bowlers = Object.values(inn.bowlers || {}).filter(
    (b) => b.legalBalls > 0 || b.runsConceded > 0 || b.wickets > 0 || b.wides > 0 || b.noBalls > 0
  );
  const ext = inn.extras || { wides: 0, noBalls: 0, byes: 0, legByes: 0 };
  const totalExtras = ext.wides + ext.noBalls + ext.byes + ext.legByes;

  return (
    <section className={styles.scrollCardSection}>
      <div className={styles.scrollCardHdr}>
        <div className={styles.scrollCardTeam}>
          <TeamCrest teamCode={inn.battingTeamCode} size={22} />
          <h3>
            {title} · {inn.battingTeamCode}
          </h3>
        </div>
        <span className={`${styles.scrollCardTotal} tabular-nums`}>
          {inn.runs}/{inn.wickets} ({formatOversText(inn.legalBalls)} ov)
        </span>
      </div>

      <div className={styles.tableWrap}>
        <table className={styles.bcastTable}>
          <thead>
            <tr>
              <th>BATTER</th>
              <th>R</th>
              <th>B</th>
              <th>4s</th>
              <th>6s</th>
              <th>SR</th>
            </tr>
          </thead>
          <tbody>
            {batters.map((bat) => {
              const sr = bat.balls > 0 ? ((bat.runs * 100) / bat.balls).toFixed(1) : '0.0';
              const hasNotBatted =
                !bat.isOut &&
                bat.balls === 0 &&
                bat.runs === 0 &&
                (inn.unusedBatterIds || []).includes(bat.playerId);
              const statusText = bat.isOut
                ? bat.dismissalText || bat.dismissalType || 'out'
                : hasNotBatted
                ? inn.completed
                  ? 'did not bat'
                  : 'yet to bat'
                : 'not out';
              return (
                <tr key={bat.playerId}>
                  <td>
                    <div className={styles.batCell}>
                      <strong>
                        {bat.name}
                        {!bat.isOut && !hasNotBatted ? '*' : ''}
                      </strong>
                      <span>{statusText}</span>
                    </div>
                  </td>
                  <td className={`${styles.numGold} tabular-nums`}>
                    {hasNotBatted ? '-' : bat.runs}
                  </td>
                  <td className="tabular-nums">{hasNotBatted ? '-' : bat.balls}</td>
                  <td className="tabular-nums">{hasNotBatted ? '-' : bat.fours}</td>
                  <td className="tabular-nums">{hasNotBatted ? '-' : bat.sixes}</td>
                  <td className="tabular-nums">{hasNotBatted ? '-' : sr}</td>
                </tr>
              );
            })}
            <tr className={styles.extrasRow}>
              <td colSpan={6} className="tabular-nums">
                Extras <strong>{totalExtras}</strong> (w {ext.wides}, nb {ext.noBalls}, b {ext.byes},
                lb {ext.legByes}) · Total{' '}
                <strong>
                  {inn.runs}/{inn.wickets} ({formatOversText(inn.legalBalls)} ov)
                </strong>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {bowlers.length > 0 && (
        <div className={styles.tableWrap} style={{ marginTop: '10px' }}>
          <table className={styles.bcastTable}>
            <thead>
              <tr>
                <th>BOWLER ({inn.bowlingTeamCode})</th>
                <th>O</th>
                <th>M</th>
                <th>R</th>
                <th>W</th>
                <th>ECON</th>
              </tr>
            </thead>
            <tbody>
              {bowlers.map((bw) => {
                const econ =
                  bw.legalBalls > 0 ? ((bw.runsConceded * 6) / bw.legalBalls).toFixed(2) : '0.00';
                return (
                  <tr key={bw.playerId}>
                    <td>
                      <strong>{bw.name}</strong>
                    </td>
                    <td className="tabular-nums">{formatOversText(bw.legalBalls)}</td>
                    <td className="tabular-nums">{bw.maidens}</td>
                    <td className="tabular-nums">{bw.runsConceded}</td>
                    <td className={`${styles.numGold} tabular-nums`}>{bw.wickets}</td>
                    <td className="tabular-nums">{econ}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};

export const ScorecardScrollView: React.FC<ScorecardViewProps> = ({
  match,
  onClose,
  closeLabel,
}) => {
  const renderTopBanner = () => {
    if (!match) return null;
    return (
      <section className={styles.scorecardSummaryBar} aria-label="Match scorecard header">
        <div className={styles.scSumTopRow}>
          <div className={styles.scSumMeta}>
            <span className={styles.bcastPill}>
              R{match.roundNumber} · {match.label.toUpperCase()}
            </span>
            <span className={`${styles.bcastPill} ${styles.bcastPillCyan}`}>
              {match.result ? 'FINAL SCORECARD' : 'LIVE SCORECARD'}
            </span>
            {match.pitch && (
              <span className={styles.scSumPitch}>
                {formatPitchLabel(match.pitch)} PITCH
                {match.tossWinnerCode && match.tossDecision
                  ? ` · ${match.tossWinnerCode} WON TOSS & CHOSE ${match.tossDecision}`
                  : ''}
              </span>
            )}
          </div>
          {onClose && (
            <button
              type="button"
              className={styles.scorecardCloseBtn}
              onClick={onClose}
              aria-label={closeLabel ? `Close scorecard — ${closeLabel}` : 'Close scorecard'}
              title={closeLabel || 'Close scorecard'}
            >
              {closeLabel && <span className={styles.scCloseText}>{closeLabel}</span>}
              <IconClose size={16} />
            </button>
          )}
        </div>

        {match.result ? (
          <div className={styles.scResultStrip}>
            <div className={styles.scResultTeams}>
              <div className={styles.scTeamScoreItem}>
                <TeamCrest teamCode={match.teamACode} size={22} />
                <strong>{match.teamACode}</strong>
                <span className="tabular-nums">{formatTeamScoreSummary(match.result.teamAScore)}</span>
              </div>
              <span className={styles.fxVs}>VS</span>
              <div className={styles.scTeamScoreItem}>
                <TeamCrest teamCode={match.teamBCode} size={22} />
                <strong>{match.teamBCode}</strong>
                <span className="tabular-nums">{formatTeamScoreSummary(match.result.teamBScore)}</span>
              </div>
            </div>
            <div className={styles.scResultVerdict}>
              <strong>{match.result.marginText}</strong>
              {match.result.playerOfMatchName && (
                <span className={styles.fxPotm}>
                  <IconTrophy size={13} />
                  <span>POTM: {match.result.playerOfMatchName}</span>
                </span>
              )}
            </div>
          </div>
        ) : (
          <div className={styles.scLiveTitle}>
            <TeamCrest teamCode={match.teamACode} size={22} />
            <strong>{match.teamACode}</strong>
            <span className={styles.fxVs}>VS</span>
            <TeamCrest teamCode={match.teamBCode} size={22} />
            <strong>{match.teamBCode}</strong>
          </div>
        )}
      </section>
    );
  };

  if (!match || !match.innings1) {
    return (
      <div className={styles.longScrollBody}>
        {renderTopBanner()}
        <div className={styles.scrollCardSection}>
          <h3 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: '18px' }}>
            MATCH SCORECARD
          </h3>
          <p className={styles.mutedText} style={{ marginTop: '6px' }}>
            Full batting and bowling scorecards appear once Playing XIs lock and Play begins.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.longScrollBody}>
      {renderTopBanner()}
      <InningsCard title="1ST INNINGS" inn={match.innings1} />
      {match.innings2 && <InningsCard title="2ND INNINGS" inn={match.innings2} />}
      {match.superOver1 && <InningsCard title="SUPER OVER 1" inn={match.superOver1} />}
      {match.superOver2 && <InningsCard title="SUPER OVER 2" inn={match.superOver2} />}

      {match.overSummaries.length > 0 && (
        <section className={styles.scrollCardSection}>
          <div className={styles.scrollCardHdr}>
            <h3>OVER-BY-OVER LOG</h3>
            <span className="tabular-nums" style={{ color: 'var(--text-muted)', fontSize: '12px' }}>
              {match.overSummaries.length} overs
            </span>
          </div>
          <div className={styles.overLogStack}>
            {[...match.overSummaries].reverse().map((ov, i) => (
              <div key={`${ov.innings}-${ov.overNumber}-${i}`} className={styles.overLogCard}>
                <div className={styles.overLogTop}>
                  <span className="tabular-nums" style={{ color: 'var(--cyan-electric)', fontWeight: 800 }}>
                    {ov.isSuperOver ? `SO${ov.innings}` : `INN${ov.innings}`} · OV {ov.overNumber} ·{' '}
                    {ov.bowlerName}
                  </span>
                  <span className="tabular-nums" style={{ color: 'var(--gold-bright)', fontWeight: 800 }}>
                    {ov.runsInOver}r / {ov.wicketsInOver}w
                  </span>
                </div>
                <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                  {ov.tactic} vs {ov.placement} — {ov.summaryLine}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};

interface StandingsViewProps {
  roomState: RoomState;
  myTeamCode: string | null;
}

export const StandingsScrollView: React.FC<StandingsViewProps> = ({ roomState, myTeamCode }) => {
  const [tableScope, setTableScope] = useState<'TEAMS' | 'PLAYERS'>('TEAMS');
  const [capFilter, setCapFilter] = useState<'BOTH' | 'ORANGE' | 'PURPLE'>('BOTH');

  const standings = roomState.tournament?.standings || [];
  const { orangeCap, purpleCap } = useMemo(
    () => computeTournamentCapLeaderboards(roomState),
    [roomState]
  );

  if (standings.length === 0) {
    return (
      <div className={styles.longScrollBody}>
        <div className={styles.scrollCardSection}>
          <h3 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: '18px' }}>
            POINTS TABLE
          </h3>
          <p className={styles.mutedText} style={{ marginTop: '6px' }}>
            Standings will populate once the tournament fixtures are ready.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.longScrollBody}>
      <div className={styles.tableModeBar}>
        <div className={styles.tableSubSwitch} role="tablist" aria-label="Standings category">
          <button
            type="button"
            role="tab"
            aria-selected={tableScope === 'TEAMS'}
            className={`${styles.tableSubBtn} ${tableScope === 'TEAMS' ? styles.tableSubBtnActive : ''}`}
            onClick={() => setTableScope('TEAMS')}
          >
            TEAMS
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tableScope === 'PLAYERS'}
            className={`${styles.tableSubBtn} ${tableScope === 'PLAYERS' ? styles.tableSubBtnActive : ''}`}
            onClick={() => setTableScope('PLAYERS')}
          >
            PLAYERS
          </button>
        </div>

        {tableScope === 'PLAYERS' && (
          <div className={styles.capFilterRow} role="tablist" aria-label="Cap leaderboard filter">
            <button
              type="button"
              role="tab"
              aria-selected={capFilter === 'BOTH'}
              className={`${styles.capFilterBtn} ${capFilter === 'BOTH' ? styles.capFilterBtnActive : ''}`}
              onClick={() => setCapFilter('BOTH')}
            >
              BOTH
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={capFilter === 'ORANGE'}
              className={`${styles.capFilterBtn} ${capFilter === 'ORANGE' ? styles.capFilterOrangeActive : ''}`}
              onClick={() => setCapFilter('ORANGE')}
            >
              ORANGE CAP
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={capFilter === 'PURPLE'}
              className={`${styles.capFilterBtn} ${capFilter === 'PURPLE' ? styles.capFilterPurpleActive : ''}`}
              onClick={() => setCapFilter('PURPLE')}
            >
              PURPLE CAP
            </button>
          </div>
        )}
      </div>

      {tableScope === 'TEAMS' ? (
        <section className={styles.scrollCardSection} aria-label="Tournament points table">
          <div className={styles.scrollCardHdr}>
            <div className={styles.scrollCardTeam}>
              <IconTrophy size={16} />
              <h3>POINTS TABLE · {roomState.tournament?.format.replace(/_/g, ' ')}</h3>
            </div>
            <span className={styles.bcastPill}>
              {roomState.tournament?.phase === 'COMPLETED' ? 'FINAL' : roomState.tournament?.phase}
            </span>
          </div>

          <div className={styles.tableWrap}>
            <table className={styles.bcastTable}>
              <thead>
                <tr>
                  <th>#</th>
                  <th>TEAM</th>
                  <th>P</th>
                  <th>W</th>
                  <th>L</th>
                  <th>T</th>
                  <th>PTS</th>
                  <th>NRR</th>
                </tr>
              </thead>
              <tbody>
                {standings.map((row) => {
                  const isMine = row.teamCode === myTeamCode;
                  return (
                    <tr
                      key={row.teamCode}
                      className={`${isMine ? styles.rowMine : ''} ${
                        row.qualified ? styles.rowQualified : ''
                      }`}
                    >
                      <td className="tabular-nums">{row.rank}</td>
                      <td>
                        <div className={styles.tblTeam}>
                          <TeamCrest teamCode={row.teamCode} size={20} />
                          <strong>{row.teamCode}</strong>
                          {isMine && <span className={styles.youTag}>YOU</span>}
                          {row.qualified && <span className={styles.qualifyTag}>Q</span>}
                        </div>
                      </td>
                      <td className="tabular-nums">{row.played}</td>
                      <td className="tabular-nums">{row.won}</td>
                      <td className="tabular-nums">{row.lost}</td>
                      <td className="tabular-nums">{row.tied}</td>
                      <td className={`${styles.numGold} tabular-nums`}>{row.points}</td>
                      <td
                        className={`${row.nrr >= 0 ? styles.nrrPos : styles.nrrNeg} tabular-nums`}
                      >
                        {formatStandingNrr(row.nrr)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <>
          {(capFilter === 'BOTH' || capFilter === 'ORANGE') && (
            <section
              className={`${styles.scrollCardSection} ${styles.orangeCapCard}`}
              aria-label="Orange Cap leaderboard"
            >
              <div className={styles.scrollCardHdr}>
                <div className={styles.scrollCardTeam}>
                  <span className={styles.capBadgeOrange}>ORANGE CAP</span>
                  <h3>TOP 10 RUN SCORERS</h3>
                </div>
                <span className="tabular-nums" style={{ color: 'var(--text-muted)', fontSize: '12px' }}>
                  {orangeCap.length} ranked
                </span>
              </div>

              {orangeCap.length === 0 ? (
                <p className={styles.mutedText} style={{ margin: 0 }}>
                  Runs leaderboard updates once play begins.
                </p>
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.bcastTable}>
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>PLAYER</th>
                        <th>INN</th>
                        <th>RUNS</th>
                        <th>HS</th>
                        <th>SR</th>
                        <th>4s/6s</th>
                      </tr>
                    </thead>
                    <tbody>
                      {orangeCap.map((p, idx) => {
                        const isLeader = idx === 0;
                        const isMine = p.teamCode === myTeamCode;
                        return (
                          <tr
                            key={`${p.teamCode}:${p.playerId}`}
                            className={`${isLeader ? styles.rowOrangeCap : ''} ${isMine ? styles.rowMine : ''}`}
                          >
                            <td className="tabular-nums">{idx + 1}</td>
                            <td>
                              <div className={styles.tblTeam}>
                                <TeamCrest teamCode={p.teamCode} size={18} />
                                <strong>{p.name}</strong>
                                <span className={styles.capTeamCode}>{p.teamCode}</span>
                                {isLeader && <span className={styles.capPillOrange}>CAP</span>}
                              </div>
                            </td>
                            <td className="tabular-nums">{p.innings}</td>
                            <td className={`${styles.numOrange} tabular-nums`}>{p.runs}</td>
                            <td className="tabular-nums">
                              {p.highestRuns}
                              {p.highestNotOut ? '*' : ''}
                            </td>
                            <td className="tabular-nums">{p.strikeRate.toFixed(1)}</td>
                            <td className="tabular-nums">
                              {p.fours}/{p.sixes}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {(capFilter === 'BOTH' || capFilter === 'PURPLE') && (
            <section
              className={`${styles.scrollCardSection} ${styles.purpleCapCard}`}
              aria-label="Purple Cap leaderboard"
            >
              <div className={styles.scrollCardHdr}>
                <div className={styles.scrollCardTeam}>
                  <span className={styles.capBadgePurple}>PURPLE CAP</span>
                  <h3>TOP 10 WICKET TAKERS</h3>
                </div>
                <span className="tabular-nums" style={{ color: 'var(--text-muted)', fontSize: '12px' }}>
                  {purpleCap.length} ranked
                </span>
              </div>

              {purpleCap.length === 0 ? (
                <p className={styles.mutedText} style={{ margin: 0 }}>
                  Wicket-takers leaderboard populates as wickets fall.
                </p>
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.bcastTable}>
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>PLAYER</th>
                        <th>INN</th>
                        <th>O</th>
                        <th>WKTS</th>
                        <th>ECON</th>
                        <th>BEST</th>
                      </tr>
                    </thead>
                    <tbody>
                      {purpleCap.map((p, idx) => {
                        const isLeader = idx === 0;
                        const isMine = p.teamCode === myTeamCode;
                        return (
                          <tr
                            key={`${p.teamCode}:${p.playerId}`}
                            className={`${isLeader ? styles.rowPurpleCap : ''} ${isMine ? styles.rowMine : ''}`}
                          >
                            <td className="tabular-nums">{idx + 1}</td>
                            <td>
                              <div className={styles.tblTeam}>
                                <TeamCrest teamCode={p.teamCode} size={18} />
                                <strong>{p.name}</strong>
                                <span className={styles.capTeamCode}>{p.teamCode}</span>
                                {isLeader && <span className={styles.capPillPurple}>CAP</span>}
                              </div>
                            </td>
                            <td className="tabular-nums">{p.innings}</td>
                            <td className="tabular-nums">{formatOversText(p.legalBalls)}</td>
                            <td className={`${styles.numPurple} tabular-nums`}>{p.wickets}</td>
                            <td className="tabular-nums">
                              {p.legalBalls > 0 ? p.economy.toFixed(2) : '0.00'}
                            </td>
                            <td className="tabular-nums">
                              {p.bestWickets}/{p.bestRuns}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
};

interface FixturesViewProps {
  roomState: RoomState;
  myTeamCode: string | null;
  onOpenMatch: (matchId: string, preferredTab?: 'MATCH' | 'SCORECARD') => void;
}

export const FixturesScrollView: React.FC<FixturesViewProps> = ({
  roomState,
  myTeamCode,
  onOpenMatch,
}) => {
  const fixtures: TournamentFixture[] = roomState.tournament?.fixtures || [];
  if (fixtures.length === 0) {
    return (
      <div className={styles.longScrollBody}>
        <div className={styles.scrollCardSection}>
          <h3 style={{ margin: 0, fontFamily: 'var(--font-display)', fontSize: '18px' }}>
            FIXTURES &amp; RESULTS
          </h3>
          <p className={styles.mutedText} style={{ marginTop: '6px' }}>
            No tournament fixtures scheduled.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.longScrollBody}>
      {fixtures.map((fx) => {
        const liveMatch = roomState.activeMatches?.[fx.matchId];
        const isLive = fx.status === 'IN_PROGRESS' && Boolean(liveMatch);
        const isDone = fx.status === 'COMPLETED' && Boolean(fx.result);
        const liveInnings = liveMatch ? resolveAuthoritativeInnings(liveMatch) : null;
        const involvesMe = Boolean(
          myTeamCode && (fx.teamACode === myTeamCode || fx.teamBCode === myTeamCode)
        );

        return (
          <article
            key={fx.matchId}
            className={`${styles.fixtureCard} ${isLive ? styles.fixtureLive : ''}`}
          >
            <div className={styles.fxTop}>
              <span className={styles.fxRound}>
                R{fx.roundNumber} · {fx.label.toUpperCase()}
              </span>
              <span
                className={`${styles.fxStatus} ${
                  isLive
                    ? styles.fxStatusLive
                    : isDone
                    ? styles.fxStatusDone
                    : styles.fxStatusWait
                }`}
              >
                {isLive ? 'LIVE' : fx.status}
              </span>
            </div>

            <div className={styles.fxTeams}>
              <span className={styles.fxTeam}>
                {fx.teamACode && <TeamCrest teamCode={fx.teamACode} size={22} />}
                <strong>{fx.teamACode || 'TBD'}</strong>
                {fx.teamACode && fx.teamACode === myTeamCode && (
                  <span className={styles.youTag}>YOU</span>
                )}
              </span>
              <span className={styles.fxVs}>VS</span>
              <span className={styles.fxTeam}>
                {fx.teamBCode && <TeamCrest teamCode={fx.teamBCode} size={22} />}
                <strong>{fx.teamBCode || 'TBD'}</strong>
                {fx.teamBCode && fx.teamBCode === myTeamCode && (
                  <span className={styles.youTag}>YOU</span>
                )}
              </span>
            </div>

            {isDone && fx.result && (
              <div className={styles.fxResBlock}>
                <div className={`${styles.fxResScores} tabular-nums`}>
                  <span>
                    {fx.teamACode} {formatTeamScoreSummary(fx.result.teamAScore)}
                  </span>
                  <span>
                    {fx.teamBCode} {formatTeamScoreSummary(fx.result.teamBScore)}
                  </span>
                </div>
                <div className={styles.fxMargin}>
                  <strong>{fx.result.marginText}</strong>
                  {fx.result.isSuperOverTieBreaker && (
                    <span className={styles.superOverPill}>SUPER OVER</span>
                  )}
                </div>
                {isDone && fx.result && (
                  <div className={styles.fxLiveRow}>
                    <span className={styles.fxPotm}>
                      <IconTrophy size={13} />
                      <span>
                        {fx.result.playerOfMatchName
                          ? `POTM: ${fx.result.playerOfMatchName}`
                          : 'Match Complete'}
                      </span>
                    </span>
                    <div className={styles.fxBtnPair}>
                      <button
                        type="button"
                        className={styles.fxSpectateBtn}
                        onClick={() => onOpenMatch(fx.matchId, 'SCORECARD')}
                      >
                        SCORECARD
                      </button>
                      <button
                        type="button"
                        className={styles.fxSecondaryBtn}
                        onClick={() => onOpenMatch(fx.matchId, 'MATCH')}
                      >
                        RESULT
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {isLive && liveMatch && (
              <div className={styles.fxLiveRow}>
                <span className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                  {liveMatch.turnState === 'XI_PREP'
                    ? 'Playing XI prep in progress'
                    : liveMatch.turnState === 'TOSS'
                    ? `${liveMatch.tossWinnerCode || 'Toss'} deciding Bat/Bowl`
                    : liveInnings
                    ? `${liveInnings.battingTeamCode} ${liveInnings.runs}/${liveInnings.wickets} (${formatOversText(liveInnings.legalBalls)} ov)`
                    : 'Match Live'}
                </span>
                <div className={styles.fxBtnPair}>
                  {liveMatch.innings1 && (
                    <button
                      type="button"
                      className={styles.fxSecondaryBtn}
                      onClick={() => onOpenMatch(fx.matchId, 'SCORECARD')}
                    >
                      SCORECARD
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.fxSpectateBtn}
                    onClick={() => onOpenMatch(fx.matchId, 'MATCH')}
                  >
                    {involvesMe ? 'OPEN MATCH' : 'SPECTATE'}
                  </button>
                </div>
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
};
