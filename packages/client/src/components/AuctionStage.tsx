import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Player,
  RoomState,
  TeamRatingResult,
  buildAuctionLotSequence,
  AUCTION_SET_MAP,
  MIN_PLAYER_BASE_PRICE_LAKHS,
  getDefaultBidIncrementLakhs,
  getQuickBidIncrementsLakhs,
  getNextBidAmountLakhs,
  calculateMaxAllowedBidLakhs,
  evaluateRoomTeamRatings,
  evaluateTeamAuctionEligibilityWarning,
  evaluateTournamentRoomEligibility,
} from '@ipl-mock-auction/shared';
import styles from './AuctionStage.module.css';
import { PlayerCard } from './PlayerCard';
import { formatPriceLakhs, IPL_TEAM_COLORS, IPL_TEAM_FULL_NAMES, getReadableTeamTextColor } from '../utils/playerArchetype';
import { AuthenticatedUser, isRunningInDiscord } from '../discord/sdk';
import { RoomClient } from '../ws/roomClient';
import { audioManager } from '../utils/audioManager';
import { logClientPaintTiming } from '../utils/syncDebug';
import {
  IconAlert,
  IconBalance,
  IconBat,
  IconBolt,
  IconCheck,
  IconClock,
  IconClose,
  IconCrown,
  IconFlame,
  IconGavel,
  IconGloves,
  IconHistory,
  IconHome,
  IconList,
  IconMail,
  IconNext,
  IconNextSet,
  IconPause,
  IconPlay,
  IconPrev,
  IconReset,
  IconShield,
  IconSkip,
  IconSpin,
  IconStar,
  IconStop,
  IconTrophy,
  IconVote,
} from './icons/BidIcons';

interface AuctionStageProps {
  players: Player[];
  user?: AuthenticatedUser | null;
  roomClient?: RoomClient | null;
  roomState?: RoomState | null;
  isHost?: boolean;
  wsConnected?: boolean;
  onStartTournament?: () => void;
  onViewSquadPitch?: () => void;
  onReturnHome?: () => void;
}

