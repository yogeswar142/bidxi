import {
  CANONICAL_PLAYERS,
  MIN_PLAYER_BASE_PRICE_LAKHS,
  getLowestBasePriceLakhs,
  getDefaultBidIncrementLakhs,
  getQuickBidIncrementsLakhs,
  getAllowedBidIncrementsLakhs,
  getNextBidAmountLakhs,
  validateBidAmount,
  calculateMaxAllowedBidLakhs,
} from '../index';

describe('Shared Auction Bidding & Reserve Rules', () => {
  test('MIN_PLAYER_BASE_PRICE_LAKHS derives dynamically from CANONICAL_PLAYERS dataset', () => {
    const expectedMin = Math.min(...CANONICAL_PLAYERS.map((p) => p.auction.basePriceLakhs));
    expect(MIN_PLAYER_BASE_PRICE_LAKHS).toBe(expectedMin);
    expect(getLowestBasePriceLakhs(CANONICAL_PLAYERS)).toBe(expectedMin);

    const syntheticSubset = CANONICAL_PLAYERS.filter((p) => p.auction.basePriceLakhs >= 100);
    expect(getLowestBasePriceLakhs(syntheticSubset)).toBe(100);
  });

  test('increment slab switches cleanly at ₹10 Cr (1000 Lakhs)', () => {
    expect(getDefaultBidIncrementLakhs(200)).toBe(25);
    expect(getDefaultBidIncrementLakhs(975)).toBe(25);
    expect(getDefaultBidIncrementLakhs(1000)).toBe(50);
    expect(getDefaultBidIncrementLakhs(1450)).toBe(50);

    expect(getQuickBidIncrementsLakhs(975)).toEqual([20, 50, 100]);
    expect(getQuickBidIncrementsLakhs(1000)).toEqual([50, 100]);

    expect(getAllowedBidIncrementsLakhs(975)).toEqual([20, 25, 50, 100]);
    expect(getAllowedBidIncrementsLakhs(1000)).toEqual([50, 100]);
  });

  test('opening bid equals exact base price and never adds an increment on an unbid lot', () => {
    expect(
      getNextBidAmountLakhs({
        basePriceLakhs: 200,
        currentBidLakhs: 200,
        hasLeadingBid: false,
      })
    ).toBe(200);

    expect(
      getNextBidAmountLakhs({
        basePriceLakhs: 50,
        currentBidLakhs: 50,
        hasLeadingBid: false,
        incrementLakhs: 100,
      })
    ).toBe(50);

    expect(
      getNextBidAmountLakhs({
        basePriceLakhs: 200,
        currentBidLakhs: 200,
        hasLeadingBid: true,
      })
    ).toBe(225);

    expect(
      getNextBidAmountLakhs({
        basePriceLakhs: 200,
        currentBidLakhs: 1000,
        hasLeadingBid: true,
      })
    ).toBe(1050);
  });

  test('validateBidAmount enforces opening base price, integer values, and increment slabs', () => {
    expect(
      validateBidAmount({
        amountLakhs: -25,
        basePriceLakhs: 200,
        currentBidLakhs: 200,
        hasLeadingBid: false,
      })
    ).toMatchObject({ valid: false, code: 'INVALID_BID_AMOUNT' });

    expect(
      validateBidAmount({
        amountLakhs: 200.5,
        basePriceLakhs: 200,
        currentBidLakhs: 200,
        hasLeadingBid: false,
      })
    ).toMatchObject({ valid: false, code: 'INVALID_BID_AMOUNT' });

    expect(
      validateBidAmount({
        amountLakhs: 225,
        basePriceLakhs: 200,
        currentBidLakhs: 200,
        hasLeadingBid: false,
      })
    ).toMatchObject({ valid: false, code: 'OPENING_BID_MUST_EQUAL_BASE' });

    expect(
      validateBidAmount({
        amountLakhs: 200,
        basePriceLakhs: 200,
        currentBidLakhs: 200,
        hasLeadingBid: false,
      })
    ).toEqual({ valid: true });

    expect(
      validateBidAmount({
        amountLakhs: 200,
        basePriceLakhs: 200,
        currentBidLakhs: 225,
        hasLeadingBid: true,
      })
    ).toMatchObject({ valid: false, code: 'OUTBID' });

    expect(
      validateBidAmount({
        amountLakhs: 235,
        basePriceLakhs: 200,
        currentBidLakhs: 225,
        hasLeadingBid: true,
      })
    ).toMatchObject({ valid: false, code: 'INVALID_INCREMENT' });

    expect(
      validateBidAmount({
        amountLakhs: 1025,
        basePriceLakhs: 200,
        currentBidLakhs: 1000,
        hasLeadingBid: true,
      })
    ).toMatchObject({ valid: false, code: 'INVALID_INCREMENT' });

    expect(
      validateBidAmount({
        amountLakhs: 1050,
        basePriceLakhs: 200,
        currentBidLakhs: 1000,
        hasLeadingBid: true,
      })
    ).toEqual({ valid: true });
  });

  test('calculateMaxAllowedBidLakhs reserves minimum base price for remaining mandatory slots', () => {
    const result = calculateMaxAllowedBidLakhs({
      purseRemainingLakhs: 1000,
      currentSquadSize: 10,
      minSquadSize: 15,
      minReservePerSlotLakhs: MIN_PLAYER_BASE_PRICE_LAKHS,
    });

    // After signing 1 more player (total 11), 4 mandatory slots remain -> 4 * 20 = 80L reserve
    expect(result.vacantMandatorySlotsAfterThis).toBe(4);
    expect(result.reserveRequiredLakhs).toBe(4 * MIN_PLAYER_BASE_PRICE_LAKHS);
    expect(result.maxAllowedBidLakhs).toBe(1000 - 4 * MIN_PLAYER_BASE_PRICE_LAKHS);

    const customReserve = calculateMaxAllowedBidLakhs({
      purseRemainingLakhs: 1000,
      currentSquadSize: 10,
      minSquadSize: 15,
      minReservePerSlotLakhs: 50,
    });
    expect(customReserve.reserveRequiredLakhs).toBe(200);
    expect(customReserve.maxAllowedBidLakhs).toBe(800);
  });
});
