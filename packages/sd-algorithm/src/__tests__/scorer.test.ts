import { describe, it, expect } from 'vitest';
import { scoreZone, computeCompositeScore } from '../scorer.js';
import type { RawZone } from '../pattern-detector.js';
import type { SDScoringWeights, SDScoreBreakdown } from '@rc/types';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeRawZone(overrides: Partial<RawZone> = {}): RawZone {
  return {
    patternType: 'DBR',
    direction: 'demand',
    baseStartIndex: 50,
    baseEndIndex: 51,
    proximalLine: 100,
    distalLine: 98,
    moveInSize: 5,
    moveOutSize: 8,
    baseCandles: 2,
    ...overrides,
  };
}

const equalWeights: SDScoringWeights = {
  moveOutStrength: 0.125,
  freshness: 0.125,
  volumeImbalance: 0.125,
  zoneWidth: 0.125,
  timeInBase: 0.125,
  patternType: 0.125,
  ageDecay: 0.125,
  moveInStrength: 0.125,
};

const defaultScoringConfig = {
  weights: equalWeights,
  maxZoneAge: 200,
};

// ---------------------------------------------------------------------------
// Individual factor tests
// ---------------------------------------------------------------------------

describe('scoreZone', () => {
  it('moveOutStrength: 4 ATR move = 100', () => {
    const zone = makeRawZone({ moveOutSize: 8 });
    const atr = 2;
    const breakdown = scoreZone(zone, atr, 100, 200, defaultScoringConfig);

    // 8 / 2 * 25 = 100
    expect(breakdown.moveOutStrength).toBe(100);
  });

  it('moveOutStrength: 2 ATR move = 50', () => {
    const zone = makeRawZone({ moveOutSize: 4 });
    const atr = 2;
    const breakdown = scoreZone(zone, atr, 100, 200, defaultScoringConfig);

    // 4 / 2 * 25 = 50
    expect(breakdown.moveOutStrength).toBe(50);
  });

  it('moveOutStrength: caps at 100', () => {
    const zone = makeRawZone({ moveOutSize: 100 });
    const atr = 2;
    const breakdown = scoreZone(zone, atr, 100, 200, defaultScoringConfig);

    expect(breakdown.moveOutStrength).toBe(100);
  });

  it('ageDecay: zone at current index = 100', () => {
    const zone = makeRawZone({ baseEndIndex: 100 });
    const breakdown = scoreZone(zone, 2, 100, 200, defaultScoringConfig);

    expect(breakdown.ageDecay).toBe(100);
  });

  it('ageDecay: zone at maxZoneAge candles ago = 0', () => {
    const zone = makeRawZone({ baseEndIndex: 0 });
    const breakdown = scoreZone(zone, 2, 200, 200, defaultScoringConfig);

    // age = 200, maxZoneAge = 200 → 100 - (200/200)*100 = 0
    expect(breakdown.ageDecay).toBe(0);
  });

  it('ageDecay: zone halfway through maxZoneAge = 50', () => {
    const zone = makeRawZone({ baseEndIndex: 0 });
    const breakdown = scoreZone(zone, 2, 100, 200, defaultScoringConfig);

    // age = 100, maxZoneAge = 200 → 100 - (100/200)*100 = 50
    expect(breakdown.ageDecay).toBe(50);
  });

  it('zoneWidth: narrow zone scores high', () => {
    // Zone width = proximalLine - distalLine = 100 - 99.5 = 0.5
    const zone = makeRawZone({ proximalLine: 100, distalLine: 99.5 });
    const atr = 2;
    const breakdown = scoreZone(zone, atr, 100, 200, defaultScoringConfig);

    // 0.5 / 2 * 67 = 16.75 → 100 - 16.75 = 83.25
    expect(breakdown.zoneWidth).toBeCloseTo(83.25, 1);
  });

  it('zoneWidth: wide zone scores low', () => {
    const zone = makeRawZone({ proximalLine: 105, distalLine: 100 });
    const atr = 2;
    const breakdown = scoreZone(zone, atr, 100, 200, defaultScoringConfig);

    // 5 / 2 * 67 = 167.5 → max(0, 100 - 167.5) = 0
    expect(breakdown.zoneWidth).toBe(0);
  });

  it('timeInBase: 1 candle = 100', () => {
    const zone = makeRawZone({ baseCandles: 1 });
    const breakdown = scoreZone(zone, 2, 100, 200, defaultScoringConfig);
    expect(breakdown.timeInBase).toBe(100);
  });

  it('timeInBase: 6 candles = 0', () => {
    const zone = makeRawZone({ baseCandles: 6 });
    const breakdown = scoreZone(zone, 2, 100, 200, defaultScoringConfig);
    expect(breakdown.timeInBase).toBe(0);
  });

  it('patternType: DBR/RBD = 100, RBR/DBD = 70', () => {
    const dbrBreakdown = scoreZone(makeRawZone({ patternType: 'DBR' }), 2, 100, 200, defaultScoringConfig);
    const rbdBreakdown = scoreZone(makeRawZone({ patternType: 'RBD' }), 2, 100, 200, defaultScoringConfig);
    const rbrBreakdown = scoreZone(makeRawZone({ patternType: 'RBR' }), 2, 100, 200, defaultScoringConfig);
    const dbdBreakdown = scoreZone(makeRawZone({ patternType: 'DBD' }), 2, 100, 200, defaultScoringConfig);

    expect(dbrBreakdown.patternType).toBe(100);
    expect(rbdBreakdown.patternType).toBe(100);
    expect(rbrBreakdown.patternType).toBe(70);
    expect(dbdBreakdown.patternType).toBe(70);
  });

  it('freshness: testCount=0 is 100, testCount=1 is 70, testCount=2 is 40', () => {
    const zone = makeRawZone();
    const b0 = scoreZone(zone, 2, 100, 200, defaultScoringConfig, 0);
    const b1 = scoreZone(zone, 2, 100, 200, defaultScoringConfig, 1);
    const b2 = scoreZone(zone, 2, 100, 200, defaultScoringConfig, 2);

    expect(b0.freshness).toBe(100);
    expect(b1.freshness).toBe(70);
    expect(b2.freshness).toBe(40);
  });

  it('moveInStrength: 3 ATR move = ~100', () => {
    const zone = makeRawZone({ moveInSize: 6 });
    const atr = 2;
    const breakdown = scoreZone(zone, atr, 100, 200, defaultScoringConfig);

    // 6 / 2 * 33 = 99
    expect(breakdown.moveInStrength).toBeCloseTo(99, 0);
  });

  it('volumeImbalance: always 50 (placeholder)', () => {
    const breakdown = scoreZone(makeRawZone(), 2, 100, 200, defaultScoringConfig);
    expect(breakdown.volumeImbalance).toBe(50);
  });
});

