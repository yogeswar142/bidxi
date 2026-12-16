import React, { useState, useMemo } from 'react';
import styles from './SquadPitchView.module.css';
import { Player, RoomState } from '@ipl-mock-auction/shared';
import { AuthenticatedUser } from '../discord/sdk';
import { formatPriceLakhs, getReadableTeamTextColor } from '../utils/playerArchetype';
import { getTeamJerseyDataUri } from '../utils/countryJersey';
import { PastAuctionRecord } from '../utils/pastAuctions';
import {
  IconBat,
  IconBolt,
  IconFlame,
  IconGloves,
  IconPlane,
  IconPrev,
  IconSpin,
  IconStadium,
  IconStar,
} from './icons/BidIcons';

function formatSquadRole(role: Player['role']): string {
  switch (role) {
    case 'ALL_ROUNDER':
      return 'All-rounder';
    case 'WICKET_KEEPER':
      return 'Wicketkeeper';
    case 'BATTER':
      return 'Batter';
    case 'BOWLER':
      return 'Bowler';
    default:
      return role;
  }
}

function renderRoleIcon(player: Player) {
  if (player.role === 'BATTER') return <IconBat size={11} />;
  if (player.role === 'WICKET_KEEPER') return <IconGloves size={11} />;
  if (player.role === 'ALL_ROUNDER') return <IconBolt size={11} />;
  if (player.subRole?.toUpperCase().includes('SPIN')) return <IconSpin size={11} />;
  return <IconFlame size={11} />;
}

const GhostJerseySvg: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 100 100" className={className} aria-hidden="true">
    <path
      d="M39 12Q29 14 24 18L25 43Q28 57 24 87Q50 91 76 87Q72 57 75 43L76 18L61 12Z"
      fill="rgba(148, 163, 184, 0.08)"
      stroke="rgba(148, 163, 184, 0.42)"
      strokeWidth="2.4"
      strokeDasharray="5 3"
    />
    <path
      d="M36 13L23 18Q19 20 6 39L21 49L26 42Q25 24 36 13M64 13L77 18Q81 20 94 39L79 49L74 42Q75 24 64 13"
      fill="rgba(148, 163, 184, 0.06)"
      stroke="rgba(148, 163, 184, 0.35)"
      strokeWidth="2.2"
      strokeDasharray="4 3"
    />
    <path d="M38 12Q50 24 62 12" fill="none" stroke="rgba(148, 163, 184, 0.45)" strokeWidth="2.2" />
  </svg>
);

interface SquadPitchViewProps {
  players: Player[];
  user?: AuthenticatedUser | null;
  roomState?: RoomState | null;
  pastAuction?: PastAuctionRecord | null;
  backLabel?: string;
  onBack?: () => void;
  onBackToAuction?: () => void;
}

interface FranchiseDef {
  code: string;
  name: string;
  color: string;
}

const IPL_TEAMS: FranchiseDef[] = [
  { code: 'CSK', name: 'Chennai Super Kings', color: '#FBBF24' },
  { code: 'MI', name: 'Mumbai Indians', color: '#2563EB' },
  { code: 'RCB', name: 'Royal Challengers Bengaluru', color: '#DC2626' },
  { code: 'KKR', name: 'Kolkata Knight Riders', color: '#7C3AED' },
  { code: 'RR', name: 'Rajasthan Royals', color: '#EC4899' },
  { code: 'SRH', name: 'Sunrisers Hyderabad', color: '#F97316' },
  { code: 'GT', name: 'Gujarat Titans', color: '#1E3A8A' },
  { code: 'LSG', name: 'Lucknow Super Giants', color: '#06B6D4' },
  { code: 'DC', name: 'Delhi Capitals', color: '#1D4ED8' },
  { code: 'PK', name: 'Punjab Kings', color: '#B91C1C' },
];

