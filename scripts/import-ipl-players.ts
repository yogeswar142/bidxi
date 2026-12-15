import * as fs from 'fs';
import * as path from 'path';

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
export function calculateRatings(row: RawPlayerRow, role: string) {
  const runs = parseNum(row.Runs) || parseNum(row.TRuns);
  const avg = parseNullableNum(row.Avg) || parseNullableNum(row.TAvg) || 15;
  const sr = parseNullableNum(row.SR) || parseNullableNum(row.TSR) || 110;
  const fours = parseNum(row['4s']) || parseNum(row['T4s']);
  const sixes = parseNum(row['6s']) || parseNum(row['T6s']);

  const wkts = parseNum(row.B_Wkts) || parseNum(row.B_TWkts);
  const econ = parseNullableNum(row.B_Econ) || parseNullableNum(row.B_TEcon) || 8.5;
  const bSr = parseNullableNum(row.B_SR) || parseNullableNum(row.B_TSR) || 24;

  // Batting score calculation (0 - 100)
  // Derived from factual statistics: Runs, Avg, SR
  let battingScore = 40;
  if (runs > 0) {
    const avgScore = Math.min(35, (avg / 40) * 35);
    const srScore = Math.min(40, ((sr - 100) / 60) * 40);
    const volumeScore = Math.min(25, (runs / 3000) * 25);
    battingScore = Math.max(30, Math.min(99, Math.round(avgScore + srScore + volumeScore)));
  } else if (role === 'BOWLER') {
    // Pure bowler baseline batting rating (tailender estimate, fully deterministic)
    battingScore = 35;
  }

  // Bowling score calculation (0 - 100)
  // Derived from factual statistics: Wkts, Econ, SR
  let bowlingScore = 40;
  if (wkts > 0) {
    const wktScore = Math.min(45, (wkts / 120) * 45);
    const econScore = Math.max(0, Math.min(40, ((11 - econ) / 4.5) * 40));
    const srBonus = Math.max(0, Math.min(15, ((28 - bSr) / 14) * 15));
    bowlingScore = Math.max(30, Math.min(99, Math.round(wktScore + econScore + srBonus)));
  } else if (role === 'BATTER' || role === 'WICKET_KEEPER') {
    // Non-bowler baseline rating
    bowlingScore = 30;
  }

  // Fielding baseline (age & role adjusted game-balancing estimate)
  // NOTE: The dataset does not contain catches/run-outs/stumpings; this is an estimated game-balancing metric.
  const age = parseNum(row.AGE) || 28;
  let fieldingScore = 70;
  if (role === 'WICKET_KEEPER') fieldingScore = 82;
  if (age < 26) fieldingScore += 5;
  if (age > 34) fieldingScore -= 8;
  fieldingScore = Math.max(50, Math.min(95, fieldingScore));

  // Overall rating weighted by primary role
  let overall = 60;
  if (role === 'BATTER' || role === 'WICKET_KEEPER') {
    overall = Math.round(battingScore * 0.75 + fieldingScore * 0.25);
  } else if (role === 'BOWLER') {
    overall = Math.round(bowlingScore * 0.75 + fieldingScore * 0.25);
  } else if (role === 'ALL_ROUNDER') {
    overall = Math.round(battingScore * 0.45 + bowlingScore * 0.45 + fieldingScore * 0.1);
  }

  return {
    battingRating: Math.max(30, Math.min(99, battingScore)),
    bowlingRating: Math.max(30, Math.min(99, bowlingScore)),
    fieldingRating: Math.max(50, Math.min(95, fieldingScore)),
    overallRating: Math.max(50, Math.min(99, overall)),
  };
}

/**
 * Game-specific mock-auction reserve price tiers (in Lakhs INR): 20L, 50L, 100L (1 Cr), 150L (1.5 Cr), 200L (2 Cr).
 * NOTE: These are game-balancing tiers designed for our mock auction rules, not a claim of official IPL regulatory rules.
 */
export function determineBasePriceLakhs(overallRating: number, soldPriceStr: string): number {
  if (overallRating >= 85) return 200; // 2 Cr
  if (overallRating >= 78) return 150; // 1.5 Cr
  if (overallRating >= 72) return 100; // 1 Cr
  if (overallRating >= 65) return 50;  // 50 Lakhs
  return 20;                           // 20 Lakhs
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
