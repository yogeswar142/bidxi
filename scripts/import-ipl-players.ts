import * as fs from 'fs';
import * as path from 'path';
import type { PlayerTrait } from '../packages/shared/src/types/player';

export interface RawPlayerRow {
  Player: string;
  COUNTRY: string;
  TEAM: string;
  AGE: string;
  'CAPTAINCY EXP': string;
  Paying_Role: string;
  Mat: string;
  Inns: string;
  Runs: string;
  BF: string;
  HS: string;
  Avg: string;
  SR: string;
  NO: string;
  '4s': string;
  '6s': string;
  '0s': string;
  '50s': string;
  '100s': string;
  TMat: string;
  TInns: string;
  TRuns: string;
  TBF: string;
  THS: string;
  TAvg: string;
  TSR: string;
  TNO: string;
  T4s: string;
  T6s: string;
  T0s: string;
  T50s: string;
  T100s: string;
  B_Inns: string;
  B_Balls: string;
  B_Runs: string;
  B_Maidens: string;
  B_Wkts: string;
  B_Avg: string;
  B_Econ: string;
  B_SR: string;
  B_4w: string;
  B_5w: string;
  B_TInns: string;
  B_TBalls: string;
  B_TRuns: string;
  B_TMaidens: string;
  B_TWkts: string;
  B_TAvg: string;
  B_TEcon: string;
  B_TSR: string;
  B_T4w: string;
  B_T5w: string;
  SOLD_PRICE: string;
}

// Known wicketkeepers in IPL context (case-insensitive)
const KNOWN_WICKET_KEEPERS = new Set([
  'ms dhoni',
  'rishabh pant',
  'quinton de kock',
  'kl rahul',
  'k l rahul',
  'sanju samson',
  'dinesh karthik',
  'ishan kishan',
  'wriddhiman saha',
  'nicholas pooran',
  'matthew wade',
  'sam billings',
  'anuj rawat',
  'jitesh sharma',
  'glenn phillips',
  'rahmanullah gurbaz',
  'ks bharat',
  'srikar bharat',
  'jagadeesan narayan',
  'dhruv jurel',
]);

const KNOWN_SPINNERS = new Set([
  'maheesh theekshana',
  'prashant solanki',
  'kuldeep yadav',
  'sai kishore',
  'varun chakaravarthy',
  'anukul roy',
  'ravi bishnoi',
  'murugan ashwin',
  'mayank markande',
  'rahul chahar',
  'yuzvendra chahal',
  'moeen ali',
  'ravindra jadeja',
  'mitchell santner',
  'axar patel',
  'rashid khan',
  'sunil narine',
  'krunal pandya',
  'ayush badoni',
  'krishnappa gowtham',
  'hrithik shokeen',
  'fabian allen',
  'kumar kartikeya singh',
  'shahbaz ahmed',
  'wanindu hasaranga',
  'ravichandran ashwin',
  'washington sundar',
  'shreyas gopal',
  'jagadeesha suchith',
  'harpreet brar',
  'swapnil singh',
]);

const KNOWN_CAPPED_DOMESTIC = new Set([
  'wriddhiman saha',
  'mayank agarwal',
  'cheteshwar pujara',
  'hanuma vihari',
]);

function parseNum(val: string | undefined): number {
  if (!val || val.trim() === '') return 0;
  const cleaned = val.replace(/[^0-9.-]/g, '');
  const n = parseFloat(cleaned);
  return isNaN(n) ? 0 : n;
}

function parseNullableNum(val: string | undefined): number | null {
  if (!val || val.trim() === '' || val.trim() === '-') return null;
  const cleaned = val.replace(/[^0-9.-]/g, '');
  const n = parseFloat(cleaned);
  return isNaN(n) ? null : n;
}

export function slugify(name: string, country: string): string {
  const cleanName = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const cleanCountry = country.toLowerCase().trim();
  return `${cleanName}-${cleanCountry}`;
}

export function parseCsv(content: string): RawPlayerRow[] {
  const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const headers = lines[0].split(',').map((h) => h.trim());
  const rows: RawPlayerRow[] = [];

  for (let i = 1; i < lines.length; i++) {
    const values = lines[i].split(',').map((v) => v.trim());
    const row: any = {};
    headers.forEach((h, idx) => {
      row[h] = values[idx] || '';
    });
    rows.push(row as RawPlayerRow);
  }

  return rows;
}

export function determineRole(payingRole: string, name: string): 'BATTER' | 'BOWLER' | 'ALL_ROUNDER' | 'WICKET_KEEPER' {
  if (KNOWN_WICKET_KEEPERS.has(name.trim().toLowerCase())) {
    return 'WICKET_KEEPER';
  }
  const cleanRole = payingRole.toLowerCase().trim();
  if (cleanRole.includes('all rounder') || cleanRole.includes('all-rounder')) {
    return 'ALL_ROUNDER';
  }
  if (cleanRole.includes('bowling') || cleanRole.includes('bowler')) {
    return 'BOWLER';
  }
  return 'BATTER';
}

