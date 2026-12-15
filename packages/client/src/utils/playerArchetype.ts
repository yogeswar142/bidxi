import { Player } from '@ipl-mock-auction/shared';

export type CardTier = 'MARQUEE' | 'TIER_1' | 'TIER_2';

export interface VisualArchetype {
  id: string;
  name: string;
  imageSrc: string;
  badgeLabel: string;
  badgeColor: string;
}

const SPINNER_NAMES = [
  'rashid', 'chahal', 'narine', 'kuldeep', 'ashwin', 'jadeja', 'axar',
  'bishnoi', 'varun', 'hasaranga', 'theekshana', 'zampa', 'tahir', 'mishra',
  'santner', 'noor', 'sundar', 'markande', 'gopal', 'karn'
];

const CAPTAIN_NAMES = [
  'dhoni', 'rohit', 'kohli', 'williamson', 'warner', 'du plessis',
  'rahane', 'dhawan', 'kl rahul', 'shreyas', 'cummins', 'samson'
];

export function getPlayerArchetype(player: Player): VisualArchetype {
  const lowerName = player.name.toLowerCase();

  if (player.role === 'WICKET_KEEPER') {
    return {
      id: 'keeper',
      name: 'Wicketkeeper Finisher',
      imageSrc: '/assets/players/archetype-keeper.webp',
      badgeLabel: 'WICKETKEEPER',
      badgeColor: '#00E5FF',
    };
  }

  if (player.role === 'ALL_ROUNDER') {
    return {
      id: 'allrounder',
      name: 'Power All-Rounder',
      imageSrc: '/assets/players/archetype-allrounder.webp',
      badgeLabel: 'ALL-ROUNDER',
      badgeColor: '#10B981',
    };
  }

  if (player.role === 'BOWLER') {
    const isSpinner = SPINNER_NAMES.some((n) => lowerName.includes(n));
    if (isSpinner) {
      return {
        id: 'spinner',
        name: 'Mystery Spinner',
        imageSrc: '/assets/players/archetype-spinner.webp',
        badgeLabel: 'SPIN BOWLER',
        badgeColor: '#8B5CF6',
      };
    }
    return {
      id: 'pacer',
      name: 'Express Pacer',
      imageSrc: '/assets/players/archetype-pacer.webp',
      badgeLabel: 'FAST BOWLER',
      badgeColor: '#EF4444',
    };
  }

  // Default: BATTER
  const isCaptain =
    player.captaincyExperience > 0 ||
    player.age >= 34 ||
    CAPTAIN_NAMES.some((n) => lowerName.includes(n));

  if (isCaptain) {
    return {
      id: 'captain',
      name: 'Tactical Captain',
      imageSrc: '/assets/players/archetype-captain.webp',
      badgeLabel: 'CAPTAIN / ANCHOR',
      badgeColor: '#D4AF37',
    };
  }

  return {
    id: 'batter',
    name: 'Top-Order Batter',
    imageSrc: '/assets/players/archetype-batter.webp',
    badgeLabel: 'BATTER',
    badgeColor: '#F59E0B',
  };
}

export function getPlayerTier(player: Player): CardTier {
  const baseLakhs = player.auction.basePriceLakhs;
  const rating = player.auction.overallRating;

  if (baseLakhs >= 200 || rating >= 86) {
    return 'MARQUEE';
  }
  if (baseLakhs >= 100 || rating >= 70) {
    return 'TIER_1';
  }
  return 'TIER_2';
}

export function formatPriceLakhs(lakhs: number): string {
  if (lakhs >= 100) {
    const cr = (lakhs / 100).toFixed(2);
    return `₹ ${cr.endsWith('.00') ? cr.slice(0, -3) : cr} Cr`;
  }
  return `₹ ${lakhs} L`;
}

export const IPL_TEAM_COLORS: Record<string, string> = {
  CSK: '#FBBF24',
  MI: '#2563EB',
  RCB: '#DC2626',
  KKR: '#7C3AED',
  RR: '#EC4899',
  SRH: '#F97316',
  GT: '#1E3A8A',
  LSG: '#06B6D4',
  DC: '#1D4ED8',
  PK: '#B91C1C',
  XI: '#F59E0B',
};

const IPL_TEAM_TEXT_COLORS: Record<string, string> = {
  CSK: '#FCD34D',
  MI: '#60A5FA',
  RCB: '#F87171',
  KKR: '#C084FC',
  RR: '#F472B6',
  SRH: '#FB923C',
  GT: '#7DD3FC',
  LSG: '#22D3EE',
  DC: '#93C5FD',
  PK: '#FCA5A5',
  XI: '#F5C84B',
};

export function getReadableTeamTextColor(teamCode: string, fallback = '#22E6FF'): string {
  return IPL_TEAM_TEXT_COLORS[teamCode] || IPL_TEAM_COLORS[teamCode] || fallback;
}

export const IPL_TEAM_FULL_NAMES: Record<string, string> = {
  CSK: 'Chennai Super Kings',
  MI: 'Mumbai Indians',
  RCB: 'Royal Challengers Bengaluru',
  KKR: 'Kolkata Knight Riders',
  RR: 'Rajasthan Royals',
  SRH: 'Sunrisers Hyderabad',
  GT: 'Gujarat Titans',
  LSG: 'Lucknow Super Giants',
  DC: 'Delhi Capitals',
  PK: 'Punjab Kings',
  XI: 'Your Franchise',
};

