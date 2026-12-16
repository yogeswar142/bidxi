import * as fs from 'fs';
import * as path from 'path';
import { PLAYER_TRAIT_META, Player, PlayerTrait } from '../types/player';
import { slugify, parseCsv, determineRole, calculateRatings, determineBasePriceLakhs, transformRow } from '../../../../scripts/import-ipl-players';

describe('Player Dataset Validation Tests', () => {
  const jsonPath = path.resolve(__dirname, 'players.json');
  const csvPath = path.resolve(__dirname, '../../../../datas/ipl-players-dataset.csv');

  let players: Player[] = [];

  beforeAll(() => {
    expect(fs.existsSync(jsonPath)).toBe(true);
    const content = fs.readFileSync(jsonPath, 'utf8');
    players = JSON.parse(content);
  });

  test('imported player count matches source CSV count exactly', () => {
    const csvContent = fs.readFileSync(csvPath, 'utf8');
    const rows = parseCsv(csvContent);
    expect(players.length).toBe(rows.length);
    expect(players.length).toBe(182);
  });

  test('stable unique IDs generated for all players with no collisions', () => {
    const idSet = new Set<string>();
    for (const player of players) {
      expect(player.id).toBeTruthy();
      expect(typeof player.id).toBe('string');
      expect(player.id).toMatch(/^[a-z0-9-]+-[a-z]+$/);
      expect(idSet.has(player.id)).toBe(false);
      idSet.add(player.id);
    }
  });

  test('slugify produces predictable, lowercase, URL-safe slugs', () => {
    expect(slugify('Virat Kohli', 'IND')).toBe('virat-kohli-ind');
    expect(slugify('Glenn Maxwell', 'AUS')).toBe('glenn-maxwell-aus');
    expect(slugify('Quinton de Kock', 'SA')).toBe('quinton-de-kock-sa');
  });

  test('every player has required core fields populated', () => {
    for (const p of players) {
      expect(p.name).toBeTruthy();
      expect(p.country).toBeTruthy();
      expect(typeof p.isOverseas).toBe('boolean');
      expect(p.age).toBeGreaterThan(15);
      expect(p.age).toBeLessThan(50);
      expect(['BATTER', 'BOWLER', 'ALL_ROUNDER', 'WICKET_KEEPER']).toContain(p.role);
      expect(Array.isArray(p.iplTeams)).toBe(true);
      expect(p.auction).toBeDefined();
      expect(p.auction.ratingMethod).toBe('DETERMINISTIC_STATISTICAL_V1');
      expect(p.dataSource.dataset).toBe('datas/ipl-players-dataset.csv');
    }
  });

  test('game ratings are bounded between 30 and 99 with reasonable distributions', () => {
    for (const p of players) {
      expect(p.auction.overallRating).toBeGreaterThanOrEqual(60);
      expect(p.auction.overallRating).toBeLessThanOrEqual(99);
      expect(p.auction.battingRating).toBeGreaterThanOrEqual(30);
      expect(p.auction.battingRating).toBeLessThanOrEqual(99);
      expect(p.auction.bowlingRating).toBeGreaterThanOrEqual(30);
      expect(p.auction.bowlingRating).toBeLessThanOrEqual(99);
      expect(p.auction.fieldingRating).toBeGreaterThanOrEqual(50);
      expect(p.auction.fieldingRating).toBeLessThanOrEqual(95);
      expect([20, 50, 100, 150, 200]).toContain(p.auction.basePriceLakhs);
    }
  });

  test('overseas player status is correctly determined', () => {
    const indianPlayers = players.filter((p) => p.country === 'IND');
    const overseasPlayers = players.filter((p) => p.country !== 'IND');

    expect(indianPlayers.length).toBe(118);
    expect(overseasPlayers.length).toBe(64);

    for (const p of indianPlayers) {
      expect(p.isOverseas).toBe(false);
    }
    for (const p of overseasPlayers) {
      expect(p.isOverseas).toBe(true);
    }
  });

  test('country normalization and overseas policy test', () => {
    // Known domestic
    const indian = players.filter((p) => p.country === 'IND');
    expect(indian.length).toBe(118);
    for (const p of indian) {
      expect(p.isOverseas).toBe(false);
    }

    // Known overseas countries in dataset
    const validOverseasCountries = new Set(['WI', 'AUS', 'SA', 'NZ', 'ENG', 'SL', 'AFG', 'BAN']);
    const overseas = players.filter((p) => p.country !== 'IND');
    expect(overseas.length).toBe(64);
    for (const p of overseas) {
      expect(p.isOverseas).toBe(true);
      expect(validOverseasCountries.has(p.country)).toBe(true);
    }
  });

  test('re-import is 100% deterministic with identical IDs and ratings', () => {
    const csvContent = fs.readFileSync(csvPath, 'utf8');
    const rows = parseCsv(csvContent);
    rows.forEach((row, idx) => {
      const p1 = players[idx];
      const p2 = transformRow(row, idx);
      expect(p1.id).toBe(p2.id);
      expect(p1.auction.overallRating).toBe(p2.auction.overallRating);
      expect(p1.auction.battingRating).toBe(p2.auction.battingRating);
      expect(p1.auction.bowlingRating).toBe(p2.auction.bowlingRating);
      expect(p1.auction.fieldingRating).toBe(p2.auction.fieldingRating);
      expect(p1.auction.basePriceLakhs).toBe(p2.auction.basePriceLakhs);
      expect(p1.traits).toEqual(p2.traits);
    });
  });

  test('pure 7-trait system assigns 0-3 valid unique traits based on player skill', () => {
    const validTraits = new Set<PlayerTrait>(Object.keys(PLAYER_TRAIT_META) as PlayerTrait[]);
    let playersWithTraits = 0;
    let playersWithoutTraits = 0;

    for (const p of players) {
      const list = p.traits ?? [];
      expect(list.length).toBeLessThanOrEqual(3);
      expect(new Set(list).size).toBe(list.length);
      for (const t of list) {
        expect(validTraits.has(t)).toBe(true);
      }
      if (list.length > 0) playersWithTraits++;
      else playersWithoutTraits++;
    }

    // Both skilled trait-bearers AND zero-trait depth/emerging players exist naturally
    expect(playersWithTraits).toBeGreaterThan(60);
    expect(playersWithoutTraits).toBeGreaterThan(40);
  });

  test('pure bowler tailender batting edge-case is handled gracefully', () => {
    // Pure bowlers with 0 runs should receive deterministic baseline tailender score (35)
    const pureBowlersWithZeroRuns = players.filter(
      (p) => p.role === 'BOWLER' && p.stats.iplBatting?.runs === 0 && (p.stats.t20iBatting?.runs ?? 0) === 0
    );
    expect(pureBowlersWithZeroRuns.length).toBeGreaterThan(0);
    for (const b of pureBowlersWithZeroRuns) {
      expect(b.auction.battingRating).toBe(35);
    }
  });

  test('non-bowler bowling rating edge-case is handled gracefully', () => {
    // Pure batters with 0 wickets should receive baseline 30 bowling rating
    const pureBattersWithZeroWickets = players.filter(
      (p) =>
        (p.role === 'BATTER' || p.role === 'WICKET_KEEPER') &&
        p.stats.iplBowling?.wickets === 0 &&
        (p.stats.t20iBowling?.wickets ?? 0) === 0
    );
    expect(pureBattersWithZeroWickets.length).toBeGreaterThan(0);
    for (const b of pureBattersWithZeroWickets) {
      expect(b.auction.bowlingRating).toBe(30);
    }
  });

  test('IPL auction sets, subRoles, and cappedStatus are fully populated and valid', () => {
    const { AUCTION_SET_MAP } = require('../types/auctionSets');
    const validSubRoles = new Set(['BAT', 'WK', 'AR', 'FAST', 'SPIN']);
    const validCapped = new Set(['CAPPED', 'UNCAPPED']);

    for (const p of players) {
      expect(validSubRoles.has(p.subRole!)).toBe(true);
      expect(validCapped.has(p.cappedStatus!)).toBe(true);
      expect(p.auctionSet).toBeTruthy();
      expect(typeof p.auctionSet).toBe('string');
      expect(p.auction.auctionSet).toBe(p.auctionSet);
      expect(AUCTION_SET_MAP[p.auctionSet!]).toBeDefined();
    }

    const countBySet = (code: string) => players.filter((p) => p.auctionSet === code).length;
    expect(countBySet('M')).toBe(16);
    expect(countBySet('BAT')).toBe(31);
    expect(countBySet('AR')).toBe(40);
    expect(countBySet('WK')).toBe(8);
    expect(countBySet('BOWL')).toBe(35);
    expect(countBySet('UBAT')).toBe(15);
    expect(countBySet('UAR')).toBe(15);
    expect(countBySet('UWK')).toBe(3);
    expect(countBySet('UBOWL')).toBe(19);
    expect(countBySet('ACCEL')).toBe(0);
  });

  test('buildAuctionLotSequence sequences sets in strict canonical IPL order for standard mode', () => {
    const { buildAuctionLotSequence } = require('../types/auctionSets');
    const sequence: Player[] = buildAuctionLotSequence(players, 'test-standard-seed');
    expect(sequence.length).toBe(players.length);

    // Verify first 16 lots are M (Marquee)
    for (let i = 0; i < 16; i++) {
      expect(sequence[i].auctionSet).toBe('M');
    }
    // Verify lots 16 to 46 are BAT (Capped Batters)
    for (let i = 16; i < 47; i++) {
      expect(sequence[i].auctionSet).toBe('BAT');
      expect(sequence[i].subRole).toBe('BAT');
    }
  });

  test('buildAuctionLotSequence sequences sets in fast blitz mode interleaving all key roles', () => {
    const { buildAuctionLotSequence } = require('../types/auctionSets');
    const sequence: Player[] = buildAuctionLotSequence(players, {
      seed: 'test-blitz-seed',
      isFastMode: true,
      maxPerSet: 2,
    });
    expect(sequence.length).toBe(players.length);

    // Fast blitz sequence:
    // Lots 0-1: M
    expect(sequence[0].auctionSet).toBe('M');
    expect(sequence[1].auctionSet).toBe('M');

    // Lots 2-3: BAT (Capped Batters)
    expect(sequence[2].auctionSet).toBe('BAT');
    expect(sequence[2].subRole).toBe('BAT');
    expect(sequence[3].auctionSet).toBe('BAT');
    expect(sequence[3].subRole).toBe('BAT');

    // Lots 4-5: AR (Capped All-Rounders)
    expect(sequence[4].auctionSet).toBe('AR');
    expect(sequence[4].subRole).toBe('AR');
    expect(sequence[5].auctionSet).toBe('AR');
    expect(sequence[5].subRole).toBe('AR');

    // Lots 6-7: WK (Capped Wicketkeepers)
    expect(sequence[6].auctionSet).toBe('WK');
    expect(sequence[6].subRole).toBe('WK');
    expect(sequence[7].auctionSet).toBe('WK');
    expect(sequence[7].subRole).toBe('WK');

    // Lots 8-9: BOWL (Capped Bowlers)
    expect(sequence[8].auctionSet).toBe('BOWL');
    expect(['FAST', 'SPIN']).toContain(sequence[8].subRole);
    expect(sequence[9].auctionSet).toBe('BOWL');
    expect(['FAST', 'SPIN']).toContain(sequence[9].subRole);

    // Lots 10-11: UBAT (Uncapped Batters)
    expect(sequence[10].auctionSet).toBe('UBAT');
    expect(sequence[10].subRole).toBe('BAT');
    expect(sequence[11].auctionSet).toBe('UBAT');
    expect(sequence[11].subRole).toBe('BAT');
  });
});