export function determineSubRole(
  role: 'BATTER' | 'BOWLER' | 'ALL_ROUNDER' | 'WICKET_KEEPER',
  name: string
): 'BAT' | 'WK' | 'AR' | 'FAST' | 'SPIN' {
  const nameLower = name.trim().toLowerCase();
  if (role === 'WICKET_KEEPER') return 'WK';
  if (role === 'BATTER') return 'BAT';
  if (role === 'ALL_ROUNDER') return 'AR';
  return KNOWN_SPINNERS.has(nameLower) ? 'SPIN' : 'FAST';
}

export function determineCappedStatus(country: string, tMat: number, name: string): 'CAPPED' | 'UNCAPPED' {
  const nameLower = name.trim().toLowerCase();
  if (country !== 'IND') return 'CAPPED';
  if (tMat > 0 || KNOWN_CAPPED_DOMESTIC.has(nameLower)) return 'CAPPED';
  return 'UNCAPPED';
}

/**
 * Deterministic rating formula based on T20 / IPL stats
 * Produces balanced 0-100 scores across batting, bowling, and fielding
 */
const clamp = (val: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, val));

export function calculateRatings(row: RawPlayerRow, role: string) {
  const runs = parseNum(row.Runs);
  const bf = parseNum(row.BF);
  const inns = parseNum(row.Inns);
  const no = parseNum(row.NO);
  const fours = parseNum(row['4s']);
  const sixes = parseNum(row['6s']);
  const f50 = parseNum(row['50s']);
  const f100 = parseNum(row['100s']);

  const truns = parseNum(row.TRuns);
  const tbf = parseNum(row.TBF);
  const tinns = parseNum(row.TInns);
  const tno = parseNum(row.TNO);
  const tfours = parseNum(row.T4s);
  const tsixes = parseNum(row.T6s);
  const tf50 = parseNum(row.T50s);
  const tf100 = parseNum(row.T100s);

  const capExp = parseNum(row['CAPTAINCY EXP']);
  const mat = parseNum(row.Mat);
  const tmat = parseNum(row.TMat);

  const bBalls = parseNum(row.B_Balls);
  const bRuns = parseNum(row.B_Runs);
  const bWkts = parseNum(row.B_Wkts);
  const b4 = parseNum(row.B_4w);
  const b5 = parseNum(row.B_5w);

  const btBalls = parseNum(row.B_TBalls);
  const btRuns = parseNum(row.B_TRuns);
  const btWkts = parseNum(row.B_TWkts);
  const bt4 = parseNum(row.B_T4w);
  const bt5 = parseNum(row.B_T5w);

  // 1. Batting Score (IPL + T20I pooled with Bayesian prior shrinkage)
  let battingScore = 35;
  const totalBatRuns = runs + truns;
  if (totalBatRuns === 0 && role === 'BOWLER') {
    // Pure bowler baseline batting rating (tailender estimate, fully deterministic)
    battingScore = 35;
  } else if (totalBatRuns === 0 && bf + tbf === 0) {
    battingScore = role === 'ALL_ROUNDER' ? 40 : 48;
  } else {
    const wIpl = 1.0;
    const wT20i = 0.85;
    const effBf = bf * wIpl + tbf * wT20i;
    const effRuns = runs * wIpl + truns * wT20i;
    const effOuts = Math.max(0.5, (inns - no) * wIpl + (tinns - tno) * wT20i);
    const effBounds = (fours + sixes * 1.4) * wIpl + (tfours + tsixes * 1.4) * wT20i;
    const priorBf = 200;

    const regAvg = (effRuns + 17 * (priorBf / 22)) / (effOuts + priorBf / 22);
    const regSr = ((effRuns + 112 * (priorBf / 100)) / (effBf + priorBf)) * 100;
    const boundPct = ((effBounds + 0.13 * priorBf) / (effBf + priorBf)) * 100;
    const milestones = f50 + f100 * 2.5 + (tf50 + tf100 * 2.5) * 0.85;
    const batVol = Math.log10(Math.max(10, effRuns + 20)) * 7.2 + Math.min(10, milestones * 0.24);
    const batRaw = clamp(regAvg, 8, 48) * 0.98 + (clamp(regSr, 95, 195) - 95) * 0.34 + boundPct * 0.48 + batVol;
    battingScore = Math.round(clamp(32 + (batRaw - 26) * 0.82, 34, 99));
  }

  // 2. Bowling Score (IPL + T20I pooled with Bayesian prior shrinkage)
  let bowlingScore = 30;
  const totalWkts = bWkts + btWkts;
  if (totalWkts === 0 && (role === 'BATTER' || role === 'WICKET_KEEPER')) {
    // Non-bowler baseline rating
    bowlingScore = 30;
  } else if (bBalls + btBalls === 0) {
    bowlingScore = role === 'ALL_ROUNDER' ? 38 : 48;
  } else {
    const wIpl = 1.0;
    const wT20i = 0.88;
    const effBalls = bBalls * wIpl + btBalls * wT20i;
    const effConceded = bRuns * wIpl + btRuns * wT20i;
    const effWkts = bWkts * wIpl + btWkts * wT20i;
    const effHauls = (b4 + b5 * 2) * wIpl + (bt4 + bt5 * 2) * wT20i;
    const priorBalls = 160;

    const regEcon = ((effConceded + (9.3 / 6) * priorBalls) / (effBalls + priorBalls)) * 6;
    const regBAvg = (effConceded + 36 * (priorBalls / 24)) / (effWkts + priorBalls / 24);
    const regBSR = (effBalls + priorBalls) / (effWkts + priorBalls / 24);
    const wktVol = Math.log10(Math.max(5, effWkts + 4)) * 9.2 + Math.min(7, effHauls * 0.9);
    const econComp = clamp((10.5 - regEcon) * 8.4, 0, 38);
    const avgComp = clamp((42 - regBAvg) * 1.08, 0, 26);
    const srComp = clamp((30 - regBSR) * 1.25, 0, 22);
    const bowlRaw = econComp + avgComp + srComp + wktVol;
    bowlingScore = Math.round(clamp(32 + (bowlRaw - 18) * 0.84, 34, 99));
  }

  // 3. Fielding Score (55-95)
  const totalMatches = mat + tmat;
  const fieldingScore = Math.round(
    clamp(62 + Math.min(20, totalMatches * 0.08) + (role === 'WICKET_KEEPER' ? 8 : 0) + Math.min(4, capExp * 0.5), 55, 95)
  );

  // 4. Overall rating combining batting & bowling fairly across roles -> 60..99
  let composite = 40;
  if (role === 'BATTER' || role === 'WICKET_KEEPER') {
    const bowlBonus = Math.max(0, bowlingScore - 48) * 0.22;
    const wkBonus = role === 'WICKET_KEEPER' ? 1.0 : 0;
    composite = battingScore + bowlBonus + wkBonus + (fieldingScore - 72) * 0.05;
  } else if (role === 'BOWLER') {
    const batBonus = Math.max(0, battingScore - 40) * 0.2;
    composite = bowlingScore + batBonus + (fieldingScore - 72) * 0.05;
  } else {
    const hi = Math.max(battingScore, bowlingScore);
    const lo = Math.min(battingScore, bowlingScore);
    const dualSynergy = lo >= 64 ? 6.0 + (lo - 64) * 0.24 : lo >= 50 ? (lo - 50) * 0.4 : 0;
    composite = hi * 0.65 + lo * 0.35 + dualSynergy + (fieldingScore - 72) * 0.05;
  }

  const overall = Math.round(clamp(60 + ((composite - 39) / (94.0 - 39)) * 39, 60, 99));

  return {
    battingRating: clamp(battingScore, 30, 99),
    bowlingRating: clamp(bowlingScore, 30, 99),
    fieldingRating: clamp(fieldingScore, 50, 95),
    overallRating: overall,
  };
}