export const AuctionStage: React.FC<AuctionStageProps> = ({
  players,
  user,
  roomClient,
  roomState,
  isHost: isHostProp,
  wsConnected,
  onStartTournament,
  onViewSquadPitch,
  onReturnHome,
}) => {
  const [mobileDrawer, setMobileDrawer] = useState<'NONE' | 'FEED' | 'WAR_ROOM'>('NONE');
  const [showEndConfirm, setShowEndConfirm] = useState(false);
  const [showUpcomingModal, setShowUpcomingModal] = useState(false);
  const [upcomingSetFilter, setUpcomingSetFilter] = useState<string>('ALL');
  const [selectedRankTeam, setSelectedRankTeam] = useState<string | null>(null);
  const [hostTimerNotice, setHostTimerNotice] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // If roomState is provided, stay in multiplayer/archived state (even if currentLot is absent on completed rooms)
  const isMultiplayer = Boolean(roomState);
  const hasConnectedDiscord =
    isRunningInDiscord ||
    user?.accountType === 'discord' ||
    Boolean(user?.id?.startsWith('dsc_'));

  // Practice Mode Simulation State
  const [soloIndex, setSoloIndex] = useState(0);
  const [soloBidLakhs, setSoloBidLakhs] = useState<number | null>(null);
  const [soloBidderTeam, setSoloBidderTeam] = useState<string | null>(null);
  const [soloBidderUsername, setSoloBidderUsername] = useState<string | null>(null);
  const [soloTimer, setSoloTimer] = useState<number>(15);
  const [soloStatus, setSoloStatus] = useState<'BIDDING' | 'SOLD' | 'UNSOLD'>('BIDDING');
  const [soloPurseLakhs, setSoloPurseLakhs] = useState<number>(10000); // ₹ 100.00 Cr
  const [soloSquad, setSoloSquad] = useState<Array<{ player: Player; priceLakhs: number }>>([]);
  const [soloLogs, setSoloLogs] = useState<
    Array<{ player: Player; teamCode: string | null; priceLakhs: number; status: 'SOLD' | 'UNSOLD' }>
  >([]);
  const [soloPaused, setSoloPaused] = useState<boolean>(false);

  const practiceLots = useMemo(() => {
    return buildAuctionLotSequence(players, {
      seed: 'practice-auction-session',
      isFastMode: true,
    });
  }, [players]);

  const currentLot = roomState?.currentLot;
  const lastRevealedLotRef = useRef<NonNullable<RoomState['currentLot']> | null>(null);
  const estimatedServerNow = nowMs + (roomClient?.getClockOffsetMs() ?? 0);

  const isPreReveal = Boolean(
    isMultiplayer &&
      !roomState?.isPaused &&
      currentLot?.status === 'BIDDING' &&
      currentLot?.revealAt &&
      estimatedServerNow < currentLot.revealAt
  );

  if (isMultiplayer && currentLot && !isPreReveal) {
    lastRevealedLotRef.current = currentLot;
  } else if (!isMultiplayer) {
    lastRevealedLotRef.current = null;
  }

  // While pre-reveal is active (< revealAt), keep previous lot on stage if one exists (or mask Lot 1)
  const displayLot = isPreReveal && lastRevealedLotRef.current ? lastRevealedLotRef.current : currentLot;
  const isWaitingFirstReveal = isPreReveal && !lastRevealedLotRef.current;

  const currentPlayer = isMultiplayer
    ? (displayLot?.player ?? null)
    : practiceLots[soloIndex] || players[0];

  const currentBidLakhs = isMultiplayer && displayLot
    ? displayLot.highestBidLakhs
    : soloBidLakhs ?? currentPlayer?.auction?.basePriceLakhs ?? 200;

  const highestBidderTeam = isMultiplayer && displayLot
    ? displayLot.highestBidderTeam
    : soloBidderTeam;

  const highestBidderUsername = isMultiplayer && displayLot
    ? displayLot.highestBidderName
    : soloBidderUsername;

  const highestBidderName = highestBidderTeam
    ? (highestBidderUsername ? `${highestBidderTeam} (${highestBidderUsername})` : highestBidderTeam)
    : 'NO BIDS YET';

  const secondsRemaining = isMultiplayer && currentLot
    ? (roomState?.isPaused
        ? currentLot.timerRemaining
        : currentLot.lotEndsAt
          ? (() => {
              const effNow = currentLot.revealAt
                ? Math.max(estimatedServerNow, currentLot.revealAt)
                : estimatedServerNow;
              return Math.max(0, Math.ceil((currentLot.lotEndsAt - effNow) / 1000));
            })()
          : currentLot.timerRemaining)
    : soloTimer;

  const setVotingSecondsRemaining =
    isMultiplayer && roomState?.setVotingState
      ? roomState.setVotingState.votingEndsAt
        ? Math.max(0, Math.ceil((roomState.setVotingState.votingEndsAt - estimatedServerNow) / 1000))
        : roomState.setVotingState.timerRemaining
      : 0;

  const unsoldVotingSecondsRemaining =
    isMultiplayer && roomState?.unsoldVotingState
      ? roomState.unsoldVotingState.votingEndsAt
        ? Math.max(0, Math.ceil((roomState.unsoldVotingState.votingEndsAt - estimatedServerNow) / 1000))
        : roomState.unsoldVotingState.timerRemaining
      : 0;

  const lotStatus = isMultiplayer && displayLot
    ? displayLot.status
    : soloStatus;

  const lotNumber = isMultiplayer && displayLot
    ? displayLot.lotNumber
    : soloIndex + 1;

  const isSetVotingActive = Boolean(isMultiplayer && roomState?.setVotingState?.status === 'VOTING');
  const isUnsoldVotingActive = Boolean(isMultiplayer && roomState?.unsoldVotingState?.status === 'VOTING');

  useEffect(() => {
    if (!isPreReveal || !currentLot?.revealAt) return;
    const delayMs = Math.max(0, currentLot.revealAt - (Date.now() + (roomClient?.getClockOffsetMs() ?? 0)));
    const revealTimer = setTimeout(() => {
      setNowMs(Date.now());
    }, delayMs + 2);
    return () => clearTimeout(revealTimer);
  }, [isPreReveal, currentLot?.revealAt, roomClient]);

  useEffect(() => {
    const shouldTickLot = Boolean(isMultiplayer && !roomState?.isPaused && currentLot?.status === 'BIDDING' && currentLot?.lotEndsAt);
    const shouldTickVote = Boolean(
      (isSetVotingActive && roomState?.setVotingState?.votingEndsAt) ||
      (isUnsoldVotingActive && roomState?.unsoldVotingState?.votingEndsAt)
    );
    if (!shouldTickLot && !shouldTickVote) {
      return;
    }
    setNowMs(Date.now());
    const tick = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(tick);
  }, [
    isMultiplayer,
    roomState?.isPaused,
    currentLot?.status,
    currentLot?.lotEndsAt,
    isSetVotingActive,
    roomState?.setVotingState?.votingEndsAt,
    isUnsoldVotingActive,
    roomState?.unsoldVotingState?.votingEndsAt,
  ]);

  useEffect(() => {
    if (!isMultiplayer || !currentPlayer || isPreReveal) return;
    logClientPaintTiming({
      lotNumber,
      playerId: currentPlayer.id,
      status: lotStatus,
      clockOffsetMs: roomClient?.getClockOffsetMs() ?? 0,
    });
  }, [isMultiplayer, lotNumber, currentPlayer?.id, lotStatus, currentBidLakhs, isPreReveal, roomClient]);

  // Determine user's claimed team
  const myTeamCode = useMemo(() => {
    if (!user || !roomState?.teamAssignments) return null;
    return Object.entries(roomState.teamAssignments).find(([_, uid]) => uid === user.id)?.[0] || null;
  }, [user, roomState]);

  // Determine user team's roster & purse
  const myRoster = useMemo(() => {
    if (!myTeamCode || !roomState?.teamRosters) return null;
    return roomState.teamRosters[myTeamCode] || null;
  }, [myTeamCode, roomState]);

  const isHost = useMemo(() => {
    if (typeof isHostProp === 'boolean') return isHostProp;
    if (!isMultiplayer) return true;
    if (!user || !roomState) return false;
    return roomState.hostId === user.id;
  }, [isHostProp, isMultiplayer, user, roomState]);

  const isSpectator = Boolean(
    isMultiplayer && user && roomState?.participants?.[user.id]?.role === 'SPECTATOR'
  );

  const isAuctionCompleted = roomState?.phase === 'COMPLETED' || roomState?.phase === 'TOURNAMENT';

  const myTeamWarning = useMemo(() => {
    if (!isMultiplayer || !myTeamCode || !roomState || isSpectator) return null;
    const wireWarning = roomState.teamWarnings?.[myTeamCode];
    if (wireWarning) {
      return wireWarning.messages.length > 0 || wireWarning.blocked ? wireWarning : null;
    }
    if (!myRoster || !roomState.config) return null;
    const computed = evaluateTeamAuctionEligibilityWarning(
      myRoster.players.map((entry) => entry.player),
      roomState.config
    );
    return computed.messages.length > 0 || computed.blocked ? computed : null;
  }, [isMultiplayer, myTeamCode, roomState, myRoster, isSpectator]);

  const tournamentEligibility = useMemo(() => {
    if (!roomState || (roomState.phase !== 'COMPLETED' && roomState.phase !== 'TOURNAMENT')) return null;
    return roomState.tournamentEligibility ?? evaluateTournamentRoomEligibility(roomState);
  }, [roomState]);

  const finalRankings: TeamRatingResult[] = useMemo(() => {
    if (!roomState || (roomState.phase !== 'COMPLETED' && roomState.phase !== 'TOURNAMENT')) return [];
    if (Array.isArray(roomState.teamRatings) && roomState.teamRatings.length > 0) {
      return roomState.teamRatings;
    }
    return evaluateRoomTeamRatings(roomState);
  }, [roomState]);

  const activeRankedTeam: TeamRatingResult | null = useMemo(() => {
    if (finalRankings.length === 0) return null;
    if (selectedRankTeam) {
      const match = finalRankings.find((r) => r.teamCode === selectedRankTeam);
      if (match) return match;
    }
    if (myTeamCode) {
      const mine = finalRankings.find((r) => r.teamCode === myTeamCode);
      if (mine) return mine;
    }
    return finalRankings[0];
  }, [finalRankings, selectedRankTeam, myTeamCode]);

  // Active roster and remaining purse (multiplayer vs solo practice)
  const activeRosterPlayers = isMultiplayer
    ? (myRoster?.players || [])
    : soloSquad;

  const purseRemainingCr = isMultiplayer
    ? (myRoster ? (myRoster.purseRemainingLakhs / 100).toFixed(2) : '100.00')
    : (soloPurseLakhs / 100).toFixed(2);

  const isMyBid = Boolean(
    (isMultiplayer && myTeamCode && highestBidderTeam === myTeamCode) ||
    (isMultiplayer && user && currentLot?.highestBidderId === user.id) ||
    (!isMultiplayer && soloBidderTeam && soloBidderTeam === (myTeamCode || 'XI'))
  );

  // 1. Practice Mode: Automated 1-second countdown interval
  useEffect(() => {
    if (isMultiplayer) return;
    if (soloStatus !== 'BIDDING' || soloPaused) return;

    const interval = setInterval(() => {
      setSoloTimer((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [isMultiplayer, soloStatus, soloPaused, soloIndex]);

  // 2. Practice Mode: Simulated Rival Franchise AI Bids
  useEffect(() => {
    if (isMultiplayer) return;
    if (soloStatus !== 'BIDDING' || soloPaused || !currentPlayer) return;

    const RIVAL_TEAMS = ['MI', 'CSK', 'RCB', 'KKR', 'SRH', 'RR', 'GT', 'LSG', 'DC', 'PK'].filter(
      (t) => t !== (myTeamCode || 'XI')
    );

    // Opening bid: If no bids yet, rival bot opens the lot at base price
    if (soloBidderTeam === null && (soloTimer === 12 || soloTimer === 10)) {
      const shouldOpen = currentPlayer.auction.overallRating >= 82 || Math.random() < 0.6;
      if (shouldOpen) {
        const randomTeam = RIVAL_TEAMS[Math.floor(Math.random() * RIVAL_TEAMS.length)] || 'MI';
        setSoloBidLakhs(currentPlayer.auction.basePriceLakhs);
        setSoloBidderTeam(randomTeam);
        setSoloBidderUsername(`${randomTeam} AI`);
        audioManager.playClickSound();
      }
    }

    // Counter-bid: If user holds the bid and price is below valuation, rival bot challenges
    const userHoldsBid = soloBidderTeam === (myTeamCode || 'XI');
    const currentBid = soloBidLakhs ?? currentPlayer.auction.basePriceLakhs;
    const maxValuation = Math.min(2200, currentPlayer.auction.overallRating * 18);

    if (userHoldsBid && currentBid < maxValuation && soloTimer >= 4 && soloTimer <= 11) {
      if (Math.random() < 0.42) {
        const inc = getDefaultBidIncrementLakhs(currentBid);
        const nextBid = currentBid + inc;
        const availableBots = RIVAL_TEAMS.filter((t) => t !== soloBidderTeam);
        const randomTeam = availableBots[Math.floor(Math.random() * availableBots.length)] || 'CSK';
        setSoloBidLakhs(nextBid);
        setSoloBidderTeam(randomTeam);
        setSoloBidderUsername(`${randomTeam} AI`);
        setSoloTimer((prev) => Math.max(prev, 8)); // reset clock so user has time to react
        audioManager.playClickSound();
      }
    }
  }, [isMultiplayer, soloStatus, soloPaused, soloTimer, soloBidderTeam, soloBidLakhs, currentPlayer, myTeamCode]);

  // 3. Practice Mode: Timer expiration & lot resolution
  useEffect(() => {
    if (isMultiplayer) return;
    if (soloStatus !== 'BIDDING' || soloTimer > 0 || !currentPlayer) return;

    if (soloBidLakhs !== null && soloBidderTeam !== null) {
      // Lot is SOLD
      setSoloStatus('SOLD');
      const isUserWinner = soloBidderTeam === (myTeamCode || 'XI');
      if (isUserWinner) {
        setSoloPurseLakhs((prev) => Math.max(0, prev - soloBidLakhs));
        setSoloSquad((prev) => [...prev, { player: currentPlayer, priceLakhs: soloBidLakhs }]);
      }
      setSoloLogs((prev) => [
        ...prev,
        {
          player: currentPlayer,
          teamCode: soloBidderTeam,
          priceLakhs: soloBidLakhs,
          status: 'SOLD',
        },
      ]);
    } else {
      // Lot is UNSOLD
      setSoloStatus('UNSOLD');
      setSoloLogs((prev) => [
        ...prev,
        {
          player: currentPlayer,
          teamCode: null,
          priceLakhs: 0,
          status: 'UNSOLD',
        },
      ]);
    }
  }, [isMultiplayer, soloTimer, soloStatus, soloBidLakhs, soloBidderTeam, currentPlayer, myTeamCode]);

  // 4. Practice Mode: Auto-advance to next lot after SOLD / UNSOLD presentation
  useEffect(() => {
    if (isMultiplayer) return;
    if (soloStatus !== 'SOLD' && soloStatus !== 'UNSOLD') return;

    const advanceTimer = setTimeout(() => {
      setSoloIndex((prev) => (prev + 1) % practiceLots.length);
      setSoloBidLakhs(null);
      setSoloBidderTeam(null);
      setSoloBidderUsername(null);
      setSoloTimer(15);
      setSoloStatus('BIDDING');
    }, 2700);

    return () => clearTimeout(advanceTimer);
  }, [isMultiplayer, soloStatus, practiceLots.length]);

  const hasLeadingBid = Boolean(highestBidderTeam);

  const handlePlaceBid = (incrementLakhs?: number) => {
    if (!currentPlayer) return;
    const targetBid = getNextBidAmountLakhs({
      basePriceLakhs: currentPlayer.auction.basePriceLakhs,
      currentBidLakhs,
      hasLeadingBid,
      incrementLakhs,
    });
    if (roomClient && isMultiplayer) {
      roomClient.placeBid(targetBid, lotNumber);
    } else if (!isMultiplayer) {
      if (targetBid > soloPurseLakhs) {
        alert('Insufficient practice purse remaining!');
        return;
      }
      setSoloBidLakhs(targetBid);
      const team = myTeamCode || 'XI';
      setSoloBidderTeam(team);
      setSoloBidderUsername(user?.global_name || user?.username || 'You');
      setSoloTimer((prev) => Math.max(prev, 8));
      audioManager.playClickSound();
    }
  };

  const handleNextSoloLot = () => {
    setSoloIndex((prev) => (prev + 1) % practiceLots.length);
    setSoloBidLakhs(null);
    setSoloBidderTeam(null);
    setSoloBidderUsername(null);
    setSoloTimer(15);
    setSoloStatus('BIDDING');
  };

  const handlePrevSoloLot = () => {
    setSoloIndex((prev) => (prev - 1 + practiceLots.length) % practiceLots.length);
    setSoloBidLakhs(null);
    setSoloBidderTeam(null);
    setSoloBidderUsername(null);
    setSoloTimer(15);
    setSoloStatus('BIDDING');
  };

  const handleNextSoloSet = () => {
    const currentSet = currentPlayer?.auctionSet || 'M';
    const nextIdx = practiceLots.findIndex((p, idx) => idx > soloIndex && (p.auctionSet || 'UBOWL') !== currentSet);
    if (nextIdx !== -1) {
      setSoloIndex(nextIdx);
      setSoloBidLakhs(null);
      setSoloBidderTeam(null);
      setSoloBidderUsername(null);
      setSoloTimer(15);
      setSoloStatus('BIDDING');
      audioManager.playClickSound();
    }
  };

  const handleResetSolo = () => {
    setSoloIndex(0);
    setSoloBidLakhs(null);
    setSoloBidderTeam(null);
    setSoloBidderUsername(null);
    setSoloTimer(15);
    setSoloStatus('BIDDING');
    setSoloPurseLakhs(10000);
    setSoloSquad([]);
    setSoloLogs([]);
  };

  // Skip Vote & Solo / Uncontested calculations
  const skipVotes = useMemo(() => {
    return currentLot?.skipVotes || [];
  }, [currentLot?.skipVotes]);

  const hasVotedSkip = Boolean(user?.id && skipVotes.includes(user.id));

  const { requiredSkipVotes, currentSkipCount, isSoloOrUncontested } = useMemo(() => {
    if (!isMultiplayer) {
      return { requiredSkipVotes: 1, currentSkipCount: 0, isSoloOrUncontested: true };
    }
    const maxSquadLimit = Math.max(
      roomState?.config?.minSquadSize ?? 18,
      roomState?.config?.maxSquadSize ?? 25
    );
    const activeClaimed = Object.values(roomState?.participants || {}).filter((p) => {
      if (!p.teamCode || p.role === 'SPECTATOR') return false;
      const rosterCount = roomState?.teamRosters?.[p.teamCode]?.players?.length ?? 0;
      return rosterCount < maxSquadLimit;
    });
    const voterPool = activeClaimed.length > 0
      ? activeClaimed
      : Object.values(roomState?.participants || {}).filter((p) => p.connected && p.role !== 'SPECTATOR');

    const isBidActive = Boolean(currentLot?.highestBidderId);
    const eligibleOtherVoters = isBidActive
      ? voterPool.filter((p) => p.userId !== currentLot?.highestBidderId)
      : voterPool;

    return {
      requiredSkipVotes: Math.max(1, eligibleOtherVoters.length),
      currentSkipCount: skipVotes.length,
      isSoloOrUncontested: eligibleOtherVoters.length === 0,
    };
  }, [isMultiplayer, roomState?.participants, currentLot?.highestBidderId, skipVotes.length]);

  // Watch for explicit host timer updates mid-auction
  useEffect(() => {
    if (isMultiplayer && roomState?.lastTimerConfigUpdatedAt && roomState?.config?.bidTimerSeconds) {
      setHostTimerNotice(`Upcoming lots timer: ${roomState.config.bidTimerSeconds}s`);
      const t = setTimeout(() => setHostTimerNotice(null), 3500);
      return () => clearTimeout(t);
    }
  }, [isMultiplayer, roomState?.lastTimerConfigUpdatedAt, roomState?.config?.bidTimerSeconds]);

  // Set definitions and pool progress
  const currentSetDef = useMemo(() => {
    const code = currentPlayer?.auctionSet || 'M';
    return AUCTION_SET_MAP[code] || null;
  }, [currentPlayer?.auctionSet]);

  const { lotIndexInSet, totalLotsInSet } = useMemo(() => {
    // Authoritative server-provided lot index within current set
    if (isMultiplayer && currentLot?.lotIndexInSet && currentLot?.totalLotsInSet) {
      return {
        lotIndexInSet: currentLot.lotIndexInSet,
        totalLotsInSet: currentLot.totalLotsInSet,
      };
    }
    // Practice mode calculation on practiceLots
    const setCode = currentPlayer?.auctionSet || 'M';
    const playersInSet = practiceLots.filter((p: Player) => (p.auctionSet || 'UBOWL') === setCode);
    const indexInSet = practiceLots.slice(0, soloIndex + 1).filter((p: Player) => (p.auctionSet || 'UBOWL') === setCode).length;
    return {
      lotIndexInSet: Math.max(1, indexInSet),
      totalLotsInSet: Math.max(1, playersInSet.length),
    };
  }, [isMultiplayer, currentLot?.lotIndexInSet, currentLot?.totalLotsInSet, practiceLots, currentPlayer?.auctionSet, soloIndex]);

  const nextSetDef = useMemo(() => {
    if (isMultiplayer && roomState?.upcomingSets && roomState.upcomingSets.length > 0) {
      const nextCode = roomState.upcomingSets[0];
      return AUCTION_SET_MAP[nextCode] || null;
    }
    const currentSet = currentPlayer?.auctionSet || 'M';
    const nextPlayer = practiceLots.slice(soloIndex + 1).find((p) => (p.auctionSet || 'UBOWL') !== currentSet);
    if (nextPlayer?.auctionSet) {
      return AUCTION_SET_MAP[nextPlayer.auctionSet] || null;
    }
    return null;
  }, [isMultiplayer, roomState?.upcomingSets, practiceLots, soloIndex, currentPlayer?.auctionSet]);

  const handleSkipClick = () => {
    audioManager.playClickSound();

    if (isMultiplayer) {
      if (isSquadFull && !isMyBid) return;
      // Only genuinely solo/uncontested bidder may force-hammer via bid bar; otherwise use democratic vote/pass
      if (isSoloOrUncontested && (isMyBid || isHost)) {
        roomClient?.forceSkipLot();
      } else {
        if (isMyBid) return;
        roomClient?.voteSkip();
      }
    } else {
      // Solo Practice Mode
      if (!currentPlayer) return;
      if (!highestBidderTeam) {
        // Skip lot immediately as UNSOLD
        setSoloStatus('UNSOLD');
        setSoloLogs((prev) => [
          { player: currentPlayer, teamCode: null, priceLakhs: currentBidLakhs, status: 'UNSOLD' },
          ...prev,
        ]);
        setTimeout(() => handleNextSoloLot(), 800);
      } else if (highestBidderTeam !== (myTeamCode || 'XI')) {
        // Sell immediately to rival AI bot
        setSoloStatus('SOLD');
        setSoloLogs((prev) => [
          { player: currentPlayer, teamCode: highestBidderTeam, priceLakhs: currentBidLakhs, status: 'SOLD' },
          ...prev,
        ]);
        setTimeout(() => handleNextSoloLot(), 1000);
      } else {
        // User holds bid: hammer immediately and award!
        setSoloStatus('SOLD');
        setSoloPurseLakhs((prev) => Math.max(0, prev - currentBidLakhs));
        setSoloSquad((prev) => [...prev, { player: currentPlayer, priceLakhs: currentBidLakhs }]);
        setSoloLogs((prev) => [
          { player: currentPlayer, teamCode: myTeamCode || 'XI', priceLakhs: currentBidLakhs, status: 'SOLD' },
          ...prev,
        ]);
        setTimeout(() => handleNextSoloLot(), 1000);
      }
    }
  };

  const isSold = lotStatus === 'SOLD';
  const isUnsold = lotStatus === 'UNSOLD';
  const isUrgent = secondsRemaining <= 4 && secondsRemaining > 0;
  const isFinalThree = secondsRemaining <= 3 && secondsRemaining > 0 && !isSold && !isUnsold;
  const isWarning = secondsRemaining <= 7 && secondsRemaining > 4;
  const totalTimerSec = isMultiplayer ? (roomState?.config?.bidTimerSeconds || 15) : 15;
  const timerRatio = Math.max(0, Math.min(1, secondsRemaining / totalTimerSec));
  const myTeamColor = myTeamCode ? getReadableTeamTextColor(myTeamCode, '#d4af37') : '#d4af37';
  const leadingTeamColor = highestBidderTeam ? getReadableTeamTextColor(highestBidderTeam, '#00e5ff') : null;
  const maxPurseCr = roomState?.config?.startingPurseCr ?? 100;
  const overseasCount = activeRosterPlayers.filter(
    (p) => p.player.country !== 'India' && p.player.country !== 'IND'
  ).length;
  const squadTargetMax = isMultiplayer ? roomState?.config?.maxSquadSize : undefined;
  const overseasTargetMax = isMultiplayer ? roomState?.config?.maxOverseas : undefined;

  const allowedQuickIncrements = getQuickBidIncrementsLakhs(currentBidLakhs);
  const primaryNextBidLakhs = currentPlayer
    ? getNextBidAmountLakhs({
        basePriceLakhs: currentPlayer.auction.basePriceLakhs,
        currentBidLakhs,
        hasLeadingBid,
      })
    : currentBidLakhs;

  const mySquadSize = myRoster?.players?.length ?? 0;
  const maxSquadSizeCfg = roomState?.config?.maxSquadSize ?? 25;
  const minSquadSizeCfg = Math.min(roomState?.config?.minSquadSize ?? 18, maxSquadSizeCfg);
  const maxOverseasCfg = roomState?.config?.maxOverseas ?? 8;
  const isCurrentOverseas = Boolean(
    currentPlayer && (currentPlayer.isOverseas || (currentPlayer.country !== 'India' && currentPlayer.country !== 'IND'))
  );
  const isSquadFull = isMultiplayer && mySquadSize >= maxSquadSizeCfg;
  const isOverseasFull = isMultiplayer && isCurrentOverseas && overseasCount >= maxOverseasCfg;
  const maxAllowedBidInfo = calculateMaxAllowedBidLakhs({
    purseRemainingLakhs: myRoster?.purseRemainingLakhs ?? 0,
    currentSquadSize: mySquadSize,
    minSquadSize: minSquadSizeCfg,
    minReservePerSlotLakhs: MIN_PLAYER_BASE_PRICE_LAKHS,
  });
  const isBidBlockedByState =
    isSold ||
    isUnsold ||
    isPreReveal ||
    (isMultiplayer &&
      (!myTeamCode ||
        isSpectator ||
        Boolean(roomState?.isPaused) ||
        Boolean(roomState?.setVotingState) ||
        Boolean(roomState?.unsoldVotingState) ||
        isSquadFull ||
        isOverseasFull));

  const eligibleUnsoldInfo = useMemo(() => {
    if (!isMultiplayer || !roomState) {
      return { unsoldCount: 0, underfilledTeams: [] as Array<{ teamCode: string; count: number; maxSquadSize: number }> };
    }
    const ownedIds = new Set<string>();
    for (const roster of Object.values(roomState.teamRosters || {})) {
      for (const entry of roster.players || []) {
        ownedIds.add(entry.player.id);
      }
    }
    const seenUnsold = new Set<string>();
    for (const entry of roomState.soldLog || []) {
      if (entry.status === 'UNSOLD' && !ownedIds.has(entry.player.id)) {
        seenUnsold.add(entry.player.id);
      }
    }
    const targetMax = roomState.config.maxSquadSize || roomState.config.minSquadSize || 25;
    const underfilledTeams = Object.keys(roomState.teamAssignments || {})
      .map((teamCode) => ({
        teamCode,
        count: roomState.teamRosters?.[teamCode]?.players?.length ?? 0,
        maxSquadSize: targetMax,
      }))
      .filter((t) => t.count < targetMax);
    return {
      unsoldCount: seenUnsold.size,
      underfilledTeams,
    };
  }, [isMultiplayer, roomState]);

  const canTriggerUnsoldReEntry = Boolean(
    isMultiplayer &&
      !roomState?.tournament &&
      !roomState?.unsoldVotingState &&
      !roomState?.setVotingState &&
      eligibleUnsoldInfo.unsoldCount > 0 &&
      eligibleUnsoldInfo.underfilledTeams.length > 0
  );
  const canAffordBidAmount = (targetLakhs: number) =>
    !isMultiplayer ? targetLakhs <= soloPurseLakhs : targetLakhs <= maxAllowedBidInfo.maxAllowedBidLakhs;

  const playersById = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);

  const upcomingPlayersList = useMemo(() => {
    if (isMultiplayer) {
      const ids = roomState?.upcomingPlayerIds || [];
      return ids
        .map((id, idx) => {
          const player = playersById.get(id);
          if (!player) return null;
          return {
            lotNumber: lotNumber + idx + 1,
            player,
          };
        })
        .filter((entry): entry is { lotNumber: number; player: Player } => Boolean(entry));
    }
    return practiceLots.slice(soloIndex + 1).map((player, idx) => ({
      lotNumber: soloIndex + 2 + idx,
      player,
    }));
  }, [isMultiplayer, roomState?.upcomingPlayerIds, playersById, lotNumber, practiceLots, soloIndex]);

  const upcomingFilterSets = useMemo(() => {
    const counts: Record<string, number> = {};
    const order: string[] = [];
    for (const item of upcomingPlayersList) {
      const code = item.player.auctionSet || 'UBOWL';
      if (!counts[code]) order.push(code);
      counts[code] = (counts[code] || 0) + 1;
    }
    return order.map((code) => ({
      code,
      name: AUCTION_SET_MAP[code]?.name || code,
      count: counts[code],
    }));
  }, [upcomingPlayersList]);

  useEffect(() => {
    if (!showUpcomingModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowUpcomingModal(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showUpcomingModal]);

  if (!currentPlayer && !isAuctionCompleted && !roomState?.unsoldVotingState && !roomState?.setVotingState) {
    return <div className={styles.stageContainer}>No players found in auction pool.</div>;
  }

  // Render content of the Team Roster HUD
  const renderTeamHUD = () => (
    <div className={styles.warRoomSummary}>
      <div className={styles.teamBadgeBox}>
        <div
          className={styles.teamLogoCircle}
          style={{
            borderColor: myTeamColor,
            background: `linear-gradient(155deg, ${myTeamColor}33 0%, rgba(11, 20, 38, 0.95) 100%)`,
            color: myTeamCode ? '#ffffff' : 'var(--gold-bright)',
          }}
        >
          {myTeamCode || 'XI'}
        </div>
        <div className={styles.teamIdentityText}>
          <div className={styles.teamName}>{myTeamCode ? `${myTeamCode} FRANCHISE` : 'YOUR SQUAD'}</div>
          <div className={styles.teamRole}>{user?.global_name || user?.username || 'Team Manager'}</div>
        </div>
      </div>

      <div className={styles.purseProgressBox}>
        <div className={styles.purseHeader}>
          <span>PURSE REMAINING</span>
          <span className="tabular-nums">
            {Math.round(Math.max(0, Math.min(100, (parseFloat(purseRemainingCr) / maxPurseCr) * 100)))}% · OF ₹{maxPurseCr} CR
          </span>
        </div>
        <div className={`${styles.purseAmount} tabular-nums`}>₹ {purseRemainingCr} Cr</div>
        <div className={styles.progressBar}>
          <div
            className={styles.progressFill}
            style={{
              transform: `scaleX(${Math.max(0, Math.min(1, parseFloat(purseRemainingCr) / maxPurseCr))})`,
            }}
          />
        </div>
      </div>

      {squadTargetMax != null && (
        <div className={styles.squadSlotsCard}>
          <div className={styles.squadSlotsHeader}>
            <span>SQUAD SLOTS</span>
            <span className={`${styles.squadSlotsCount} tabular-nums`}>
              {activeRosterPlayers.length} / {squadTargetMax}
            </span>
          </div>
          <div className={styles.squadSlotsPips} aria-hidden="true">
            {Array.from({ length: squadTargetMax }).map((_, idx) => (
              <span
                key={idx}
                className={`${styles.squadSlotPip} ${
                  idx < activeRosterPlayers.length ? styles.squadSlotPipFilled : ''
                }`}
                style={
                  idx < activeRosterPlayers.length
                    ? { backgroundColor: myTeamColor, borderColor: myTeamColor }
                    : undefined
                }
              />
            ))}
          </div>
        </div>
      )}

      {myTeamWarning && myTeamWarning.messages.length > 0 && (
        <div
          className={`${styles.xiWarningBanner} ${
            myTeamWarning.blocked ? styles.xiWarningBannerBlocked : ''
          }`}
          role="status"
        >
          <div className={styles.xiWarningTitle}>
            <IconAlert size={13} />
            <span>
              {myTeamWarning.blocked ? 'TOURNAMENT XI BLOCKED' : 'TOURNAMENT XI WARNING'}
            </span>
          </div>
          <ul className={styles.xiWarningList}>
            {myTeamWarning.messages.map((msg, idx) => (
              <li key={idx}>{msg}</li>
            ))}
          </ul>
        </div>
      )}

      <div className={styles.slotMetricsGrid}>
        <div className={styles.slotMetricCard}>
          <span className={styles.slotMetricLabel}>SIGNED</span>
          <span className={`${styles.slotMetricValue} tabular-nums`}>{activeRosterPlayers.length}</span>
        </div>
        <div className={styles.slotMetricCard}>
          <span className={styles.slotMetricLabel}>OVERSEAS</span>
          <span className={`${styles.slotMetricValue} tabular-nums`} style={{ color: 'var(--cyan-electric)' }}>
            {overseasTargetMax != null ? `${overseasCount} / ${overseasTargetMax}` : overseasCount}
          </span>
        </div>
        <div className={styles.slotMetricCard}>
          <span className={styles.slotMetricLabel}>BATTERS</span>
          <span className={`${styles.slotMetricValue} tabular-nums`}>
            {activeRosterPlayers.filter((p) => p.player.role === 'BATTER').length}
          </span>
        </div>
        <div className={styles.slotMetricCard}>
          <span className={styles.slotMetricLabel}>BOWLERS</span>
          <span className={`${styles.slotMetricValue} tabular-nums`}>
            {activeRosterPlayers.filter((p) => p.player.role === 'BOWLER').length}
          </span>
        </div>
      </div>

      {/* Signed Roster List or Styled Empty State */}
      {activeRosterPlayers.length > 0 ? (
        <div className={styles.signedSection}>
          <div className={styles.signedSectionTitle}>
            SIGNED PLAYERS ({activeRosterPlayers.length})
          </div>
          <div className={styles.signedMiniList}>
            {activeRosterPlayers.map((item, idx) => (
              <div key={idx} className={styles.signedMiniItem}>
                <span className={styles.signedMiniName}>{item.player.name}</span>
                <span className={`${styles.signedMiniPrice} tabular-nums`}>
                  {formatPriceLakhs(item.priceLakhs)}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className={styles.emptyPanelState}>
          <div className={styles.emptyPanelIcon}>
            <IconShield size={20} />
          </div>
          <div className={styles.emptyPanelTitle}>NO SIGNINGS YET</div>
          <div className={styles.emptyPanelSub}>
            Win a player on the auction block to fill your squad roster.
          </div>
        </div>
      )}

      {onViewSquadPitch && (
        <button type="button" className={styles.viewSquadBtn} onClick={onViewSquadPitch}>
          <IconShield size={15} />
          <span>VIEW TACTICAL PITCH</span>
        </button>
      )}

      {isHost && isMultiplayer && !isAuctionCompleted && (
        <button
          type="button"
          className={styles.hostEndPanelBtn}
          onClick={() => setShowEndConfirm(true)}
        >
          <IconStop size={14} />
          <span>{hasConnectedDiscord ? 'END AUCTION & SEND SQUAD DMS' : 'END AUCTION'}</span>
        </button>
      )}
    </div>
  );

  // Render recent auction history / log
  const renderBidHistory = () => {
    const logs = isMultiplayer
      ? (roomState?.soldLog?.slice(-8).reverse() || [])
      : (soloLogs.slice(-8).reverse());

    const hasActiveBid = highestBidderTeam && !isSold && !isUnsold;

    return (
      <div className={styles.feedList}>
        {/* Active Lot Live Bid Indicator */}
        {hasActiveBid && (
          <div
            className={`${styles.feedItem} ${styles.feedItemActiveLive}`}
            style={{
              borderColor: `${getReadableTeamTextColor(highestBidderTeam)}66`,
              backgroundColor: `${IPL_TEAM_COLORS[highestBidderTeam] || '#00e5ff'}18`,
            }}
          >
            <div className={styles.feedItemHeader}>
              <div
                className={styles.feedTeamBadge}
                style={{
                  borderColor: getReadableTeamTextColor(highestBidderTeam),
                  backgroundColor: `${IPL_TEAM_COLORS[highestBidderTeam] || 'var(--cyan-electric)'}28`,
                }}
              >
                <span className={styles.livePulseDot} style={{ backgroundColor: getReadableTeamTextColor(highestBidderTeam) }} />
                <span
                  className={styles.feedTeamBadgeText}
                  style={{ color: getReadableTeamTextColor(highestBidderTeam) }}
                >
                  HIGH BID: {highestBidderTeam}
                </span>
              </div>
              <span className={`${styles.feedPriceLive} tabular-nums`}>
                {formatPriceLakhs(currentBidLakhs)}
              </span>
            </div>
            <div className={styles.feedItemDetails}>
              <span className={styles.feedPlayerNameLive}>
                {currentPlayer?.name || 'Active Player'} (LOT #{lotNumber})
              </span>
              <span className={styles.feedBidderText}>
                {isMyBid ? 'Held by YOU' : highestBidderUsername ? `by ${highestBidderUsername}` : `by ${highestBidderTeam}`}
              </span>
            </div>
          </div>
        )}

        {logs.length === 0 && !hasActiveBid ? (
          <div className={styles.emptyPanelState}>
            <div className={styles.emptyPanelIcon}>
              <IconGavel size={20} />
            </div>
            <div className={styles.emptyPanelTitle}>AWAITING OPENING HAMMER</div>
            <div className={styles.emptyPanelSub}>
              {isMultiplayer
                ? 'Live bids and hammer results will stream here in real time.'
                : 'Practice auction is live. Bids and sold lots will appear here.'}
            </div>
          </div>
        ) : (
          logs.map((item, idx) => {
            const isItemSold = item.status === 'SOLD';
            const teamCode = item.teamCode || 'XI';
            const teamColor = IPL_TEAM_COLORS[teamCode] || '#F59E0B';
            const teamTextColor = getReadableTeamTextColor(teamCode, '#F5C84B');
            const teamFullName = IPL_TEAM_FULL_NAMES[teamCode] || teamCode;

            return (
              <div
                key={idx}
                className={`${styles.feedItem} ${isItemSold ? styles.feedItemSold : styles.feedItemUnsold}`}
                style={isItemSold ? { borderColor: `${teamTextColor}55` } : undefined}
              >
                <div className={styles.feedItemHeader}>
                  {isItemSold ? (
                    <div
                      className={styles.feedTeamBadge}
                      style={{
                        borderColor: teamTextColor,
                        backgroundColor: `${teamColor}26`,
                      }}
                    >
                      <span className={styles.feedTeamDot} style={{ backgroundColor: teamTextColor }} />
                      <span className={styles.feedTeamBadgeText} style={{ color: teamTextColor }}>
                        SOLD TO {teamCode}
                      </span>
                    </div>
                  ) : (
                    <div className={styles.feedUnsoldBadge}>
                      <span className={styles.feedUnsoldDot} />
                      <span className={styles.feedUnsoldText}>UNSOLD</span>
                    </div>
                  )}

                  <span className={`${isItemSold ? styles.feedPriceSold : styles.feedPricePassed} tabular-nums`}>
                    {isItemSold ? formatPriceLakhs(item.priceLakhs) : 'PASSED'}
                  </span>
                </div>

                <div className={styles.feedItemDetails}>
                  <div className={styles.feedPlayerCol}>
                    <span className={styles.feedPlayerName}>{item.player.name}</span>
                    {isItemSold && (
                      <span className={styles.feedFranchiseSub} style={{ color: teamTextColor }}>
                        {teamFullName}
                      </span>
                    )}
                  </div>
                  <span className={styles.feedRoleTag}>
                    {item.player.role.replace('_', ' ')}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>
    );
  };

  const renderSetIcon = () => {
    if (currentSetDef?.tier === 'MARQUEE') return <IconStar size={12} />;
    if (currentSetDef?.code.startsWith('BAT') || currentSetDef?.code.startsWith('UBAT')) return <IconBat size={12} />;
    if (currentSetDef?.code.startsWith('AR') || currentSetDef?.code.startsWith('UAR')) return <IconBolt size={12} />;
    if (currentSetDef?.code.startsWith('WK') || currentSetDef?.code.startsWith('UWK')) return <IconGloves size={12} />;
    if (
      currentSetDef?.code.startsWith('BOWL') ||
      currentSetDef?.code.startsWith('UBOWL') ||
      currentSetDef?.code.startsWith('FAST') ||
      currentSetDef?.code.startsWith('UFAST')
    ) {
      return <IconFlame size={12} />;
    }
    if (currentSetDef?.code.startsWith('SPIN') || currentSetDef?.code.startsWith('USPIN')) return <IconSpin size={12} />;
    return <IconStar size={12} />;
  };

  return (
    <div className={styles.stageContainer}>
      <div className={styles.stageVignette} />
      <div className={styles.stageFloodlights} aria-hidden="true" />
      {isFinalThree && <div className={styles.stageUrgencyEdges} aria-hidden="true" />}

      {!isAuctionCompleted && currentPlayer && (
      <div className={styles.stageContent}>
        {/* Left Column: Your Team Status */}
        <aside className={styles.panel}>
          <div className={styles.panelHeader}>
            <span className={styles.panelTitle}>YOUR TEAM</span>
            <span className={styles.panelTag}>STATUS</span>
          </div>
          {renderTeamHUD()}
        </aside>

        {/* Center Stage: Hero Player on Lit Podium & Bid Controls */}
        <main className={styles.centerStage}>
          {myTeamWarning && myTeamWarning.messages.length > 0 && (
            <div
              className={`${styles.mobileXiWarningBanner} ${
                myTeamWarning.blocked ? styles.xiWarningBannerBlocked : ''
              }`}
              role="status"
            >
              <IconAlert size={14} />
              <span>{myTeamWarning.messages[0]}</span>
            </div>
          )}
          {/* Merged Slim Broadcast HUD: Lot + Set Info, Hammer Clock & Current High Bid */}
          <div className={styles.stageHud}>
            <div className={styles.lotInfo}>
              <div className={styles.lotMetaTop}>
                <span className={`${styles.lotTitle} tabular-nums`}>
                  LOT {lotNumber}<span className={styles.lotTotalMuted}>/{currentLot?.totalLots || (isMultiplayer ? players.length : practiceLots.length)}</span>
                </span>
                {currentPlayer?.auctionSet && (
                  <span className={styles.lotSetBadge}>
                    SET {currentPlayer.auctionSet}
                  </span>
                )}
                {isHost && isMultiplayer && !isAuctionCompleted && (
                  <button
                    type="button"
                    className={styles.endAuctionBtn}
                    onClick={() => setShowEndConfirm(true)}
                    title={
                      hasConnectedDiscord
                        ? 'Conclude auction and send final squads to Discord DMs'
                        : 'Conclude auction and lock final squads'
                    }
                  >
                    <IconStop size={10} />
                    <span>END</span>
                  </button>
                )}
              </div>

              <div className={styles.hudSetRow}>
                <span className={styles.setTierIcon}>{renderSetIcon()}</span>
                <span className={styles.setNameHeading}>
                  {currentSetDef?.name || 'Marquee'}
                </span>
                <span className={`${styles.setLotProgressPill} tabular-nums`}>
                  {lotIndexInSet}/{totalLotsInSet}
                </span>
                {roomState?.queuedNextSet ? (
                  <span className={styles.queuedSetPill}>
                    NEXT: {roomState.queuedNextSet}
                  </span>
                ) : nextSetDef ? (
                  <span className={styles.upcomingSetPill} title={`Next set in order: ${nextSetDef.name}`}>
                    NEXT: {nextSetDef.code}
                  </span>
                ) : null}
              </div>
            </div>

            <div
              className={`${styles.timerBox} ${
                isSold
                  ? styles.timerBoxSold
                  : isUnsold
                  ? styles.timerBoxUnsold
                  : isUrgent
                  ? styles.timerBoxUrgent
                  : isWarning
                  ? styles.timerBoxWarning
                  : ''
              }`}
            >
              <div className={styles.timerHeaderRow}>
                <IconClock size={11} />
                <span className={styles.timerLabel}>HAMMER CLOCK</span>
              </div>
              <div
                className={`${styles.timerDigits} tabular-nums ${
                  isSold
                    ? styles.timerSold
                    : isUnsold
                    ? styles.timerUnsold
                    : isUrgent
                    ? styles.timerUrgent
                    : isWarning
                    ? styles.timerWarning
                    : ''
                }`}
              >
                {isSold
                  ? 'SOLD!'
                  : isUnsold
                  ? 'UNSOLD'
                  : isMultiplayer && roomState?.isPaused
                  ? 'PAUSED'
                  : `${String(Math.max(0, secondsRemaining)).padStart(2, '0')}s`}
              </div>
              <div className={styles.timerMeterTrack} aria-hidden="true">
                <div
                  className={`${styles.timerMeterFill} ${
                    isSold
                      ? styles.timerMeterSold
                      : isUnsold
                      ? styles.timerMeterUnsold
                      : isUrgent
                      ? styles.timerMeterUrgent
                      : isWarning
                      ? styles.timerMeterWarning
                      : ''
                  }`}
                  style={{ transform: `scaleX(${isSold || isUnsold ? 1 : timerRatio})` }}
                />
              </div>
              {roomState?.config?.bidTimerSeconds !== undefined && isMultiplayer && (
                <div className={styles.timerNextNote}>
                  TIMER: {roomState.config.bidTimerSeconds}s
                </div>
              )}
            </div>

            <div className={styles.bidLeaderBox}>
              <span className={styles.bidLeaderLabel}>
                {highestBidderTeam ? 'CURRENT HIGH BID' : 'BASE PRICE'}
              </span>
              <span key={currentBidLakhs} className={`${styles.bidLeaderAmount} tabular-nums`}>
                {formatPriceLakhs(currentBidLakhs)}
              </span>
              {highestBidderTeam ? (
                <div
                  key={`${highestBidderTeam}-${currentBidLakhs}`}
                  className={`${styles.bidTeamBadge} ${isMyBid ? styles.bidTeamMine : ''}`}
                  style={{
                    borderColor: getReadableTeamTextColor(highestBidderTeam),
                    backgroundColor: `${IPL_TEAM_COLORS[highestBidderTeam] || '#00e5ff'}26`,
                  }}
                  title={highestBidderUsername ? `${highestBidderTeam} - ${highestBidderUsername}` : highestBidderTeam}
                >
                  <span
                    className={styles.bidTeamDot}
                    style={{
                      backgroundColor: getReadableTeamTextColor(highestBidderTeam),
                    }}
                  />
                  <span className={styles.bidTeamCode} style={{ color: getReadableTeamTextColor(highestBidderTeam) }}>
                    {highestBidderTeam}
                  </span>
                  {isMyBid ? (
                    <span className={styles.bidTeamYouTag}>YOU</span>
                  ) : highestBidderUsername ? (
                    <span className={styles.bidTeamUserText}>({highestBidderUsername})</span>
                  ) : null}
                </div>
              ) : (
                <span className={styles.noBidLabel}>NO BIDS YET</span>
              )}
            </div>
          </div>

          {/* Hero Center Player Card Anchored Over Lit Podium */}
          <div className={styles.podiumStageSlot}>
            <div
              className={styles.podiumRingGlow}
              style={
                leadingTeamColor
                  ? {
                      background: `radial-gradient(ellipse at center, ${leadingTeamColor}77 0%, ${leadingTeamColor}28 55%, rgba(0, 0, 0, 0) 80%)`,
                    }
                  : undefined
              }
              aria-hidden="true"
            />
            <div
              key={currentPlayer.id}
              className={styles.podiumCardEntrance}
              style={isWaitingFirstReveal ? { opacity: 0, pointerEvents: 'none' } : undefined}
            >
              <PlayerCard
                player={currentPlayer}
                isSold={isSold}
                isUnsold={isUnsold}
                isUrgent={isFinalThree}
                soldTeamCode={highestBidderTeam}
                soldPriceLakhs={currentBidLakhs}
              />
            </div>

            {isSold && (
              <div className={styles.soldBanner}>
                <div className={styles.soldBannerIcon}>
                  <IconGavel size={20} />
                </div>
                <div>
                  <div className={styles.soldTitle}>HAMMER DOWN · SOLD!</div>
                  <div className={styles.soldSub}>
                    Acquired by <strong>{highestBidderName}</strong> for {formatPriceLakhs(currentBidLakhs)}
                  </div>
                </div>
              </div>
            )}

            {isUnsold && (
              <div className={styles.soldBanner} style={{ borderColor: 'var(--border-danger)' }}>
                <div>
                  <div className={styles.soldTitle} style={{ color: 'var(--red-hammer)' }}>UNSOLD</div>
                  <div className={styles.soldSub}>No bids received. Moving to next lot.</div>
                </div>
              </div>
            )}

            {isMultiplayer && roomState?.isPaused && !isSold && !isUnsold && (
              <div className={styles.hostTimerNoticeBanner}>
                <IconPause size={13} />
                <span>
                  {roomState?.restoredPauseNotice
                    ? 'Room restored, waiting for host to resume'
                    : 'Auction paused by host'}
                </span>
              </div>
            )}

            {hostTimerNotice && !isSold && !isUnsold && !roomState?.isPaused && (
              <div className={styles.hostTimerNoticeBanner}>
                <IconClock size={13} />
                <span>{hostTimerNotice}</span>
              </div>
            )}
          </div>

          {/* Host-Only Multiplayer Control Bar + Upcoming Players Menu */}
          {isMultiplayer && isHost && !isAuctionCompleted && (
            <div className={styles.cycleRow} role="toolbar" aria-label="Host auction controls">
              <button
                type="button"
                className={`${styles.cycleBtn} ${roomState?.isPaused ? styles.cycleBtnActive : ''}`}
                onClick={() => (roomState?.isPaused ? roomClient?.resumeAuction() : roomClient?.pauseAuction())}
                title={roomState?.isPaused ? 'Resume live auction timer' : 'Pause live auction timer'}
              >
                {roomState?.isPaused ? <IconPlay size={13} /> : <IconPause size={13} />}
                <span>{roomState?.isPaused ? 'RESUME' : 'PAUSE'}</span>
              </button>
              <span className={`${styles.cycleLotReadout} tabular-nums`}>
                LOT #{lotNumber}
              </span>
              <button
                type="button"
                className={styles.cycleBtn}
                onClick={() => roomClient?.advanceLot()}
                disabled={Boolean(roomState?.isPaused)}
                title="Finalize or advance immediately to the next lot"
              >
                <span>NEXT LOT</span>
                <IconNext size={13} />
              </button>
              <button
                type="button"
                className={`${styles.cycleBtn} ${styles.cycleBtnMuted}`}
                onClick={() => roomClient?.resetAuction()}
                title="Reset auction back to team selection lobby"
              >
                <IconReset size={13} />
                <span>RESET</span>
              </button>
              <button
                type="button"
                className={`${styles.cycleBtn} ${styles.cycleBtnCyan}`}
                onClick={() => {
                  setUpcomingSetFilter('ALL');
                  setShowUpcomingModal(true);
                }}
                title="View upcoming players in order"
                aria-label="View upcoming players"
              >
                <IconList size={14} />
                <span>QUEUE</span>
              </button>
            </div>
          )}

          {/* Non-Host Multiplayer Upcoming Players Bar */}
          {isMultiplayer && !isHost && !isAuctionCompleted && (
            <div className={styles.cycleRow} role="toolbar" aria-label="Upcoming lot viewer">
              <span className={`${styles.cycleLotReadout} tabular-nums`}>
                LOT #{lotNumber}
              </span>
              <button
                type="button"
                className={`${styles.cycleBtn} ${styles.cycleBtnCyan}`}
                onClick={() => {
                  setUpcomingSetFilter('ALL');
                  setShowUpcomingModal(true);
                }}
                title="View upcoming players in order"
                aria-label="View upcoming players"
              >
                <IconList size={14} />
                <span className="tabular-nums">UPCOMING ({upcomingPlayersList.length})</span>
              </button>
            </div>
          )}

          {/* Solo Practice Mode Unified Control Bar (Leave removed; lives in Header) */}
          {!isMultiplayer && (
            <div className={styles.cycleRow} role="toolbar" aria-label="Practice auction controls">
              <button
                type="button"
                className={styles.cycleBtn}
                onClick={handlePrevSoloLot}
                title="Previous player lot"
              >
                <IconPrev size={13} />
                <span>PREV</span>
              </button>
              <button
                type="button"
                className={`${styles.cycleBtn} ${soloPaused ? styles.cycleBtnActive : ''}`}
                onClick={() => setSoloPaused((prev) => !prev)}
                title={soloPaused ? 'Resume auction countdown' : 'Pause auction countdown'}
              >
                {soloPaused ? <IconPlay size={13} /> : <IconPause size={13} />}
                <span>{soloPaused ? 'RESUME' : 'PAUSE'}</span>
              </button>
              <span className={`${styles.cycleLotReadout} tabular-nums`}>
                LOT #{lotNumber}
              </span>
              <button
                type="button"
                className={styles.cycleBtn}
                onClick={handleNextSoloLot}
                title="Skip to next player lot"
              >
                <span>NEXT</span>
                <IconNext size={13} />
              </button>
              <button
                type="button"
                className={`${styles.cycleBtn} ${styles.cycleBtnCyan}`}
                onClick={handleNextSoloSet}
                title="Jump directly to next auction set (e.g. BAT, AR, WK, BOWL...)"
              >
                <IconNextSet size={13} />
                <span>NEXT SET</span>
              </button>
              <button
                type="button"
                className={`${styles.cycleBtn} ${styles.cycleBtnMuted}`}
                onClick={handleResetSolo}
                title="Reset practice session from lot 1"
              >
                <IconReset size={13} />
                <span>RESET</span>
              </button>
              <button
                type="button"
                className={`${styles.cycleBtn} ${styles.cycleBtnCyan}`}
                onClick={() => {
                  setUpcomingSetFilter('ALL');
                  setShowUpcomingModal(true);
                }}
                title="View upcoming players in order"
                aria-label="View upcoming players"
              >
                <IconList size={14} />
              </button>
            </div>
          )}

          {/* Mobile Drawer Toggle */}
          <div className={styles.mobileQuickBar}>
            <button
              type="button"
              className={styles.mobileQuickBtn}
              onClick={() => setMobileDrawer('WAR_ROOM')}
            >
              <IconShield size={15} />
              <span className="tabular-nums">SQUAD (₹{purseRemainingCr} Cr)</span>
            </button>
            <button
              type="button"
              className={styles.mobileQuickBtn}
              onClick={() => setMobileDrawer('FEED')}
            >
              <IconHistory size={15} />
              <span>HISTORY</span>
            </button>
          </div>

          {/* Real-time Bid Control Bar */}
          <div className={styles.controlsBar}>
            <div className={styles.incrementRow}>
              {[
                { step: 20, label: '+ ₹20L' },
                { step: 50, label: '+ ₹50L' },
                { step: 100, label: '+ ₹1.00 CR' },
              ].map(({ step, label }) => {
                const isAllowed =
                  hasLeadingBid &&
                  allowedQuickIncrements.includes(step) &&
                  canAffordBidAmount(currentBidLakhs + step);
                return (
                  <button
                    key={step}
                    type="button"
                    className={styles.incrementBtn}
                    onClick={() => handlePlaceBid(step)}
                    disabled={isBidBlockedByState || isMyBid || !isAllowed}
                    title={
                      !hasLeadingBid
                        ? 'Opening bid must match base price'
                        : !allowedQuickIncrements.includes(step)
                        ? 'Minimum raise at ₹10 Cr+ is +₹50L'
                        : label
                    }
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            <div className={styles.bidActionRow}>
              <button
                type="button"
                className={`${styles.bidPaddleBtn} ${
                  isMyBid
                    ? styles.bidPaddleHolding
                    : highestBidderTeam && !isSold && !isUnsold
                    ? styles.bidPaddleOutbid
                    : ''
                }`}
                onClick={() => handlePlaceBid()}
                disabled={isBidBlockedByState || isMyBid || !canAffordBidAmount(primaryNextBidLakhs)}
              >
                <IconGavel size={20} className={styles.bidGavelIcon} />
                <span className="tabular-nums">
                  {isSpectator
                    ? 'SPECTATOR MODE · READ ONLY'
                    : isMultiplayer && !myTeamCode
                    ? 'SPECTATE ONLY · NO TEAM CLAIMED'
                    : isMultiplayer && roomState?.isPaused
                    ? 'AUCTION PAUSED BY HOST'
                    : isSold
                    ? 'NEXT LOT STARTING...'
                    : isUnsold
                    ? 'UNSOLD · NEXT LOT...'
                    : isMyBid
                    ? `YOU HOLD BID (${highestBidderTeam}) · ${formatPriceLakhs(currentBidLakhs)}`
                    : isSquadFull
                    ? `SQUAD FULL (${mySquadSize}/${maxSquadSizeCfg})`
                    : isOverseasFull
                    ? `OVERSEAS LIMIT (${overseasCount}/${maxOverseasCfg})`
                    : !canAffordBidAmount(primaryNextBidLakhs)
                    ? `MAX BID ${formatPriceLakhs(maxAllowedBidInfo.maxAllowedBidLakhs)} (RESERVE)`
                    : hasLeadingBid
                    ? `BID ${formatPriceLakhs(primaryNextBidLakhs)}`
                    : `OPEN BID ${formatPriceLakhs(primaryNextBidLakhs)} (BASE)`}
                </span>
              </button>

              <button
                type="button"
                className={`${styles.skipLotBtn} ${
                  hasVotedSkip || (isMultiplayer && isSquadFull && !isMyBid) ? styles.skipLotBtnVoted : ''
                } ${isMyBid && !isSoloOrUncontested ? styles.skipLotBtnDisabled : ''}`}
                onClick={handleSkipClick}
                disabled={
                  isSold ||
                  isUnsold ||
                  Boolean(roomState?.isPaused) ||
                  isSpectator ||
                  (isMultiplayer && isSquadFull && !isMyBid) ||
                  (isMultiplayer && !myTeamCode && !isHost) ||
                  (isMultiplayer && isMyBid && !isSoloOrUncontested)
                }
                title={
                  isSpectator
                    ? 'Spectators cannot vote to skip'
                    : isMultiplayer && isSquadFull && !isMyBid
                    ? 'Squad is full — your team is auto-skipped on remaining lots'
                    : isMyBid && isSoloOrUncontested
                    ? 'Instant hammer down! Win this lot immediately.'
                    : isMyBid
                    ? 'You currently hold the highest bid'
                    : hasVotedSkip
                    ? 'You voted to skip this lot'
                    : highestBidderTeam
                    ? 'Pass and instantly sell to highest bidder if all others pass'
                    : 'Vote to skip this player lot'
                }
              >
                <span className={styles.skipBtnIcon}>
                  {isMyBid && isSoloOrUncontested ? (
                    <IconGavel size={16} />
                  ) : isMyBid ? (
                    <IconCrown size={16} />
                  ) : hasVotedSkip || (isMultiplayer && isSquadFull) ? (
                    <IconCheck size={16} />
                  ) : (
                    <IconSkip size={16} />
                  )}
                </span>
                <span className={styles.skipBtnText}>
                  {isMultiplayer
                    ? isMyBid
                      ? isSoloOrUncontested
                        ? 'HAMMER (WIN NOW)'
                        : 'HOLDING BID'
                      : isSquadFull
                      ? 'AUTO-SKIP (FULL)'
                      : hasVotedSkip
                      ? `SKIPPED (${currentSkipCount}/${requiredSkipVotes})`
                      : highestBidderTeam
                      ? `PASS (${currentSkipCount}/${requiredSkipVotes})`
                      : `SKIP (${currentSkipCount}/${requiredSkipVotes})`
                    : isMyBid
                    ? 'HAMMER (WIN NOW)'
                    : highestBidderTeam
                    ? 'PASS (FOLD)'
                    : 'SKIP LOT'}
                </span>
              </button>
            </div>
          </div>
        </main>

        {/* Right Column: Live Bids & History */}
        <aside className={styles.panel}>
          <div className={styles.panelHeader}>
            <span className={styles.panelTitle}>LIVE BIDS</span>
            <span className={`${styles.panelTag} tabular-nums`}>LOT #{lotNumber}</span>
          </div>
          {renderBidHistory()}
        </aside>
      </div>
      )}

      {/* Mobile Drawer Modals */}
      {mobileDrawer !== 'NONE' && (
        <div className={styles.modalOverlay} onClick={() => setMobileDrawer('NONE')}>
          <div className={styles.modalContent} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className={styles.panelHeader}>
              <span className={styles.panelTitle}>
                {mobileDrawer === 'FEED' ? 'AUCTION HISTORY' : 'YOUR SQUAD'}
              </span>
              <button type="button" className={styles.modalCloseBtn} onClick={() => setMobileDrawer('NONE')} aria-label="Close drawer">
                <IconClose size={16} />
              </button>
            </div>
            <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
              {mobileDrawer === 'FEED' ? renderBidHistory() : renderTeamHUD()}
            </div>
          </div>
        </div>
      )}

      {/* Upcoming Players Display Box Modal */}
      {showUpcomingModal && (
        <div className={styles.modalOverlay} onClick={() => setShowUpcomingModal(false)}>
          <div
            className={styles.upcomingModalCard}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Upcoming Players Queue"
          >
            <div className={styles.upcomingHeader}>
              <div>
                <h3 className={styles.upcomingTitle}>UPCOMING PLAYERS</h3>
                <div className={styles.upcomingSubLine}>
                  <span className="tabular-nums">{upcomingPlayersList.length} remaining in auction pool</span>
                  {roomState?.queuedNextSet && (
                    <span className={styles.upcomingQueuedTag}>
                      QUEUED NEXT SET: {roomState.queuedNextSet}
                    </span>
                  )}
                </div>
              </div>
              <button
                type="button"
                className={styles.upcomingCloseBtn}
                onClick={() => setShowUpcomingModal(false)}
                aria-label="Close upcoming players"
              >
                <IconClose size={16} />
              </button>
            </div>

            {upcomingFilterSets.length > 0 && (
              <div className={styles.upcomingFilterBar} role="tablist" aria-label="Filter upcoming set">
                <button
                  type="button"
                  role="tab"
                  aria-selected={upcomingSetFilter === 'ALL'}
                  className={`${styles.upcomingFilterChip} ${
                    upcomingSetFilter === 'ALL' ? styles.upcomingFilterChipActive : ''
                  }`}
                  onClick={() => setUpcomingSetFilter('ALL')}
                >
                  ALL ({upcomingPlayersList.length})
                </button>
                {upcomingFilterSets.map((s) => (
                  <button
                    key={s.code}
                    type="button"
                    role="tab"
                    aria-selected={upcomingSetFilter === s.code}
                    className={`${styles.upcomingFilterChip} ${
                      upcomingSetFilter === s.code ? styles.upcomingFilterChipActive : ''
                    }`}
                    onClick={() => setUpcomingSetFilter(s.code)}
                  >
                    {s.code} ({s.count})
                  </button>
                ))}
              </div>
            )}

            <div className={styles.upcomingList}>
              {(() => {
                const filtered = upcomingSetFilter === 'ALL'
                  ? upcomingPlayersList
                  : upcomingPlayersList.filter(
                      (item) => (item.player.auctionSet || 'UBOWL') === upcomingSetFilter
                    );
                if (filtered.length === 0) {
                  return (
                    <div className={styles.emptyPanelState}>
                      <div className={styles.emptyPanelTitle}>NO UPCOMING PLAYERS</div>
                      <div className={styles.emptyPanelSub}>
                        You are on the final lot in this view.
                      </div>
                    </div>
                  );
                }
                return filtered.map(({ lotNumber: upLot, player }) => (
                  <div key={`${upLot}-${player.id}`} className={styles.upcomingItemRow}>
                    <div className={styles.upcomingItemLeft}>
                      <span className={`${styles.upcomingOrderPill} tabular-nums`}>#{upLot}</span>
                      <div className={styles.upcomingPlayerMeta}>
                        <span className={styles.upcomingPlayerName}>{player.name}</span>
                        <div className={styles.upcomingPlayerBadges}>
                          <span className={styles.upcomingSetTag}>{player.auctionSet || 'UBOWL'}</span>
                          <span>{player.subRole || player.role}</span>
                          {player.isOverseas && <span className={styles.upcomingOsTag}>OS</span>}
                          <span className="tabular-nums">OVR {player.auction.overallRating}</span>
                        </div>
                      </div>
                    </div>
                    <span className={`${styles.upcomingPrice} tabular-nums`}>
                      {formatPriceLakhs(player.auction.basePriceLakhs)}
                    </span>
                  </div>
                ));
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Host End Confirmation Modal */}
      {showEndConfirm && (
        <div className={styles.modalOverlay} onClick={() => setShowEndConfirm(false)}>
          <div className={styles.concludedModalCard} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className={styles.modalIconDanger}>
              <IconAlert size={28} />
            </div>
            <h3 className={styles.concludedTitle}>End Auction Early?</h3>
            <p className={styles.concludedText}>
              {hasConnectedDiscord
                ? 'Are you sure you want to conclude this auction room? The current bidding stage will close, rosters will be locked, and connected Discord managers will receive their squad report in Discord DMs.'
                : 'Are you sure you want to conclude this auction room? The current bidding stage will close and all final rosters will be locked.'}
            </p>
            {canTriggerUnsoldReEntry && (
              <p className={styles.concludedText} style={{ color: 'var(--gold-bright)', marginTop: 0 }}>
                {eligibleUnsoldInfo.unsoldCount} unsold player(s) are available while{' '}
                {eligibleUnsoldInfo.underfilledTeams.map((t) => `${t.teamCode} (${t.count}/${t.maxSquadSize})`).join(', ')}{' '}
                still have open squad space.
              </p>
            )}
            <div className={styles.modalActionRow}>
              <button
                type="button"
                className={styles.modalSecondaryBtn}
                onClick={() => setShowEndConfirm(false)}
              >
                CANCEL
              </button>
              {canTriggerUnsoldReEntry && (
                <button
                  type="button"
                  className={styles.startTournamentBtn}
                  onClick={() => {
                    setShowEndConfirm(false);
                    roomClient?.triggerUnsoldVoting();
                  }}
                  disabled={wsConnected === false}
                >
                  <IconVote size={14} />
                  <span>VOTE UNSOLD ({eligibleUnsoldInfo.unsoldCount})</span>
                </button>
              )}
              <button
                type="button"
                className={styles.modalDangerBtn}
                onClick={() => {
                  setShowEndConfirm(false);
                  roomClient?.endAuction();
                }}
              >
                {hasConnectedDiscord ? 'END & SEND SQUAD DMS' : 'END AUCTION'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Auction Concluded Celebration & Dynamic Franchise Rankings View */}
      {isAuctionCompleted && (
        <div className={styles.concludedStageWrap}>
          <div
            className={
              finalRankings.length > 0 ? styles.concludedLeaderboardCard : styles.concludedModalCard
            }
            role="dialog"
            aria-modal="true"
            aria-label="Final Franchise Rankings"
          >
            <div className={styles.leaderboardHeader}>
              <div className={styles.concludedTrophy}>
                <IconTrophy size={32} />
              </div>
              <div className={styles.leaderboardTitleGroup}>
                <h2 className={styles.concludedTitle}>FINAL FRANCHISE RANKINGS</h2>
                <p className={styles.concludedText} style={{ margin: 0 }}>
                  Evaluated on Playing Core formation, tactical role coverage, bench balance &amp; minimum squad completion ({roomState?.config?.minSquadSize ?? 18} players).
                </p>
              </div>
            </div>

            {finalRankings.length > 0 && (() => {
              const champion = finalRankings[0];
              const coreLabel = champion.coreSize <= 5 ? 'CORE V' : 'CORE XI';
              return (
                <>
                  <div
                    className={`${styles.championBanner} ${
                      !champion.qualified ? styles.championBannerIncomplete : ''
                    }`}
                  >
                    {champion.qualified ? (
                      <>
                        <span className={styles.championPill}>#1 CHAMPION</span>
                        <span className={styles.championName}>
                          {IPL_TEAM_FULL_NAMES[champion.teamCode] || champion.teamCode} ({champion.ownerUsername})
                        </span>
                        <span className={`${styles.championScore} tabular-nums`}>
                          {champion.overallScore.toFixed(1)} PTS · GRADE {champion.grade}
                        </span>
                      </>
                    ) : (
                      <>
                        <span className={styles.incompletePill}>NO QUALIFIED CHAMPION</span>
                        <span className={styles.championName}>
                          No franchise reached the {champion.minSquadSize}-player minimum before close
                        </span>
                      </>
                    )}
                  </div>

                  {/* Desktop Formatted Leaderboard Table */}
                  <div className={styles.leaderboardTableWrap}>
                    <table className={styles.leaderboardTable}>
                      <thead>
                        <tr>
                          <th>RANK</th>
                          <th>FRANCHISE &amp; OWNER</th>
                          <th>SQUAD</th>
                          <th>{coreLabel}</th>
                          <th>SUPPORT</th>
                          <th>RATING</th>
                        </tr>
                      </thead>
                      <tbody>
                        {finalRankings.map((team) => {
                          const isSelected = activeRankedTeam?.teamCode === team.teamCode;
                          const isMine = team.teamCode === myTeamCode;
                          const accentColor = getReadableTeamTextColor(
                            team.teamCode,
                            IPL_TEAM_COLORS[team.teamCode] || '#d4af37'
                          );
                          return (
                            <tr
                              key={team.teamCode}
                              className={`${styles.leaderboardRow} ${
                                isSelected ? styles.leaderboardRowSelected : ''
                              } ${!team.qualified ? styles.leaderboardRowIncomplete : ''}`}
                              onClick={() => setSelectedRankTeam(team.teamCode)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  setSelectedRankTeam(team.teamCode);
                                }
                              }}
                              tabIndex={0}
                              role="button"
                              aria-pressed={isSelected}
                            >
                              <td>
                                <span
                                  className={`${styles.rankBadge} ${
                                    !team.qualified
                                      ? styles.rankBadgeInc
                                      : team.rank === 1
                                      ? styles.rankBadgeGold
                                      : team.rank === 2
                                      ? styles.rankBadgeSilver
                                      : team.rank === 3
                                      ? styles.rankBadgeBronze
                                      : ''
                                  } tabular-nums`}
                                >
                                  {team.qualified ? `#${team.rank}` : 'INC'}
                                </span>
                              </td>
                              <td>
                                <div className={styles.lbTeamCell}>
                                  <span
                                    className={styles.lbTeamCodePill}
                                    style={{
                                      borderColor: accentColor,
                                      color: accentColor,
                                    }}
                                  >
                                    {team.teamCode}
                                  </span>
                                  <div className={styles.lbTeamMeta}>
                                    <div className={styles.lbTeamNameRow}>
                                      <span className={styles.lbTeamName}>
                                        {IPL_TEAM_FULL_NAMES[team.teamCode] || team.teamCode}
                                      </span>
                                      {isMine && <span className={styles.lbYouTag}>YOU</span>}
                                    </div>
                                    <span className={styles.lbOwnerName}>@{team.ownerUsername}</span>
                                  </div>
                                </div>
                              </td>
                              <td className="tabular-nums">
                                <span
                                  className={
                                    team.qualified ? styles.lbStatusQualified : styles.lbStatusMissing
                                  }
                                >
                                  {team.signedCount}/{team.minSquadSize}
                                </span>
                                <div className={styles.lbSubCell}>
                                  {team.qualified
                                    ? `OS ${team.overseasCount} · ₹${(team.purseRemainingLakhs / 100).toFixed(1)}Cr left`
                                    : `${team.emptySlots} empty`}
                                </div>
                              </td>
                              <td className="tabular-nums">
                                <strong>{team.coreScore.toFixed(1)}</strong>
                                <div className={styles.lbSubCell}>Form {team.formationScore.toFixed(0)}</div>
                              </td>
                              <td className="tabular-nums">
                                {team.supportScore !== null ? (
                                  <>
                                    <strong>{team.supportScore.toFixed(1)}</strong>
                                    <div className={styles.lbSubCell}>{team.supportCount} players</div>
                                  </>
                                ) : (
                                  <span className={styles.lbMuted}>—</span>
                                )}
                              </td>
                              <td>
                                <div className={styles.lbScoreCell}>
                                  <strong className={`${styles.lbTotalScore} tabular-nums`}>
                                    {team.overallScore.toFixed(1)}
                                  </strong>
                                  <span
                                    className={`${styles.gradePill} ${
                                      !team.qualified
                                        ? styles.gradeInc
                                        : team.grade === 'S' || team.grade === 'A+'
                                        ? styles.gradeTop
                                        : ''
                                    }`}
                                  >
                                    {team.grade}
                                  </span>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Leaderboard Cards */}
                  <div className={styles.leaderboardMobileList}>
                    {finalRankings.map((team) => {
                      const isSelected = activeRankedTeam?.teamCode === team.teamCode;
                      return (
                        <button
                          key={team.teamCode}
                          type="button"
                          className={`${styles.lbMobileCard} ${
                            isSelected ? styles.lbMobileCardSelected : ''
                          }`}
                          onClick={() => setSelectedRankTeam(team.teamCode)}
                        >
                          <div className={styles.lbMobileTop}>
                            <span
                              className={`${styles.rankBadge} ${
                                !team.qualified
                                  ? styles.rankBadgeInc
                                  : team.rank === 1
                                  ? styles.rankBadgeGold
                                  : ''
                              } tabular-nums`}
                            >
                              {team.qualified ? `#${team.rank}` : 'INC'}
                            </span>
                            <strong>{team.teamCode}</strong>
                            <span className={styles.lbOwnerName}>@{team.ownerUsername}</span>
                            {team.teamCode === myTeamCode && <span className={styles.lbYouTag}>YOU</span>}
                            <span className={`${styles.lbTotalScore} tabular-nums`} style={{ marginLeft: 'auto' }}>
                              {team.overallScore.toFixed(1)}
                            </span>
                            <span className={styles.gradePill}>{team.grade}</span>
                          </div>
                          <div className={styles.lbMobileSub}>
                            Squad {team.signedCount}/{team.minSquadSize} · {coreLabel} {team.coreScore.toFixed(1)}
                            {team.supportScore !== null ? ` · Support ${team.supportScore.toFixed(1)}` : ''}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Dynamic Scouting Verdict, Pros & Cons for Selected Team */}
                  {activeRankedTeam && (
                    <div className={styles.scoutingPanel}>
                      <div className={styles.scoutingHeader}>
                        <div>
                          <div className={styles.scoutingTitle}>
                            {IPL_TEAM_FULL_NAMES[activeRankedTeam.teamCode] || activeRankedTeam.teamCode} · SCOUTING VERDICT
                          </div>
                          <p className={styles.scoutingHeadline}>{activeRankedTeam.headlineSummary}</p>
                        </div>
                        <div className={styles.scoutingMetricsRow}>
                          <span className={`${styles.scoutingMetricChip} tabular-nums`}>
                            {activeRankedTeam.coreSize <= 5 ? 'Core V' : 'Core XI'}:{' '}
                            <strong>{activeRankedTeam.coreScore.toFixed(1)}</strong>
                          </span>
                          <span className={`${styles.scoutingMetricChip} tabular-nums`}>
                            Formation: <strong>{activeRankedTeam.formationScore.toFixed(1)}</strong>
                          </span>
                          {activeRankedTeam.supportScore !== null && (
                            <span className={`${styles.scoutingMetricChip} tabular-nums`}>
                              Support: <strong>{activeRankedTeam.supportScore.toFixed(1)}</strong>
                            </span>
                          )}
                          <span className={`${styles.scoutingMetricChip} tabular-nums`}>
                            Purse Eff: <strong>{activeRankedTeam.efficiencyScore.toFixed(1)}</strong>
                          </span>
                          {activeRankedTeam.imbalancePenalty > 0 && (
                            <span className={`${styles.scoutingPenaltyChip} tabular-nums`}>
                              Imbalance: -{activeRankedTeam.imbalancePenalty.toFixed(1)}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className={styles.prosConsGrid}>
                        <div className={styles.prosBox}>
                          <div className={styles.prosTitle}>
                            <IconCheck size={13} /> PROS &amp; STRENGTHS
                          </div>
                          <ul className={styles.scoutingList}>
                            {activeRankedTeam.pros.map((p, idx) => (
                              <li key={idx}>{p}</li>
                            ))}
                          </ul>
                        </div>

                        <div className={styles.consBox}>
                          <div className={styles.consTitle}>
                            <IconAlert size={13} /> CONS &amp; WEAK SPOTS
                          </div>
                          <ul className={styles.scoutingList}>
                            {activeRankedTeam.cons.map((c, idx) => (
                              <li key={idx}>{c}</li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              );
            })()}

            {finalRankings.length === 0 && (
              <div className={styles.concludedSummaryBox}>
                <div className={styles.concludedTeamTitle}>
                  {myTeamCode ? `${myTeamCode} FRANCHISE` : 'YOUR SQUAD'}
                </div>
                <div className={styles.concludedStatLine}>
                  • Players Signed: <strong className="tabular-nums">{myRoster?.players?.length ?? 0}</strong> /{' '}
                  {roomState?.config?.maxSquadSize ?? 18}
                </div>
                <div className={styles.concludedStatLine}>
                  • Purse Remaining: <strong className="tabular-nums">₹{purseRemainingCr} Cr</strong>
                </div>
              </div>
            )}

            {hasConnectedDiscord && (
              <div className={styles.dmSentNotice}>
                <IconMail size={18} className={styles.dmSentIcon} />
                <div className={styles.dmSentSub}>
                  Squad reports are automatically delivered to connected Discord DMs when bot DMs are enabled.
                </div>
              </div>
            )}

            {tournamentEligibility && !roomState?.tournament && (
              <div
                className={`${styles.tournamentGateCard} ${
                  tournamentEligibility.eligible
                    ? styles.tournamentGateReady
                    : styles.tournamentGateBlocked
                }`}
              >
                <div className={styles.tournamentGateHeader}>
                  <IconTrophy size={15} />
                  <span>
                    {tournamentEligibility.eligible
                      ? `TOURNAMENT READY (${tournamentEligibility.eligibleTeams.length} ELIGIBLE TEAMS)`
                      : 'TOURNAMENT UNAVAILABLE'}
                  </span>
                </div>
                {tournamentEligibility.eligible ? (
                  <p className={styles.tournamentGateSub}>
                    Eligible franchises: <strong>{tournamentEligibility.eligibleTeams.join(', ')}</strong>.
                    {tournamentEligibility.ineligibleTeams.length > 0
                      ? ` Excluded (illegal XI): ${tournamentEligibility.ineligibleTeams
                          .map((t) => `${t.teamCode} (${t.reasons[0] || 'ineligible'})`)
                          .join('; ')}.`
                      : ' Every franchise meets the 11-player, max 4 overseas, min 1 WK rule.'}
                  </p>
                ) : (
                  <ul className={styles.tournamentGateList}>
                    {tournamentEligibility.reasons.map((reason, idx) => (
                      <li key={idx}>{reason}</li>
                    ))}
                    {tournamentEligibility.ineligibleTeams.map((team) => (
                      <li key={team.teamCode}>
                        <strong>{team.teamCode}:</strong> {team.reasons.join(' ')}
                      </li>
                    ))}
                  </ul>
                )}
                {!tournamentEligibility.eligible && null}
                {tournamentEligibility.eligible && !isHost && (
                  <div className={styles.tournamentHostWaitNote}>
                    Waiting for host to launch the Tournament…
                  </div>
                )}
                {tournamentEligibility.eligible && isHost && wsConnected === false && (
                  <div className={styles.tournamentHostWaitNote}>
                    Reconnecting to server before Tournament can start…
                  </div>
                )}
              </div>
            )}

            {canTriggerUnsoldReEntry && (
              <div className={styles.tournamentGateCard}>
                <div className={styles.tournamentGateHeader}>
                  <IconVote size={15} />
                  <span>UNSOLD POOL AVAILABLE ({eligibleUnsoldInfo.unsoldCount} PLAYERS)</span>
                </div>
                <p className={styles.tournamentGateSub}>
                  Squads with remaining space:{' '}
                  <strong>
                    {eligibleUnsoldInfo.underfilledTeams
                      .map((t) => `${t.teamCode} (${t.count}/${t.maxSquadSize})`)
                      .join(', ')}
                  </strong>
                  . {isHost
                    ? 'Open the democratic Unsold Re-Entry Vote so managers can bring unsold players back under the hammer.'
                    : 'The host can open an Unsold Re-Entry Vote before starting the Tournament.'}
                </p>
              </div>
            )}

            <div className={styles.modalActionRow}>
              {canTriggerUnsoldReEntry && isHost && (
                <button
                  type="button"
                  className={styles.viewSquadBtn}
                  onClick={() => roomClient?.triggerUnsoldVoting()}
                  disabled={wsConnected === false}
                  style={{ margin: 0, flex: '1 1 180px', minHeight: '44px', padding: '10px 14px' }}
                >
                  <IconReset size={15} />
                  <span>RE-RUN UNSOLD ({eligibleUnsoldInfo.unsoldCount})</span>
                </button>
              )}
              {tournamentEligibility?.eligible && !roomState?.tournament && isHost && onStartTournament && (
                <button
                  type="button"
                  className={styles.startTournamentBtn}
                  onClick={onStartTournament}
                  disabled={wsConnected === false}
                >
                  <IconTrophy size={15} />
                  <span>START TOURNAMENT</span>
                </button>
              )}
              {onViewSquadPitch && (
                <button
                  type="button"
                  className={styles.viewSquadBtn}
                  onClick={onViewSquadPitch}
                  style={{ margin: 0, flex: 1, minHeight: '44px', padding: '10px' }}
                >
                  <IconShield size={15} />
                  <span>VIEW SQUAD PITCH</span>
                </button>
              )}
              {onReturnHome && (
                <button
                  type="button"
                  className={styles.bidPaddleBtn}
                  onClick={onReturnHome}
                  style={{ margin: 0, flex: 1, minHeight: '44px', padding: '10px', fontSize: '13px' }}
                >
                  <IconHome size={15} />
                  <span>RETURN HOME</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Inter-Set Democratic Voting Modal */}
      {roomState?.setVotingState && (
        <div className={styles.setVotingBackdrop}>
          <div className={styles.setVotingModalCard} role="dialog" aria-modal="true">
            <div className={styles.setVotingHeader}>
              <div className={styles.setVotingBadge}>
                <IconVote size={13} />
                <span>
                  INTER-SET VOTE · {roomState.setVotingState.status === 'VOTING' ? `${setVotingSecondsRemaining}s REMAINING` : 'RESOLVED'}
                </span>
              </div>
              <h2 className={styles.setVotingTitle}>
                SET {roomState.setVotingState.currentSetFinished} FINISHED
              </h2>
              <p className={styles.setVotingSubtitle}>
                Vote for the next auction set to bring forward. A strict majority (&gt;50%) brings that set next; otherwise normal IPL sequence continues.
              </p>
            </div>

            {roomState.setVotingState.status === 'RESOLVED' ? (
              <div
                className={`${styles.setVotingResolvedBox} ${
                  roomState.setVotingState.hasMajority ? styles.resolvedMajority : styles.resolvedDefault
                }`}
              >
                {roomState.setVotingState.hasMajority ? (
                  <>
                    <div className={styles.resolvedIcon}>
                      <IconTrophy size={28} />
                    </div>
                    <div className={styles.resolvedHeading}>
                      SET {roomState.setVotingState.winningSet} WON BY MAJORITY!
                    </div>
                    <div className={styles.resolvedSub}>
                      {(roomState.setVotingState.winningSet && AUCTION_SET_MAP[roomState.setVotingState.winningSet]?.name) || roomState.setVotingState.winningSet} lots will be brought forward next!
                    </div>
                  </>
                ) : (
                  <>
                    <div className={styles.resolvedIcon}>
                      <IconBalance size={28} />
                    </div>
                    <div className={styles.resolvedHeading}>
                      NO MAJORITY — CONTINUING IN ORDER
                    </div>
                    <div className={styles.resolvedSub}>
                      Continuing with standard sequence: SET {roomState.setVotingState.winningSet} ({(roomState.setVotingState.winningSet && AUCTION_SET_MAP[roomState.setVotingState.winningSet]?.name) || roomState.setVotingState.winningSet})
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className={styles.setVotingGrid}>
                {roomState.setVotingState.eligibleSets.map((setCode) => {
                  const setDef = AUCTION_SET_MAP[setCode];
                  const voteCount = Object.values(roomState.setVotingState!.votes).filter((s) => s === setCode).length;
                  const isMyVote = Boolean(user?.id && roomState.setVotingState!.votes[user.id] === setCode);

                  return (
                      <button
                        key={setCode}
                        type="button"
                        className={`${styles.setOptionCard} ${isMyVote ? styles.setOptionActive : ''}`}
                        onClick={() => roomClient?.voteNextSet(setCode)}
                        disabled={isSpectator || (!myTeamCode && !isHost)}
                      >
                      <div className={styles.setOptionTop}>
                        <span className={styles.setOptionCode}>SET {setCode}</span>
                        <span className={`${styles.setOptionVotes} ${voteCount > 0 ? styles.hasVotes : ''} tabular-nums`}>
                          <IconVote size={12} />
                          <span>{voteCount}</span>
                        </span>
                      </div>
                      <div className={styles.setOptionName}>
                        {setDef?.name || setCode}
                      </div>
                      <div className={styles.setOptionDesc}>
                        {setDef?.description || 'IPL Auction Set'}
                      </div>
                      {isMyVote && (
                        <div className={styles.setOptionMyVoteTag}>
                          <IconCheck size={12} />
                          <span>YOUR VOTE</span>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Unsold Re-Entry Democratic Voting Modal */}
      {roomState?.unsoldVotingState && (
        <div className={styles.setVotingBackdrop}>
          <div className={styles.setVotingModalCard} role="dialog" aria-modal="true" aria-label="Unsold players re-entry vote">
            <div className={styles.setVotingHeader}>
              <div className={styles.setVotingBadge}>
                <IconVote size={13} />
                <span>
                  UNSOLD RE-ENTRY VOTE ·{' '}
                  {roomState.unsoldVotingState.status === 'VOTING'
                    ? `${unsoldVotingSecondsRemaining}s REMAINING`
                    : 'RESOLVED'}
                </span>
              </div>
              <h2 className={styles.setVotingTitle}>ALL AUCTION SETS COMPLETE</h2>
              <p className={styles.setVotingSubtitle}>
                {roomState.unsoldVotingState.unsoldCount} unsold player(s) available while squads still have space (
                {roomState.unsoldVotingState.underfilledTeams
                  .map((t) => `${t.teamCode} ${t.count}/${t.maxSquadSize}`)
                  .join(', ')}
                ). Majority (&gt;50%) YES re-runs all unsold lots.
              </p>
            </div>

            {roomState.unsoldVotingState.status === 'RESOLVED' ? (
              <div
                className={`${styles.setVotingResolvedBox} ${
                  roomState.unsoldVotingState.approved ? styles.resolvedMajority : styles.resolvedDefault
                }`}
              >
                <div className={styles.resolvedIcon}>
                  {roomState.unsoldVotingState.approved ? <IconTrophy size={28} /> : <IconBalance size={28} />}
                </div>
                <div className={styles.resolvedHeading}>
                  {roomState.unsoldVotingState.approved
                    ? 'UNSOLD RE-AUCTION APPROVED!'
                    : 'NO MAJORITY — ENDING AUCTION'}
                </div>
                <div className={styles.resolvedSub}>
                  {roomState.unsoldVotingState.approved
                    ? `Bringing back ${roomState.unsoldVotingState.unsoldCount} unsold player(s) for another bidding pass.`
                    : 'Proceeding directly to final franchise ratings & results.'}
                </div>
              </div>
            ) : (
              <div className={styles.setVotingGrid}>
                {(['YES', 'NO'] as const).map((choice) => {
                  const voteCount = Object.values(roomState.unsoldVotingState!.votes).filter((c) => c === choice).length;
                  const isMyVote = Boolean(user?.id && roomState.unsoldVotingState!.votes[user.id] === choice);
                  return (
                    <button
                      key={choice}
                      type="button"
                      className={`${styles.setOptionCard} ${isMyVote ? styles.setOptionActive : ''}`}
                      onClick={() => roomClient?.voteUnsoldRedo(choice)}
                      disabled={isSpectator || !myTeamCode}
                    >
                      <div className={styles.setOptionTop}>
                        <span className={styles.setOptionCode}>
                          {choice === 'YES' ? 'REDO UNSOLD' : 'END AUCTION'}
                        </span>
                        <span className={`${styles.setOptionVotes} ${voteCount > 0 ? styles.hasVotes : ''} tabular-nums`}>
                          <IconVote size={12} />
                          <span>{voteCount}</span>
                        </span>
                      </div>
                      <div className={styles.setOptionName}>
                        {choice === 'YES'
                          ? `Re-run ${roomState.unsoldVotingState!.unsoldCount} Unsold Lots`
                          : 'Close & Finish Auction'}
                      </div>
                      <div className={styles.setOptionDesc}>
                        {choice === 'YES'
                          ? 'Give underfilled teams another shot at unsold players.'
                          : 'Lock all squads immediately and finalize rankings.'}
                      </div>
                      {isMyVote && (
                        <div className={styles.setOptionMyVoteTag}>
                          <IconCheck size={12} />
                          <span>YOUR VOTE</span>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
