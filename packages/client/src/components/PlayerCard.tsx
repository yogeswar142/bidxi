import React, { useState } from 'react';
import { Player, AUCTION_SET_MAP } from '@ipl-mock-auction/shared';
import styles from './PlayerCard.module.css';
import { getPlayerArchetype, getPlayerTier, formatPriceLakhs, IPL_TEAM_COLORS, getReadableTeamTextColor } from '../utils/playerArchetype';
import { getCountryJerseyDataUri, getCountryJerseyPalette } from '../utils/countryJersey';
import { IconGavel, IconHomePin, IconPlane, IconStar } from './icons/BidIcons';

interface PlayerCardProps {
  player: Player;
  isSold?: boolean;
  isUnsold?: boolean;
  isUrgent?: boolean;
  soldTeamCode?: string | null;
  soldPriceLakhs?: number | null;
}

export const PlayerCard: React.FC<PlayerCardProps> = ({
  player,
  isSold = false,
  isUnsold = false,
  isUrgent = false,
  soldTeamCode = null,
  soldPriceLakhs = null,
}) => {
  const [viewMode, setViewMode] = useState<'AUTO' | 'CARD' | 'COMPACT'>('AUTO');
  const archetype = getPlayerArchetype(player);
  const tier = getPlayerTier(player);
  const jerseyUri = getCountryJerseyDataUri(player.name, player.country);
  const jerseyPalette = getCountryJerseyPalette(player.country);
  const soldColor = soldTeamCode ? getReadableTeamTextColor(soldTeamCode, '#F5C84B') : '#F5C84B';
  const hasLeadingTeam = Boolean(soldTeamCode && IPL_TEAM_COLORS[soldTeamCode]);
  const cardAccentColor = soldTeamCode
    ? getReadableTeamTextColor(soldTeamCode, archetype.badgeColor)
    : archetype.badgeColor;

  const tierClass =
    tier === 'MARQUEE'
      ? styles.tierMarquee
      : tier === 'TIER_1'
      ? styles.tier1
      : styles.tier2;

  const compactTierClass =
    tier === 'MARQUEE'
      ? styles.compactTierMarquee
      : tier === 'TIER_1'
      ? styles.compactTier1
      : styles.compactTier2;

  const wrapperClass = `${styles.cardWrapper} ${
    viewMode === 'CARD' ? styles.forceCard : viewMode === 'COMPACT' ? styles.forceCompact : ''
  }`;

  // Render stats telemetry for Full 3:4 Card
  const renderStats = () => {
    if (player.role === 'BOWLER') {
      const b = player.stats.iplBowling;
      return (
        <div className={styles.statsTelemetryGrid}>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>INNS</span>
            <span className={`${styles.statValue} tabular-nums`}>{b?.innings ?? 0}</span>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>WKTS</span>
            <span className={`${styles.statValue} tabular-nums`} style={{ color: 'var(--cyan-electric)' }}>
              {b?.wickets ?? 0}
            </span>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>ECON</span>
            <span className={`${styles.statValue} tabular-nums`}>{b?.economy ? b.economy.toFixed(2) : '-'}</span>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>AVG</span>
            <span className={`${styles.statValue} tabular-nums`}>{b?.average ? b.average.toFixed(1) : '-'}</span>
          </div>
        </div>
      );
    }

    if (player.role === 'ALL_ROUNDER') {
      const bat = player.stats.iplBatting;
      const bowl = player.stats.iplBowling;
      return (
        <div className={styles.statsTelemetryGrid}>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>RUNS</span>
            <span className={`${styles.statValue} tabular-nums`}>{bat?.runs ?? 0}</span>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>SR</span>
            <span className={`${styles.statValue} tabular-nums`}>{bat?.strikeRate ? bat.strikeRate.toFixed(0) : '-'}</span>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>WKTS</span>
            <span className={`${styles.statValue} tabular-nums`} style={{ color: 'var(--turf-bright)' }}>
              {bowl?.wickets ?? 0}
            </span>
          </div>
          <div className={styles.statItem}>
            <span className={styles.statLabel}>ECON</span>
            <span className={`${styles.statValue} tabular-nums`}>{bowl?.economy ? bowl.economy.toFixed(1) : '-'}</span>
          </div>
        </div>
      );
    }

    const bat = player.stats.iplBatting;
    return (
      <div className={styles.statsTelemetryGrid}>
        <div className={styles.statItem}>
          <span className={styles.statLabel}>INNS</span>
          <span className={`${styles.statValue} tabular-nums`}>{bat?.innings ?? 0}</span>
        </div>
        <div className={styles.statItem}>
          <span className={styles.statLabel}>RUNS</span>
          <span className={`${styles.statValue} tabular-nums`} style={{ color: 'var(--gold-bright)' }}>
            {bat?.runs ?? 0}
          </span>
        </div>
        <div className={styles.statItem}>
          <span className={styles.statLabel}>SR</span>
          <span className={`${styles.statValue} tabular-nums`}>{bat?.strikeRate ? bat.strikeRate.toFixed(1) : '-'}</span>
        </div>
        <div className={styles.statItem}>
          <span className={styles.statLabel}>AVG</span>
          <span className={`${styles.statValue} tabular-nums`}>{bat?.average ? bat.average.toFixed(1) : '-'}</span>
        </div>
      </div>
    );
  };

  // Render stats telemetry for Compact Box
  const renderCompactStats = () => {
    if (player.role === 'BOWLER') {
      const b = player.stats.iplBowling;
      return (
        <div className={styles.compactStatsGrid}>
          <div className={styles.compactStatItem}>
            <span className={styles.compactStatLabel}>INNS</span>
            <span className={`${styles.compactStatValue} tabular-nums`}>{b?.innings ?? 0}</span>
          </div>
          <div className={styles.compactStatItem}>
            <span className={styles.compactStatLabel}>WKTS</span>
            <span className={`${styles.compactStatValue} tabular-nums`} style={{ color: 'var(--cyan-electric)' }}>
              {b?.wickets ?? 0}
            </span>
          </div>
          <div className={styles.compactStatItem}>
            <span className={styles.compactStatLabel}>ECON</span>
            <span className={`${styles.compactStatValue} tabular-nums`}>{b?.economy ? b.economy.toFixed(2) : '-'}</span>
          </div>
          <div className={styles.compactStatItem}>
            <span className={styles.compactStatLabel}>AVG</span>
            <span className={`${styles.compactStatValue} tabular-nums`}>{b?.average ? b.average.toFixed(1) : '-'}</span>
          </div>
        </div>
      );
    }

    if (player.role === 'ALL_ROUNDER') {
      const bat = player.stats.iplBatting;
      const bowl = player.stats.iplBowling;
      return (
        <div className={styles.compactStatsGrid}>
          <div className={styles.compactStatItem}>
            <span className={styles.compactStatLabel}>RUNS</span>
            <span className={`${styles.compactStatValue} tabular-nums`}>{bat?.runs ?? 0}</span>
          </div>
          <div className={styles.compactStatItem}>
            <span className={styles.compactStatLabel}>SR</span>
            <span className={`${styles.compactStatValue} tabular-nums`}>{bat?.strikeRate ? bat.strikeRate.toFixed(0) : '-'}</span>
          </div>
          <div className={styles.compactStatItem}>
            <span className={styles.compactStatLabel}>WKTS</span>
            <span className={`${styles.compactStatValue} tabular-nums`} style={{ color: 'var(--turf-bright)' }}>
              {bowl?.wickets ?? 0}
            </span>
          </div>
          <div className={styles.compactStatItem}>
            <span className={styles.compactStatLabel}>ECON</span>
            <span className={`${styles.compactStatValue} tabular-nums`}>{bowl?.economy ? bowl.economy.toFixed(1) : '-'}</span>
          </div>
        </div>
      );
    }

    const bat = player.stats.iplBatting;
    return (
      <div className={styles.compactStatsGrid}>
        <div className={styles.compactStatItem}>
          <span className={styles.compactStatLabel}>INNS</span>
          <span className={`${styles.compactStatValue} tabular-nums`}>{bat?.innings ?? 0}</span>
        </div>
        <div className={styles.compactStatItem}>
          <span className={styles.compactStatLabel}>RUNS</span>
          <span className={`${styles.compactStatValue} tabular-nums`} style={{ color: 'var(--gold-bright)' }}>
            {bat?.runs ?? 0}
          </span>
        </div>
        <div className={styles.compactStatItem}>
          <span className={styles.compactStatLabel}>SR</span>
          <span className={`${styles.compactStatValue} tabular-nums`}>{bat?.strikeRate ? bat.strikeRate.toFixed(1) : '-'}</span>
        </div>
        <div className={styles.compactStatItem}>
          <span className={styles.compactStatLabel}>AVG</span>
          <span className={`${styles.compactStatValue} tabular-nums`}>{bat?.average ? bat.average.toFixed(1) : '-'}</span>
        </div>
      </div>
    );
  };

  return (
    <div className={wrapperClass}>
      {/* Optional mode override pill */}
      <div className={styles.modeSwitcherPill} role="group" aria-label="Player card layout mode">
        <button
          type="button"
          className={`${styles.modeSwitcherBtn} ${viewMode === 'AUTO' ? styles.modeSwitcherBtnActive : ''}`}
          onClick={() => setViewMode('AUTO')}
          title="Auto-responsive (Card on regular screens, Box on small dimensions)"
        >
          AUTO
        </button>
        <button
          type="button"
          className={`${styles.modeSwitcherBtn} ${viewMode === 'CARD' ? styles.modeSwitcherBtnActive : ''}`}
          onClick={() => setViewMode('CARD')}
          title="Force 3:4 portrait card"
        >
          CARD
        </button>
        <button
          type="button"
          className={`${styles.modeSwitcherBtn} ${viewMode === 'COMPACT' ? styles.modeSwitcherBtnActive : ''}`}
          onClick={() => setViewMode('COMPACT')}
          title="Force compact rectangular telemetry box"
        >
          BOX
        </button>
      </div>

      {/* =========================================================================
         1. FULL 3:4 PORTRAIT HERO CARD
         ========================================================================= */}
      <div
        className={`${styles.fullCardView} ${tierClass}`}
        style={{
          boxShadow: hasLeadingTeam
            ? `0 24px 64px rgba(0, 0, 0, 0.9), 0 0 56px ${cardAccentColor}88, 0 0 22px ${cardAccentColor}66, inset 0 1px 0 rgba(255, 255, 255, 0.34)`
            : `0 22px 54px rgba(0, 0, 0, 0.88), 0 0 32px ${cardAccentColor}44, inset 0 1px 0 rgba(255, 255, 255, 0.28)`,
        }}
      >
        <div
          className={styles.metallicBezel}
          style={{ borderColor: hasLeadingTeam ? `${cardAccentColor}cc` : `${cardAccentColor}66` }}
          aria-hidden="true"
        />
        {isUrgent && !isSold && !isUnsold && (
          <div className={styles.urgentRimPulse} aria-hidden="true" />
        )}
        <div
          className={styles.jerseyBackdrop}
          style={{
            background: hasLeadingTeam
              ? `radial-gradient(circle at 50% 42%, ${cardAccentColor}58 0%, ${jerseyPalette.glow} 34%, rgba(8, 15, 32, 0.94) 70%, rgba(4, 7, 15, 0.99) 100%)`
              : `radial-gradient(circle at 50% 42%, ${cardAccentColor}36 0%, ${jerseyPalette.glow} 28%, rgba(8, 15, 32, 0.94) 68%, rgba(4, 7, 15, 0.99) 100%)`,
          }}
        >
          <div className={styles.cardFloodlightBeam} />
          <img
            src={jerseyUri}
            alt={`${player.name} (${player.country}) jersey`}
            className={styles.jerseyImage}
            loading="eager"
          />
        </div>

        {tier === 'MARQUEE' && <div className={styles.marqueeCornerFrame} aria-hidden="true" />}

        <div className={styles.topScrim} />
        <div className={styles.bottomScrim} />

        <div className={styles.cardHeader}>
          <div className={styles.roleGroup}>
            <div className={styles.roleBadge}>
              <span
                className={styles.roleDot}
                style={{ backgroundColor: archetype.badgeColor }}
                aria-hidden="true"
              />
              <span>{player.subRole || archetype.badgeLabel}</span>
            </div>
            {player.auctionSet && (
              <div
                className={styles.setTagBadge}
                title={`${player.auctionSet}: ${AUCTION_SET_MAP[player.auctionSet]?.name || ''}`}
              >
                SET {player.auctionSet}
              </div>
            )}
          </div>

          <div className={styles.ratingBadge}>
            <span className={`${styles.ratingValue} tabular-nums`}>{player.auction.overallRating}</span>
            <span className={styles.ratingUnit}>OVR</span>
          </div>
        </div>

        <div className={styles.cardFooter}>
          <div className={styles.metaRow}>
            <span className={styles.countryTag}>
              {player.isOverseas ? (
                <IconPlane size={12} className={styles.metaIcon} />
              ) : (
                <IconHomePin size={12} className={styles.metaIcon} />
              )}
              <span>{player.country} · {player.age} YRS</span>
            </span>
            <span className={`${styles.basePriceTag} tabular-nums`}>
              BASE: {formatPriceLakhs(player.auction.basePriceLakhs)}
            </span>
          </div>

          <h2 className={styles.playerName} title={player.name}>{player.name}</h2>

          {renderStats()}
        </div>

        {/* SOLD Stamp Overlay */}
        {isSold && (
          <div className={styles.soldOverlay}>
            <div
              className={styles.soldShockwave}
              style={{ borderColor: soldColor }}
            />
            <div
              className={styles.soldStamp}
              style={{
                borderColor: soldColor,
                boxShadow: `0 16px 44px rgba(0, 0, 0, 0.92), 0 0 32px ${soldColor}66`,
              }}
            >
              <div
                className={styles.soldStampInner}
                style={{ borderColor: `${soldColor}77` }}
              >
                <div className={styles.soldStampHeader} style={{ color: soldColor }}>
                  <IconGavel size={24} className={styles.soldGavelSvg} />
                  <span className={styles.soldStampTitle}>
                    SOLD
                  </span>
                </div>

                {(soldTeamCode || soldPriceLakhs != null) && (
                  <div className={styles.soldStampFooter}>
                    {soldTeamCode && (
                      <span
                        className={styles.soldFranchiseTag}
                        style={{
                          backgroundColor: `${soldColor}22`,
                          borderColor: soldColor,
                          color: '#ffffff',
                        }}
                      >
                        <span
                          className={styles.soldTeamDot}
                          style={{ backgroundColor: soldColor }}
                        />
                        {soldTeamCode}
                      </span>
                    )}
                    {soldPriceLakhs != null && (
                      <span className={`${styles.soldPriceTag} tabular-nums`}>
                        {formatPriceLakhs(soldPriceLakhs)}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* UNSOLD Stamp Overlay */}
        {isUnsold && (
          <div className={styles.unsoldOverlay}>
            <div className={styles.unsoldStamp}>
              <div className={styles.unsoldStampInner}>
                <div className={styles.unsoldStampText}>UNSOLD</div>
                <div className={styles.unsoldSubtext}>PASSED LOT</div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* =========================================================================
         2. COMPACT RECTANGULAR TELEMETRY BOX
         ========================================================================= */}
      <div className={`${styles.compactBoxView} ${compactTierClass}`}>
        <div className={styles.compactTopBar}>
          <div className={styles.compactMetaGroup}>
            <span className={styles.compactRoleBadge}>
              <span
                className={styles.roleDot}
                style={{ backgroundColor: archetype.badgeColor }}
                aria-hidden="true"
              />
              <span>{player.subRole || archetype.badgeLabel}</span>
            </span>
            {player.auctionSet && (
              <span
                className={styles.compactSetBadge}
                title={`${player.auctionSet}: ${AUCTION_SET_MAP[player.auctionSet]?.name || ''}`}
              >
                SET {player.auctionSet}
              </span>
            )}
            <span className={styles.compactCountryTag}>
              {player.isOverseas ? (
                <IconPlane size={11} className={styles.metaIcon} />
              ) : (
                <IconHomePin size={11} className={styles.metaIcon} />
              )}
              <span>{player.country} · {player.age}Y</span>
            </span>
          </div>

          <div className={styles.compactRightGroup}>
            <span className={`${styles.compactBasePrice} tabular-nums`}>
              BASE: {formatPriceLakhs(player.auction.basePriceLakhs)}
            </span>
            <div className={styles.compactRatingBadge}>
              <span className={`${styles.compactRatingValue} tabular-nums`}>{player.auction.overallRating}</span>
              <span className={styles.compactRatingUnit}>OVR</span>
            </div>
          </div>
        </div>

        <div className={styles.compactNameRow}>
          <h2 className={styles.compactPlayerName}>{player.name}</h2>
          {tier === 'MARQUEE' && (
            <span className={styles.compactMarqueeTag}>
              <IconStar size={11} />
              <span>MARQUEE</span>
            </span>
          )}
        </div>

        {renderCompactStats()}

        {isSold && (
          <div
            className={styles.compactSoldBanner}
            style={{
              borderColor: soldColor,
              backgroundColor: `${soldColor}20`,
            }}
          >
            <span className={styles.compactSoldText} style={{ color: soldColor }}>
              <IconGavel size={13} />
              <span>SOLD to {soldTeamCode || 'FRANCHISE'} for {soldPriceLakhs != null ? formatPriceLakhs(soldPriceLakhs) : ''}</span>
            </span>
          </div>
        )}

        {isUnsold && (
          <div className={styles.compactUnsoldBanner}>
            <span className={styles.compactUnsoldText}>UNSOLD · PASSED LOT</span>
          </div>
        )}
      </div>
    </div>
  );
};