/**
 * Game-specific mock-auction reserve price tiers (in Lakhs INR): 20L, 50L, 100L (1 Cr), 150L (1.5 Cr), 200L (2 Cr).
 * NOTE: These are game-balancing tiers designed for our mock auction rules, not a claim of official IPL regulatory rules.
 */
export function determineBasePriceLakhs(overallRating: number, soldPriceStr: string): number {
  if (overallRating >= 89) return 200; // 2 Cr
  if (overallRating >= 82) return 150; // 1.5 Cr
  if (overallRating >= 75) return 100; // 1 Cr
  if (overallRating >= 68) return 50;  // 50 Lakhs
  return 20;                           // 20 Lakhs
}

const CURATED_PLAYER_TRAITS: Record<string, PlayerTrait[]> = {
  // Icons & Marquee Superstars (up to 3 traits, OVR >= 90)
  'virat kohli': ['CHASE_MASTER', 'ANCHOR', 'CLUTCH_PERFORMER'],
  'rohit sharma': ['POWERPLAY_EXPERT', 'CLUTCH_PERFORMER'],
  'suryakumar yadav': ['MIDDLE_OVERS_SPECIALIST', 'DEATH_OVERS_EXPERT', 'CLUTCH_PERFORMER'],
  'jasprit bumrah': ['DEATH_OVERS_EXPERT', 'POWERPLAY_EXPERT', 'CLUTCH_PERFORMER'],
  'ms dhoni': ['DEATH_OVERS_EXPERT', 'CLUTCH_PERFORMER', 'CHASE_MASTER'],
  'k l rahul': ['ANCHOR', 'POWERPLAY_EXPERT', 'CHASE_MASTER'],
  'jos buttler': ['POWERPLAY_EXPERT', 'CHASE_MASTER', 'CLUTCH_PERFORMER'],
  'david warner': ['POWERPLAY_EXPERT', 'ANCHOR', 'CLUTCH_PERFORMER'],
  'shubman gill': ['ANCHOR', 'POWERPLAY_EXPERT', 'CHASE_MASTER'],
  'yashasvi jaiswal': ['POWERPLAY_EXPERT', 'CHASE_MASTER'],
  'ruturaj gaikwad': ['ANCHOR', 'POWERPLAY_EXPERT'],
  'sai sudharsan': ['ANCHOR', 'MIDDLE_OVERS_SPECIALIST'],
  'sanju samson': ['MIDDLE_OVERS_SPECIALIST', 'POWERPLAY_EXPERT'],
  'rishabh pant': ['MIDDLE_OVERS_SPECIALIST', 'CLUTCH_PERFORMER'],
  'nicholas pooran': ['MIDDLE_OVERS_SPECIALIST', 'DEATH_OVERS_EXPERT', 'CHASE_MASTER'],
  'quinton de kock': ['POWERPLAY_EXPERT', 'ANCHOR'],
  'faf du plessis': ['POWERPLAY_EXPERT', 'ANCHOR'],
  'shikhar dhawan': ['POWERPLAY_EXPERT', 'ANCHOR'],
  'shreyas iyer': ['MIDDLE_OVERS_SPECIALIST', 'ANCHOR'],
  'david miller': ['DEATH_OVERS_EXPERT', 'CHASE_MASTER', 'CLUTCH_PERFORMER'],
  'tilak varma': ['MIDDLE_OVERS_SPECIALIST', 'CHASE_MASTER'],
  'rajat patidar': ['MIDDLE_OVERS_SPECIALIST'],
  'rinku singh': ['DEATH_OVERS_EXPERT', 'CLUTCH_PERFORMER'],
  'abhishek sharma': ['POWERPLAY_EXPERT'],
  'prithvi shaw': ['POWERPLAY_EXPERT'],
  'prabhsimran singh': ['POWERPLAY_EXPERT'],
  'devon conway': ['ANCHOR', 'POWERPLAY_EXPERT'],
  'jonny bairstow': ['POWERPLAY_EXPERT'],
  'wriddhiman saha': ['POWERPLAY_EXPERT'],
  'ambati rayudu': ['MIDDLE_OVERS_SPECIALIST', 'CLUTCH_PERFORMER'],
  'dinesh karthik': ['DEATH_OVERS_EXPERT', 'CLUTCH_PERFORMER'],
  'ishan kishan': ['POWERPLAY_EXPERT'],
  'kane williamson': ['ANCHOR', 'CHASE_MASTER'],
  'aiden markram': ['ANCHOR', 'MIDDLE_OVERS_SPECIALIST'],
  'tristan stubbs': ['DEATH_OVERS_EXPERT', 'MIDDLE_OVERS_SPECIALIST'],
  'nitish rana': ['MIDDLE_OVERS_SPECIALIST'],
  'rahul tripathi': ['POWERPLAY_EXPERT'],
  'ajinkya rahane': ['ANCHOR'],
  'manish pandey': ['ANCHOR'],
  'evin lewis': ['POWERPLAY_EXPERT'],
  'shimron hetmyer': ['DEATH_OVERS_EXPERT'],
  'tim david': ['DEATH_OVERS_EXPERT'],
  'shashank singh': ['DEATH_OVERS_EXPERT', 'CHASE_MASTER'],
  'rahul tewatia': ['DEATH_OVERS_EXPERT'],
  // All-rounders
  'hardik pandya': ['DEATH_OVERS_EXPERT', 'CLUTCH_PERFORMER', 'CHASE_MASTER'],
  'ravindra jadeja': ['ANCHOR', 'CLUTCH_PERFORMER'],
  'krunal pandya': ['ANCHOR', 'MIDDLE_OVERS_SPECIALIST'],
  'washington sundar': ['ANCHOR'],
  'andre russell': ['DEATH_OVERS_EXPERT', 'CLUTCH_PERFORMER', 'PARTNERSHIP_BREAKER'],
  'sunil narine': ['MIDDLE_OVERS_SPECIALIST', 'POWERPLAY_EXPERT', 'CLUTCH_PERFORMER'],
  'rashid khan': ['MIDDLE_OVERS_SPECIALIST', 'PARTNERSHIP_BREAKER', 'CLUTCH_PERFORMER'],
  'axar patel': ['MIDDLE_OVERS_SPECIALIST', 'ANCHOR'],
  'glenn maxwell': ['MIDDLE_OVERS_SPECIALIST', 'PARTNERSHIP_BREAKER'],
  'moeen ali': ['MIDDLE_OVERS_SPECIALIST', 'POWERPLAY_EXPERT'],
  'liam livingstone': ['DEATH_OVERS_EXPERT', 'MIDDLE_OVERS_SPECIALIST'],
  'marcus stoinis': ['DEATH_OVERS_EXPERT', 'CHASE_MASTER'],
  'dwayne bravo': ['DEATH_OVERS_EXPERT', 'PARTNERSHIP_BREAKER', 'CLUTCH_PERFORMER'],
  'wanindu hasaranga': ['MIDDLE_OVERS_SPECIALIST', 'PARTNERSHIP_BREAKER'],
  'mitchell marsh': ['POWERPLAY_EXPERT'],
  'mitchell santner': ['ANCHOR', 'MIDDLE_OVERS_SPECIALIST'],
  'shivam dube': ['MIDDLE_OVERS_SPECIALIST'],
  'ravichandran ashwin': ['ANCHOR', 'MIDDLE_OVERS_SPECIALIST'],
  'harshal patel': ['DEATH_OVERS_EXPERT'],
  'pat cummins': ['POWERPLAY_EXPERT', 'CLUTCH_PERFORMER'],
  // Specialist Bowlers
  'yuzvendra chahal': ['MIDDLE_OVERS_SPECIALIST', 'PARTNERSHIP_BREAKER', 'CLUTCH_PERFORMER'],
  'kuldeep yadav': ['MIDDLE_OVERS_SPECIALIST', 'PARTNERSHIP_BREAKER'],
  'varun chakaravarthy': ['MIDDLE_OVERS_SPECIALIST', 'ANCHOR', 'PARTNERSHIP_BREAKER'],
  'bhuvneshwar kumar': ['POWERPLAY_EXPERT', 'DEATH_OVERS_EXPERT', 'ANCHOR'],
  'trent boult': ['POWERPLAY_EXPERT', 'PARTNERSHIP_BREAKER'],
  'kagiso rabada': ['PARTNERSHIP_BREAKER', 'DEATH_OVERS_EXPERT', 'POWERPLAY_EXPERT'],
  'josh hazlewood': ['ANCHOR', 'POWERPLAY_EXPERT', 'DEATH_OVERS_EXPERT'],
  'anrich nortje': ['PARTNERSHIP_BREAKER', 'DEATH_OVERS_EXPERT'],
  'arshdeep singh': ['POWERPLAY_EXPERT', 'DEATH_OVERS_EXPERT'],
  'mohammad shami': ['POWERPLAY_EXPERT'],
  'matheesha pathirana': ['DEATH_OVERS_EXPERT', 'PARTNERSHIP_BREAKER'],
  'mustafizur rahman': ['DEATH_OVERS_EXPERT', 'ANCHOR'],
  'ravi bishnoi': ['MIDDLE_OVERS_SPECIALIST', 'PARTNERSHIP_BREAKER'],
  'maheesh theekshana': ['POWERPLAY_EXPERT', 'ANCHOR'],
  't natarajan': ['DEATH_OVERS_EXPERT'],
  'sandeep sharma': ['POWERPLAY_EXPERT', 'ANCHOR'],
  'khaleel ahmed': ['POWERPLAY_EXPERT'],
  'lockie ferguson': ['PARTNERSHIP_BREAKER'],
  'alzarri joseph': ['PARTNERSHIP_BREAKER'],
  'nathan coulter-nile': ['PARTNERSHIP_BREAKER'],
  'andrew tye': ['DEATH_OVERS_EXPERT', 'PARTNERSHIP_BREAKER'],
  'obed mccoy': ['DEATH_OVERS_EXPERT'],
  'nathan ellis': ['DEATH_OVERS_EXPERT'],
  'mohsin khan': ['POWERPLAY_EXPERT'],
  'harshit rana': ['PARTNERSHIP_BREAKER'],
};