export const SquadPitchView: React.FC<SquadPitchViewProps> = ({
  players,
  user,
  roomState,
  pastAuction,
  backLabel,
  onBack,
  onBackToAuction,
}) => {
  // Determine user's owned team
  const myTeamCode = useMemo(() => {
    if (pastAuction) return pastAuction.teamCode;
    if (!user || !roomState?.teamAssignments) return null;
    return Object.entries(roomState.teamAssignments).find(([_, uid]) => uid === user.id)?.[0] || null;
  }, [pastAuction, user, roomState]);

  const [selectedTeam, setSelectedTeam] = useState<string>(pastAuction?.teamCode || myTeamCode || 'CSK');
  const [mobileTab, setMobileTab] = useState<'BAT' | 'MID' | 'BOWL'>('BAT');

  // Keep selectedTeam synced with user's team or past auction if changed
  React.useEffect(() => {
    if (pastAuction?.teamCode) {
      setSelectedTeam(pastAuction.teamCode);
    } else if (myTeamCode) {
      setSelectedTeam(myTeamCode);
    }
  }, [pastAuction, myTeamCode]);

  const isPastRecord = Boolean(pastAuction);
  const isLiveAuction = Boolean(roomState && roomState.teamRosters);
  const activeRoster = roomState?.teamRosters?.[selectedTeam] ?? pastAuction?.teamRosters?.[selectedTeam];

  // If live/archived room has teamRosters, use real acquired players (never IRL default sample teams);
  // only fall back to sample IPL players in pure sample preview mode (no roomState and no pastAuction).
  const signedItems = useMemo(() => {
    if (activeRoster) {
      return activeRoster.players || [];
    }
    if (isPastRecord && pastAuction) {
      if (selectedTeam === pastAuction.teamCode) {
        return pastAuction.players || [];
      }
      return [];
    }
    if (isLiveAuction) {
      return [];
    }
    // Practice preview fallback: filter sample franchise players
    return players
      .filter((p) => p.iplTeams.includes(selectedTeam))
      .slice(0, 11)
      .map((p) => ({ player: p, priceLakhs: p.auction.basePriceLakhs }));
  }, [activeRoster, isPastRecord, pastAuction, isLiveAuction, selectedTeam, players]);

  // Group into tactical formation slots
  const batters = signedItems.filter((item) => item.player.role === 'BATTER');
  const middleOrder = signedItems.filter(
    (item) => item.player.role === 'ALL_ROUNDER' || item.player.role === 'WICKET_KEEPER'
  );
  const bowlers = signedItems.filter((item) => item.player.role === 'BOWLER');

  // Compute metrics
  const maxSquadLimit =
    roomState?.config?.maxSquadSize ??
    pastAuction?.config?.maxSquadSize ??
    roomState?.config?.minSquadSize ??
    pastAuction?.config?.minSquadSize ??
    18;
  const targetSquad = maxSquadLimit;
  const overseasLimit = roomState?.config?.maxOverseas ?? pastAuction?.config?.maxOverseas ?? 8;
  const overseasCount = signedItems.filter(
    (item) => item.player.country !== 'India' && item.player.country !== 'IND'
  ).length;

  const maxPurseCr = roomState?.config?.startingPurseCr ?? pastAuction?.startingPurseCr ?? 100;
  const purseRemainingCr = activeRoster
    ? (activeRoster.purseRemainingLakhs / 100).toFixed(2)
    : isPastRecord && pastAuction && selectedTeam === pastAuction.teamCode
    ? (pastAuction.purseRemainingLakhs / 100).toFixed(2)
    : maxPurseCr.toFixed(2);

  const totalSpentLakhs = signedItems.reduce((acc, curr) => acc + curr.priceLakhs, 0);
  const totalSpentCr = (totalSpentLakhs / 100).toFixed(2);

  const avgRating = signedItems.length
    ? Math.round(
        signedItems.reduce((acc, curr) => acc + curr.player.auction.overallRating, 0) /
          signedItems.length
      )
    : 0;

  const currentFranchise = IPL_TEAMS.find((t) => t.code === selectedTeam) || IPL_TEAMS[0];
  const currentAccent = getReadableTeamTextColor(currentFranchise.code, currentFranchise.color);
  const purseRatio = Math.max(0, Math.min(1, parseFloat(purseRemainingCr) / maxPurseCr));
  const pursePercent = Math.round(purseRatio * 100);

  // Dynamic category formation & open slot counts scaled to mode capacity
  const formationCapacity = isPastRecord
    ? signedItems.length
    : isLiveAuction
    ? maxSquadLimit
    : 11;
  const remainingCapacity = Math.max(0, formationCapacity - signedItems.length);
  const baseTargets =
    isLiveAuction && formationCapacity <= 5
      ? { bat: 2, mid: 2, bowl: 1 }
      : { bat: 3, mid: 4, bowl: 4 };

  let openRemaining = isPastRecord ? 0 : remainingCapacity;
  const openBatSlots = Math.min(openRemaining, Math.max(0, baseTargets.bat - batters.length));
  openRemaining -= openBatSlots;
  const openMidSlots = Math.min(openRemaining, Math.max(0, baseTargets.mid - middleOrder.length));
  openRemaining -= openMidSlots;
  const openBowlSlots = Math.min(openRemaining, Math.max(0, baseTargets.bowl - bowlers.length));

  const batSlotCount = batters.length + openBatSlots;
  const midSlotCount = middleOrder.length + openMidSlots;
  const bowlSlotCount = bowlers.length + openBowlSlots;

  // Continuous display slot numbering across the three zones (presentation only)
  const batSlotOffset = 1;
  const midSlotOffset = batSlotOffset + batSlotCount;
  const bowlSlotOffset = midSlotOffset + midSlotCount;

  const getZoneGridCols = (slotCount: number): number => {
    if (slotCount <= 1) return 1;
    if (slotCount <= 4) return slotCount;
    if (slotCount === 5) return 5;
    if (slotCount === 6) return 3;
    if (slotCount <= 8) return 4;
    return 5;
  };

  const renderPitchZone = (
    zoneKey: 'bat' | 'mid' | 'bowl',
    zoneTitle: string,
    items: Array<{ player: Player; priceLakhs: number }>,
    totalSlots: number,
    slotOffset: number,
    emptyRoleLabel: string,
    zoneEmptyIcon: React.ReactNode,
    isMobileActive: boolean
  ) => (
    <section
      className={`${styles.pitchZone} ${isMobileActive ? styles.pitchZoneMobileActive : ''}`}
      aria-label={zoneTitle}
    >
      <div className={styles.zoneHeader}>
        <span className={styles.zoneTitle}>{zoneTitle}</span>
        <span className={`${styles.zoneCount} tabular-nums`}>{items.length} Signed</span>
      </div>

      {totalSlots === 0 ? (
        <div className={styles.zoneEmptyNote}>No players in this unit</div>
      ) : (
        <div
          className={styles.tokensWrap}
          style={{ '--zone-cols': getZoneGridCols(totalSlots) } as React.CSSProperties}
        >
          {Array.from({ length: totalSlots }).map((_, idx) => {
          const item = items[idx];
          const slotNum = idx + slotOffset;

          if (item) {
            const isOverseas = item.player.country !== 'India' && item.player.country !== 'IND';
            const roleLabel = formatSquadRole(item.player.role);
            const jerseyUri = getTeamJerseyDataUri(item.player.name, selectedTeam, false);

            return (
              <div
                key={item.player.id}
                className={styles.playerToken}
                style={{ '--team-accent': currentAccent } as React.CSSProperties}
              >
                <div className={styles.tokenTopRow}>
                  <span className={`${styles.tokenSlotTag} tabular-nums`}>#{slotNum}</span>
                  <div className={styles.tokenTopRight}>
                    {isOverseas && (
                      <span className={styles.tokenOverseasTag} title={`Overseas (${item.player.country})`}>
                        <IconPlane size={10} />
                      </span>
                    )}
                    <span className={`${styles.tokenOvrBadge} tabular-nums`}>
                      {item.player.auction.overallRating}
                    </span>
                  </div>
                </div>

                <div className={styles.tokenBodyRow}>
                  <div className={styles.tokenJerseyWrap}>
                    <img
                      src={jerseyUri}
                      alt={`${item.player.name} jersey`}
                      className={styles.tokenJerseyImg}
                      loading="eager"
                    />
                  </div>

                  <div className={styles.tokenInfoCol}>
                    <div className={styles.tokenName} title={item.player.name}>
                      {item.player.name}
                    </div>
                    <div className={styles.tokenMetaLine}>
                      <span className={styles.tokenRolePill}>
                        {renderRoleIcon(item.player)}
                        <span>{roleLabel}</span>
                      </span>
                      {isOverseas && (
                        <span className={styles.tokenCountryTag} title="Overseas">
                          <IconPlane size={10} />
                          <span>{item.player.country}</span>
                        </span>
                      )}
                    </div>
                    <div className={`${styles.tokenPrice} tabular-nums`}>
                      {formatPriceLakhs(item.priceLakhs)}
                    </div>
                  </div>
                </div>
              </div>
            );
          }

          return (
            <div key={`empty-${zoneKey}-${idx}`} className={`${styles.playerToken} ${styles.ghostToken}`}>
              <div className={styles.tokenTopRow}>
                <span className={`${styles.tokenSlotTag} tabular-nums`}>#{slotNum}</span>
                <span className={styles.ghostStatusTag}>OPEN</span>
              </div>

              <div className={styles.tokenBodyRow}>
                <div className={styles.tokenJerseyWrap}>
                  <GhostJerseySvg className={styles.ghostJerseyImg} />
                </div>

                <div className={styles.tokenInfoCol}>
                  <div className={styles.ghostRoleNeeded}>
                    {zoneEmptyIcon}
                    <span>{emptyRoleLabel}</span>
                  </div>
                  <div className={styles.ghostSubLabel}>Awaiting Bid</div>
                </div>
              </div>
            </div>
          );
        })}
        </div>
      )}
    </section>
  );

  return (
    <div className={styles.pitchContainer}>
      <div className={styles.scrim} />

      <div className={styles.content}>
        {/* Top Command Header + Larger Franchise Selector Chips */}
        <div className={styles.topBar}>
          <div className={styles.topHeaderLeft}>
            {(onBack || onBackToAuction) && (
              <button
                type="button"
                className={styles.backBtn}
                onClick={onBack || onBackToAuction}
              >
                <IconPrev size={14} />
                <span>{(backLabel || (onBackToAuction ? 'AUCTION' : 'HOME')).replace(/^←\s*/, '')}</span>
              </button>
            )}
            <div className={styles.mobileTitleCompact}>
              {pastAuction ? `[${pastAuction.roomCode}] ` : ''}
              {currentFranchise.name} ({currentFranchise.code})
            </div>
          </div>

          <div className={styles.teamSelectorBar} role="tablist" aria-label="Select franchise">
            {IPL_TEAMS.map((team) => {
              const isSelected = team.code === selectedTeam;
              const isMyTeam = team.code === myTeamCode;
              const teamPlayerCount = roomState?.teamRosters?.[team.code]?.players?.length ?? 0;
              const accent = getReadableTeamTextColor(team.code, team.color);

              return (
                <button
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  key={team.code}
                  className={`${styles.teamChip} ${isSelected ? styles.teamChipSelected : ''}`}
                  onClick={() => setSelectedTeam(team.code)}
                  style={
                    {
                      '--chip-color': team.color,
                      '--chip-accent': accent,
                    } as React.CSSProperties
                  }
                >
                  <span className={styles.teamChipSwatch} style={{ backgroundColor: team.color }} />
                  <span className={styles.teamChipCode}>{team.code}</span>
                  {isMyTeam && <IconStar size={12} className={styles.myTeamStar} />}
                  {isLiveAuction && (
                    <span className={`${styles.teamCountTag} tabular-nums`}>{teamPlayerCount}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Mobile Quick Franchise Telemetry + 3 Formation Tabs */}
        <div className={styles.mobileTelemetryStrip}>
          <div className={styles.mobilePurseGroup}>
            <span className={styles.mobileTelLabel}>PURSE LEFT</span>
            <span className={`${styles.mobileTelVal} tabular-nums`}>₹{purseRemainingCr} Cr</span>
          </div>
          <div className={styles.mobileTelDiv} />
          <div className={styles.mobileTelStat}>
            <span className={styles.mobileTelLabel}>ROSTER</span>
            <span className={`${styles.mobileTelVal} tabular-nums`}>{signedItems.length}/{targetSquad}</span>
          </div>
          <div className={styles.mobileTelStat}>
            <span className={styles.mobileTelLabel}>OVERSEAS</span>
            <span
              className={`${styles.mobileTelVal} tabular-nums`}
              style={{ color: overseasCount > overseasLimit ? 'var(--red-hammer)' : 'var(--cyan-electric)' }}
            >
              {overseasCount}/{overseasLimit}
            </span>
          </div>
          <div className={styles.mobileTelStat}>
            <span className={styles.mobileTelLabel}>OVR</span>
            <span className={`${styles.mobileTelVal} tabular-nums`}>{avgRating > 0 ? avgRating : '—'}</span>
          </div>
        </div>

        <div className={styles.mobilePositionTabs}>
          <button
            type="button"
            className={`${styles.mobilePosBtn} ${mobileTab === 'BAT' ? styles.mobilePosBtnActive : ''}`}
            onClick={() => setMobileTab('BAT')}
          >
            TOP ORDER ({batters.length})
          </button>
          <button
            type="button"
            className={`${styles.mobilePosBtn} ${mobileTab === 'MID' ? styles.mobilePosBtnActive : ''}`}
            onClick={() => setMobileTab('MID')}
          >
            MIDDLE ORDER ({middleOrder.length})
          </button>
          <button
            type="button"
            className={`${styles.mobilePosBtn} ${mobileTab === 'BOWL' ? styles.mobilePosBtnActive : ''}`}
            onClick={() => setMobileTab('BOWL')}
          >
            BOWLING ({bowlers.length})
          </button>
        </div>

        {/* Desktop ~70% Pitch Centerpiece + ~30% Team Telemetry Sidebar */}
        <div className={styles.arenaLayout}>
          {/* Left: Top-Down Floodlit Cricket Oval Centerpiece */}
          <div
            className={styles.pitchCanvas}
            style={{ '--team-accent': currentAccent } as React.CSSProperties}
          >
            <div className={styles.pitchBackdropOverlay} aria-hidden="true" />
            <div className={styles.pitchCreaseGlow} aria-hidden="true" />

            {signedItems.length === 0 && isLiveAuction ? (
              <div className={styles.emptyStateOnPitch}>
                <div className={styles.emptyIcon}>
                  <IconStadium size={42} />
                </div>
                <h3 className={styles.emptyHeading}>No Players Acquired Yet</h3>
                <p className={styles.emptyText}>
                  {roomState?.phase === 'LOBBY'
                    ? `${currentFranchise.name} has no signings yet — the auction hasn't started. Once the host starts from the lobby, every signed player will appear here.`
                    : `${currentFranchise.name} has not signed any players in this auction yet.${
                        onBackToAuction
                          ? ' Return to the auction stage and place bids on upcoming lots to build your squad!'
                          : ''
                      }`}
                </p>
                {(onBackToAuction || onBack) && (
                  <button
                    type="button"
                    className={styles.emptyActionBtn}
                    onClick={onBackToAuction || onBack}
                  >
                    <IconBolt size={15} />
                    <span>
                      {onBackToAuction
                        ? 'GO TO LIVE AUCTION'
                        : roomState?.phase === 'LOBBY'
                        ? 'BACK TO LOBBY'
                        : 'GO BACK'}
                    </span>
                  </button>
                )}
              </div>
            ) : (
              <div className={styles.pitchScrollArea}>
                <div className={styles.pitchZonesStack}>
                  {renderPitchZone(
                    'bat',
                    'TOP ORDER BATTERS',
                    batters,
                    batSlotCount,
                    batSlotOffset,
                    'Open Batter Slot',
                    <IconBat size={12} />,
                    mobileTab === 'BAT'
                  )}
                  {renderPitchZone(
                    'mid',
                    'MIDDLE ORDER & ALL-ROUNDERS',
                    middleOrder,
                    midSlotCount,
                    midSlotOffset,
                    'Open All-rounder / Keeper Slot',
                    <IconBolt size={12} />,
                    mobileTab === 'MID'
                  )}
                  {renderPitchZone(
                    'bowl',
                    'SPECIALIST BOWLING ATTACK',
                    bowlers,
                    bowlSlotCount,
                    bowlSlotOffset,
                    'Open Bowler Slot',
                    <IconFlame size={12} />,
                    mobileTab === 'BOWL'
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Right (~30%): Franchise Overview & Purse Meter Sidebar */}
          <aside className={styles.franchiseSidebar} aria-label="Franchise telemetry">
            <div className={styles.sidebarInner}>
              <div
                className={styles.sidebarFranchiseCard}
                style={{ borderTopColor: currentFranchise.color }}
              >
              <div className={styles.sidebarBadgeRow}>
                <div
                  className={styles.sidebarCrestBadge}
                  style={{
                    backgroundColor: currentFranchise.color,
                    color: '#ffffff',
                  }}
                >
                  {currentFranchise.code}
                </div>
                {pastAuction && (
                  <span className={styles.sidebarRoomPill}>ROOM {pastAuction.roomCode}</span>
                )}
                {myTeamCode === currentFranchise.code && (
                  <span className={styles.sidebarOwnerPill}>
                    <IconStar size={11} /> YOUR SQUAD
                  </span>
                )}
              </div>

              <h1 className={styles.sidebarTeamTitle}>{currentFranchise.name}</h1>
              <div className={styles.sidebarSubline}>
                <span>{currentFranchise.code} FRANCHISE OVERVIEW</span>
              </div>
            </div>

            <div className={styles.sidebarPurseCard}>
              <div className={styles.purseHeaderRow}>
                <span className={styles.purseCardLabel}>PURSE REMAINING</span>
                <span className={`${styles.pursePctBadge} tabular-nums`}>{pursePercent}% LEFT</span>
              </div>
              <div className={`${styles.purseBigValue} tabular-nums`}>₹ {purseRemainingCr} Cr</div>
              <div className={styles.purseMeterTrack} aria-hidden="true">
                <div
                  className={styles.purseMeterFill}
                  style={{
                    transform: `scaleX(${purseRatio})`,
                    backgroundColor: currentAccent,
                  }}
                />
              </div>
              <div className={styles.purseSubFooter}>
                <span>TOTAL SPENT</span>
                <strong className="tabular-nums" style={{ color: 'var(--turf-bright)' }}>
                  ₹ {totalSpentCr} Cr
                </strong>
              </div>
            </div>

            <div className={styles.sidebarMetricsGrid}>
              <div className={styles.sidebarMetricTile}>
                <span className={styles.metricTileLabel}>ROSTER</span>
                <span className={`${styles.metricTileValue} tabular-nums`}>
                  {signedItems.length} <span className={styles.metricTileDenom}>/ {targetSquad}</span>
                </span>
              </div>

              <div className={styles.sidebarMetricTile}>
                <span className={styles.metricTileLabel}>OVERSEAS</span>
                <span
                  className={`${styles.metricTileValue} tabular-nums`}
                  style={{ color: overseasCount > overseasLimit ? 'var(--red-hammer)' : 'var(--cyan-electric)' }}
                >
                  {overseasCount} <span className={styles.metricTileDenom}>/ {overseasLimit}</span>
                </span>
              </div>

              <div className={styles.sidebarMetricTile}>
                <span className={styles.metricTileLabel}>AVG RATING</span>
                <span className={`${styles.metricTileValue} tabular-nums`} style={{ color: 'var(--gold-bright)' }}>
                  {avgRating > 0 ? `${avgRating} OVR` : '—'}
                </span>
              </div>

              <div className={styles.sidebarMetricTile}>
                <span className={styles.metricTileLabel}>SIGNED</span>
                <span className={`${styles.metricTileValue} tabular-nums`}>
                  {signedItems.length} {signedItems.length === 1 ? 'Player' : 'Players'}
                </span>
              </div>
            </div>

            <div className={styles.sidebarBreakdownCard}>
              <div className={styles.breakdownHeader}>UNIT BALANCE</div>
              <div className={styles.breakdownRow}>
                <span className={styles.breakdownLabel}>
                  <IconBat size={12} /> Top Order Batters
                </span>
                <span className={`${styles.breakdownVal} tabular-nums`}>{batters.length}</span>
              </div>
              <div className={styles.breakdownRow}>
                <span className={styles.breakdownLabel}>
                  <IconBolt size={12} /> All-rounders &amp; Wicketkeepers
                </span>
                <span className={`${styles.breakdownVal} tabular-nums`}>{middleOrder.length}</span>
              </div>
                <div className={styles.breakdownRow}>
                  <span className={styles.breakdownLabel}>
                    <IconFlame size={12} /> Specialist Bowlers
                  </span>
                  <span className={`${styles.breakdownVal} tabular-nums`}>{bowlers.length}</span>
                </div>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
};