// ---------------------------------------------------------------------------
// Composite score tests
// ---------------------------------------------------------------------------

describe('computeCompositeScore', () => {
  it('returns 100 when all factors are 100 with equal weights', () => {
    const breakdown: SDScoreBreakdown = {
      moveOutStrength: 100,
      freshness: 100,
      volumeImbalance: 100,
      zoneWidth: 100,
      timeInBase: 100,
      patternType: 100,
      ageDecay: 100,
      moveInStrength: 100,
    };

    expect(computeCompositeScore(breakdown, equalWeights)).toBe(100);
  });

  it('returns 0 when all factors are 0', () => {
    const breakdown: SDScoreBreakdown = {
      moveOutStrength: 0,
      freshness: 0,
      volumeImbalance: 0,
      zoneWidth: 0,
      timeInBase: 0,
      patternType: 0,
      ageDecay: 0,
      moveInStrength: 0,
    };

    expect(computeCompositeScore(breakdown, equalWeights)).toBe(0);
  });

  it('returns 50 when all factors are 50', () => {
    const breakdown: SDScoreBreakdown = {
      moveOutStrength: 50,
      freshness: 50,
      volumeImbalance: 50,
      zoneWidth: 50,
      timeInBase: 50,
      patternType: 50,
      ageDecay: 50,
      moveInStrength: 50,
    };

    expect(computeCompositeScore(breakdown, equalWeights)).toBe(50);
  });

  it('respects custom weights', () => {
    const breakdown: SDScoreBreakdown = {
      moveOutStrength: 100,
      freshness: 0,
      volumeImbalance: 0,
      zoneWidth: 0,
      timeInBase: 0,
      patternType: 0,
      ageDecay: 0,
      moveInStrength: 0,
    };

    // Only moveOutStrength has weight, so result should be 100 * weight / totalWeight.
    const weights: SDScoringWeights = {
      moveOutStrength: 1.0,
      freshness: 0,
      volumeImbalance: 0,
      zoneWidth: 0,
      timeInBase: 0,
      patternType: 0,
      ageDecay: 0,
      moveInStrength: 0,
    };

    expect(computeCompositeScore(breakdown, weights)).toBe(100);
  });

  it('weighted average matches manual calculation', () => {
    const breakdown: SDScoreBreakdown = {
      moveOutStrength: 80,
      freshness: 100,
      volumeImbalance: 50,
      zoneWidth: 60,
      timeInBase: 100,
      patternType: 100,
      ageDecay: 90,
      moveInStrength: 70,
    };

    const weights: SDScoringWeights = {
      moveOutStrength: 0.2,
      freshness: 0.15,
      volumeImbalance: 0.15,
      zoneWidth: 0.1,
      timeInBase: 0.1,
      patternType: 0.1,
      ageDecay: 0.1,
      moveInStrength: 0.1,
    };

    // Manual: (80*0.2 + 100*0.15 + 50*0.15 + 60*0.1 + 100*0.1 + 100*0.1 + 90*0.1 + 70*0.1)
    //       = 16 + 15 + 7.5 + 6 + 10 + 10 + 9 + 7 = 80.5
    // Total weight = 1.0
    const expected = 80.5;

    expect(computeCompositeScore(breakdown, weights)).toBeCloseTo(expected, 5);
  });
});