export function assignPlayerTraits(
  row: RawPlayerRow,
  role: 'BATTER' | 'BOWLER' | 'ALL_ROUNDER' | 'WICKET_KEEPER',
  subRole: 'BAT' | 'WK' | 'AR' | 'FAST' | 'SPIN',
  ratings: { overallRating: number; battingRating: number; bowlingRating: number }
): PlayerTrait[] {
  // Average/unproven players do not get traits unless genuinely skillful (>= 76 OVR)
  if (ratings.overallRating < 76) {
    return [];
  }

  const maxTraits = ratings.overallRating >= 90 ? 3 : ratings.overallRating >= 82 ? 2 : 1;
  const key = row.Player.trim().toLowerCase();
  const curated = CURATED_PLAYER_TRAITS[key];
  if (curated) {
    return curated.slice(0, maxTraits);
  }

  const result: PlayerTrait[] = [];
  const add = (t: PlayerTrait) => {
    if (!result.includes(t) && result.length < maxTraits) {
      result.push(t);
    }
  };

  const bf = parseNum(row.BF) + parseNum(row.TBF) * 0.85;
  const runs = parseNum(row.Runs) + parseNum(row.TRuns) * 0.85;
  const outs = Math.max(1, parseNum(row.Inns) - parseNum(row.NO) + (parseNum(row.TInns) - parseNum(row.TNO)) * 0.85);
  const effAvg = runs / outs;
  const effSr = bf > 0 ? (runs * 100) / bf : 0;

  const bBalls = parseNum(row.B_Balls) + parseNum(row.B_TBalls) * 0.85;
  const bRuns = parseNum(row.B_Runs) + parseNum(row.B_TRuns) * 0.85;
  const bWkts = parseNum(row.B_Wkts) + parseNum(row.B_TWkts) * 0.85;
  const effEcon = bBalls > 0 ? (bRuns * 6) / bBalls : 9.9;
  const effBSr = bWkts > 0 ? bBalls / bWkts : 99;
  const isSpin = subRole === 'SPIN' || KNOWN_SPINNERS.has(key);

  // Deterministic skill-earned batting traits (requires solid T20 sample)
  if (ratings.battingRating >= 68 && bf >= 220) {
    if (effSr >= 154) {
      add('DEATH_OVERS_EXPERT');
    } else if (effSr >= 134 && effAvg >= 28) {
      add('POWERPLAY_EXPERT');
    }
    if (effAvg >= 29) {
      add('ANCHOR');
    }
    if (runs >= 2500 && effAvg >= 32) {
      add('CHASE_MASTER');
    }
  }

  // Deterministic skill-earned bowling traits (requires solid T20 bowling sample)
  if (ratings.bowlingRating >= 62 && bBalls >= 210) {
    if (isSpin && effEcon <= 7.8) {
      add('MIDDLE_OVERS_SPECIALIST');
    }
    if (effBSr <= 18.8 && bWkts >= 25) {
      add('PARTNERSHIP_BREAKER');
    }
    if (effEcon <= 7.6 && bBalls >= 360) {
      add('ANCHOR');
    }
    if (!isSpin && effEcon <= 8.4 && bBalls >= 300) {
      add('POWERPLAY_EXPERT');
    }
  }

  return result.slice(0, maxTraits);
}

// Documented set of recognized cricket nation codes in the dataset
const RECOGNIZED_COUNTRIES = new Set(['IND', 'WI', 'AUS', 'SA', 'NZ', 'ENG', 'SL', 'AFG', 'BAN', 'IRE', 'ZIM', 'NAM', 'SCO', 'NED', 'USA']);

export function normalizeCountry(rawCountry: string | undefined): { country: string; isOverseas: boolean } {
  const country = (rawCountry || '').trim().toUpperCase();
  if (!country) {
    // Explicit policy: missing country defaults to UNKNOWN and marked overseas to protect squad overseas quotas
    return { country: 'UNKNOWN', isOverseas: true };
  }
  if (!RECOGNIZED_COUNTRIES.has(country)) {
    console.warn(`Unrecognized country code encountered: ${country}`);
  }
  // Policy: IND is domestic Indian player; all other codes are classified as overseas
  return {
    country,
    isOverseas: country !== 'IND',
  };
}

export function transformRow(row: RawPlayerRow, index: number) {
  const name = row.Player.trim();
  const { country, isOverseas } = normalizeCountry(row.COUNTRY);
  const role = determineRole(row.Paying_Role, name);
  const subRole = determineSubRole(role, name);
  const tMat = parseNum(row.TMat);
  const cappedStatus = determineCappedStatus(country, tMat, name);
  const age = parseNum(row.AGE);
  const captaincyExp = parseNum(row['CAPTAINCY EXP']);
  const team = row.TEAM.trim().toUpperCase();

  const ratings = calculateRatings(row, role);
  const basePriceLakhs = determineBasePriceLakhs(ratings.overallRating, row.SOLD_PRICE);
  const traits = assignPlayerTraits(row, role, subRole, ratings);

  return {
    id: slugify(name, country),
    name,
    country,
    isOverseas,
    age,
    role,
    subRole,
    cappedStatus,
    auctionSet: 'ACCEL',
    captaincyExperience: captaincyExp,
    iplTeams: team ? [team] : [],
    stats: {
      iplBatting: {
        matches: parseNum(row.Mat),
        innings: parseNum(row.Inns),
        runs: parseNum(row.Runs),
        ballsFaced: parseNum(row.BF),
        highestScore: parseNum(row.HS),
        average: parseNullableNum(row.Avg),
        strikeRate: parseNullableNum(row.SR),
        notOuts: parseNum(row.NO),
        fours: parseNum(row['4s']),
        sixes: parseNum(row['6s']),
        ducks: parseNum(row['0s']),
        fifties: parseNum(row['50s']),
        hundreds: parseNum(row['100s']),
      },
      iplBowling: {
        innings: parseNum(row.B_Inns),
        balls: parseNum(row.B_Balls),
        runsConceded: parseNum(row.B_Runs),
        maidens: parseNum(row.B_Maidens),
        wickets: parseNum(row.B_Wkts),
        average: parseNullableNum(row.B_Avg),
        economy: parseNullableNum(row.B_Econ),
        strikeRate: parseNullableNum(row.B_SR),
        fourWickets: parseNum(row.B_4w),
        fiveWickets: parseNum(row.B_5w),
      },
      ...(tMat > 0 || parseNum(row.TInns) > 0
        ? {
            t20iBatting: {
              matches: tMat,
              innings: parseNum(row.TInns),
              runs: parseNum(row.TRuns),
              ballsFaced: parseNum(row.TBF),
              highestScore: parseNum(row.THS),
              average: parseNullableNum(row.TAvg),
              strikeRate: parseNullableNum(row.TSR),
              notOuts: parseNum(row.TNO),
              fours: parseNum(row.T4s),
              sixes: parseNum(row.T6s),
              ducks: parseNum(row.T0s),
              fifties: parseNum(row.T50s),
              hundreds: parseNum(row.T100s),
            },
          }
        : {}),
      ...(parseNum(row.B_TInns) > 0
        ? {
            t20iBowling: {
              innings: parseNum(row.B_TInns),
              balls: parseNum(row.B_TBalls),
              runsConceded: parseNum(row.B_TRuns),
              maidens: parseNum(row.B_TMaidens),
              wickets: parseNum(row.B_TWkts),
              average: parseNullableNum(row.B_TAvg),
              economy: parseNullableNum(row.B_TEcon),
              strikeRate: parseNullableNum(row.B_TSR),
              fourWickets: parseNum(row.B_T4w),
              fiveWickets: parseNum(row.B_T5w),
            },
          }
        : {}),
    },
    auction: {
      basePriceLakhs,
      overallRating: ratings.overallRating,
      battingRating: ratings.battingRating,
      bowlingRating: ratings.bowlingRating,
      fieldingRating: ratings.fieldingRating,
      ratingMethod: 'DETERMINISTIC_STATISTICAL_V1' as const,
      auctionSet: 'ACCEL',
      cappedStatus,
      subRole,
    },
    ...(traits.length > 0 ? { traits } : {}),
    historicalSoldPrice: row.SOLD_PRICE.trim() || undefined,
    dataSource: {
      dataset: 'datas/ipl-players-dataset.csv',
      sourceRow: index + 2,
    },
  };
}

export function assignAuctionSets(players: any[]): any[] {
  // Deep clone pool categorized by status & subRole
  const pool: Record<string, Record<string, any[]>> = {
    CAPPED: { BAT: [], WK: [], AR: [], FAST: [], SPIN: [] },
    UNCAPPED: { BAT: [], WK: [], AR: [], FAST: [], SPIN: [] },
  };

  for (const p of players) {
    const status = p.cappedStatus as 'CAPPED' | 'UNCAPPED';
    const sub = p.subRole as 'BAT' | 'WK' | 'AR' | 'FAST' | 'SPIN';
    pool[status][sub].push(p);
  }

  // Sort each subpool by overallRating descending (and basePriceLakhs as tie breaker)
  for (const status of ['CAPPED', 'UNCAPPED']) {
    for (const sub of ['BAT', 'WK', 'AR', 'FAST', 'SPIN']) {
      pool[status][sub].sort((a, b) => {
        if (b.auction.overallRating !== a.auction.overallRating) {
          return b.auction.overallRating - a.auction.overallRating;
        }
        return b.auction.basePriceLakhs - a.auction.basePriceLakhs;
      });
    }
  }

  const setAssignments: Record<string, any[]> = {
    M1: [], M2: [],
    BAT1: [], AR1: [], WK1: [], FAST1: [], SPIN1: [],
    BAT2: [], AR2: [], WK2: [], FAST2: [], SPIN2: [],
    UBAT1: [], UAR1: [], UWK1: [], UFAST1: [], USPIN1: [],
    UBAT2: [], UAR2: [], UFAST2: [],
    ACCEL: [],
  };

  // 1. Pick Marquee 1 & 2 (16 players total across Capped roles)
  const mBats = pool.CAPPED.BAT.splice(0, 4);
  if (mBats[0]) setAssignments.M1.push(mBats[0]);
  if (mBats[1]) setAssignments.M2.push(mBats[1]);
  if (mBats[2]) setAssignments.M1.push(mBats[2]);
  if (mBats[3]) setAssignments.M2.push(mBats[3]);

  const mARs = pool.CAPPED.AR.splice(0, 4);
  if (mARs[0]) setAssignments.M1.push(mARs[0]);
  if (mARs[1]) setAssignments.M2.push(mARs[1]);
  if (mARs[2]) setAssignments.M1.push(mARs[2]);
  if (mARs[3]) setAssignments.M2.push(mARs[3]);

  const mWKs = pool.CAPPED.WK.splice(0, 4);
  if (mWKs[0]) setAssignments.M1.push(mWKs[0]);
  if (mWKs[1]) setAssignments.M2.push(mWKs[1]);
  if (mWKs[2]) setAssignments.M1.push(mWKs[2]);
  if (mWKs[3]) setAssignments.M2.push(mWKs[3]);

  const mFast = pool.CAPPED.FAST.splice(0, 2);
  const mSpin = pool.CAPPED.SPIN.splice(0, 2);
  if (mFast[0]) setAssignments.M1.push(mFast[0]);
  if (mSpin[0]) setAssignments.M1.push(mSpin[0]);
  if (mFast[1]) setAssignments.M2.push(mFast[1]);
  if (mSpin[1]) setAssignments.M2.push(mSpin[1]);

  // 2. Capped Tier 1 Sets
  setAssignments.BAT1.push(...pool.CAPPED.BAT.splice(0, 8));
  setAssignments.AR1.push(...pool.CAPPED.AR.splice(0, 8));
  setAssignments.WK1.push(...pool.CAPPED.WK.splice(0, 4));
  setAssignments.FAST1.push(...pool.CAPPED.FAST.splice(0, 8));
  setAssignments.SPIN1.push(...pool.CAPPED.SPIN.splice(0, 3));

  // 3. Capped Tier 2 Sets
  setAssignments.BAT2.push(...pool.CAPPED.BAT.splice(0, 8));
  setAssignments.AR2.push(...pool.CAPPED.AR.splice(0, 8));
  setAssignments.WK2.push(...pool.CAPPED.WK.splice(0, 4));
  setAssignments.FAST2.push(...pool.CAPPED.FAST.splice(0, 8));
  setAssignments.SPIN2.push(...pool.CAPPED.SPIN.splice(0, 3));

  // 4. Uncapped Tier 1 Sets
  setAssignments.UBAT1.push(...pool.UNCAPPED.BAT.splice(0, 8));
  setAssignments.UAR1.push(...pool.UNCAPPED.AR.splice(0, 8));
  setAssignments.UWK1.push(...pool.UNCAPPED.WK.splice(0, 4));
  setAssignments.UFAST1.push(...pool.UNCAPPED.FAST.splice(0, 8));
  setAssignments.USPIN1.push(...pool.UNCAPPED.SPIN.splice(0, 4));

  // 5. Uncapped Tier 2 Sets
  setAssignments.UBAT2.push(...pool.UNCAPPED.BAT.splice(0, 8));
  setAssignments.UAR2.push(...pool.UNCAPPED.AR.splice(0, 8));
  setAssignments.UFAST2.push(...pool.UNCAPPED.FAST.splice(0, 8));

  // 6. Remaining players go to Accelerated Auction (ACCEL)
  for (const status of ['CAPPED', 'UNCAPPED']) {
    for (const sub of ['BAT', 'WK', 'AR', 'FAST', 'SPIN']) {
      setAssignments.ACCEL.push(...pool[status][sub]);
    }
  }

  // Stamp each player with their assigned set
  for (const [setCode, setPlayers] of Object.entries(setAssignments)) {
    for (const p of setPlayers) {
      p.auctionSet = setCode;
      p.auction.auctionSet = setCode;
      p.auction.subRole = p.subRole;
      p.auction.cappedStatus = p.cappedStatus;
    }
  }

  return players;
}

export function importPlayers(csvFilePath: string) {
  const content = fs.readFileSync(csvFilePath, 'utf8');
  const rows = parseCsv(content);
  const seenIds = new Set<string>();
  const validPlayers: any[] = [];
  const duplicates: string[] = [];

  rows.forEach((row, idx) => {
    if (!row.Player || row.Player.trim() === '') return;
    const player = transformRow(row, idx);
    if (seenIds.has(player.id)) {
      duplicates.push(player.id);
    } else {
      seenIds.add(player.id);
      validPlayers.push(player);
    }
  });

  // Assign deterministic IPL auction sets across all validated players
  assignAuctionSets(validPlayers);

  return { validPlayers, duplicates, totalRows: rows.length };
}

// CLI runner if executed directly
if (require.main === module) {
  const csvPath = path.resolve(__dirname, '../datas/ipl-players-dataset.csv');
  const outPath = path.resolve(__dirname, '../packages/shared/src/data/players.json');

  console.log(`Reading: ${csvPath}`);
  const { validPlayers, duplicates, totalRows } = importPlayers(csvPath);
  console.log(`Total rows: ${totalRows}`);
  console.log(`Valid players: ${validPlayers.length}`);
  console.log(`Duplicates: ${duplicates.length}`);

  fs.writeFileSync(outPath, JSON.stringify(validPlayers, null, 2), 'utf8');
  console.log(`Wrote normalized dataset to: ${outPath}`);
}
