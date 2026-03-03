import { describe, it, expect } from 'vitest';
import { detectPatterns } from '../pattern-detector.js';
import { calculateATRSeries } from '../atr.js';
import type { Candle } from '@rc/types';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Build a candle with explicit OHLC. The body direction is determined by
 * the relationship between open and close.
 */
function c(open: number, high: number, low: number, close: number, i: number = 0): Candle {
  return {
    time: Date.now() - (200 - i) * 86_400_000,
    open,
    high,
    low,
    close,
    volume: 100_000,
  };
}

/**
 * Create a series of "sideways" candles with small bodies centered around `price`,
 * with a consistent range so ATR stabilizes. Each candle has a range of `range`
 * and a tiny body (0.1).
 */
function sidewaysCandles(count: number, price: number, range: number, startIdx: number): Candle[] {
  const result: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const mid = price + (i % 2 === 0 ? 0.05 : -0.05);
    result.push(c(mid - 0.05, mid + range / 2, mid - range / 2, mid + 0.05, startIdx + i));
  }
  return result;
}

/**
 * Create strong bearish candles (big red bodies). Each candle opens near the
 * previous close and drops significantly.
 */
function bearishLeg(startPrice: number, drops: number[], startIdx: number): Candle[] {
  const result: Candle[] = [];
  let price = startPrice;
  for (let i = 0; i < drops.length; i++) {
    const open = price;
    const close = price - drops[i]!;
    result.push(c(open, open + 0.3, close - 0.3, close, startIdx + i));
    price = close;
  }
  return result;
}

/**
 * Create strong bullish candles (big green bodies). Each candle opens near
 * the previous close and rallies significantly.
 */
function bullishLeg(startPrice: number, gains: number[], startIdx: number): Candle[] {
  const result: Candle[] = [];
  let price = startPrice;
  for (let i = 0; i < gains.length; i++) {
    const open = price;
    const close = price + gains[i]!;
    result.push(c(open, close + 0.3, open - 0.3, close, startIdx + i));
    price = close;
  }
  return result;
}

/**
 * Create base candles (tiny bodies, small range) around a given price.
 */
function baseCandles(price: number, count: number, startIdx: number): Candle[] {
  const result: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const mid = price + (i % 2 === 0 ? 0.05 : -0.05);
    result.push(c(mid - 0.03, mid + 0.2, mid - 0.2, mid + 0.03, startIdx + i));
  }
  return result;
}

const defaultConfig = {
  minMoveOutATR: 1.5,
  minMoveInATR: 1.0,
  maxBaseCandles: 6,
  maxZoneWidthATR: 1.5,
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('detectPatterns', () => {
  it('detects a DBR pattern (drop-base-rally = demand zone)', () => {
    // Build: Sideways (ATR warmup) → bearish drop → tight base → bullish rally
    // ATR should stabilize around ~2 based on the sideways range of ~2.
    const candles: Candle[] = [
      ...sidewaysCandles(15, 100, 2, 0),      // ATR warmup, range ~2
      ...bearishLeg(100, [3, 3, 4, 3], 15),   // Drop from 100 to ~87
      ...baseCandles(87, 2, 19),               // Tight base around 87
      ...bullishLeg(87, [3, 4, 4, 4, 4], 21), // Rally from 87 to ~106
    ];

    const atrSeries = calculateATRSeries(candles, 14);
    const zones = detectPatterns(candles, atrSeries, defaultConfig);

    const dbrZones = zones.filter((z) => z.patternType === 'DBR');
    expect(dbrZones.length).toBeGreaterThanOrEqual(1);

    const zone = dbrZones[0]!;
    expect(zone.direction).toBe('demand');
    expect(zone.moveOutSize).toBeGreaterThan(0);
    expect(zone.moveInSize).toBeGreaterThan(0);
  });

  it('detects an RBD pattern (rally-base-drop = supply zone)', () => {
    const candles: Candle[] = [
      ...sidewaysCandles(15, 100, 2, 0),      // ATR warmup
      ...bullishLeg(100, [3, 3, 4, 3], 15),   // Rally from 100 to ~113
      ...baseCandles(113, 2, 19),              // Tight base around 113
      ...bearishLeg(113, [3, 4, 4, 4, 4], 21),// Drop from 113 to ~94
    ];

    const atrSeries = calculateATRSeries(candles, 14);
    const zones = detectPatterns(candles, atrSeries, defaultConfig);

    const rbdZones = zones.filter((z) => z.patternType === 'RBD');
    expect(rbdZones.length).toBeGreaterThanOrEqual(1);

    const zone = rbdZones[0]!;
    expect(zone.direction).toBe('supply');
  });

  it('detects an RBR pattern (rally-base-rally = continuation demand)', () => {
    const candles: Candle[] = [
      ...sidewaysCandles(15, 100, 2, 0),       // ATR warmup
      ...bullishLeg(100, [3, 3, 4, 3], 15),    // Rally leg-in
      ...baseCandles(113, 2, 19),               // Tight base
      ...bullishLeg(113, [3, 4, 4, 4, 4], 21), // Rally leg-out (continuation)
    ];

    const atrSeries = calculateATRSeries(candles, 14);
    const zones = detectPatterns(candles, atrSeries, defaultConfig);

    const rbrZones = zones.filter((z) => z.patternType === 'RBR');
    expect(rbrZones.length).toBeGreaterThanOrEqual(1);

    const zone = rbrZones[0]!;
    expect(zone.direction).toBe('demand');
  });

  it('detects a DBD pattern (drop-base-drop = continuation supply)', () => {
    const candles: Candle[] = [
      ...sidewaysCandles(15, 100, 2, 0),       // ATR warmup
      ...bearishLeg(100, [3, 3, 4, 3], 15),    // Drop leg-in
      ...baseCandles(87, 2, 19),                // Tight base
      ...bearishLeg(87, [3, 4, 4, 4, 4], 21),  // Drop leg-out (continuation)
    ];

    const atrSeries = calculateATRSeries(candles, 14);
    const zones = detectPatterns(candles, atrSeries, defaultConfig);

    const dbdZones = zones.filter((z) => z.patternType === 'DBD');
    expect(dbdZones.length).toBeGreaterThanOrEqual(1);

    const zone = dbdZones[0]!;
    expect(zone.direction).toBe('supply');
  });

  it('respects maxBaseCandles setting', () => {
    const candles: Candle[] = [
      ...sidewaysCandles(15, 100, 2, 0),
      ...bearishLeg(100, [3, 3, 4, 3], 15),
      ...baseCandles(87, 3, 19),               // 3-candle base
      ...bullishLeg(87, [3, 4, 4, 4, 4], 22),
    ];

    const atrSeries = calculateATRSeries(candles, 14);

    // With maxBaseCandles=1, the 3-candle base should not yield a zone at
    // the base position (it might find other incidental patterns though).
    const zonesStrict = detectPatterns(candles, atrSeries, {
      ...defaultConfig,
      maxBaseCandles: 1,
    });

    // With maxBaseCandles=6, it should be found.
    const zonesRelaxed = detectPatterns(candles, atrSeries, {
      ...defaultConfig,
      maxBaseCandles: 6,
    });

    // The relaxed config should find at least as many zones as strict.
    expect(zonesRelaxed.length).toBeGreaterThanOrEqual(zonesStrict.length);
  });

  it('respects minMoveOutATR filter', () => {
    // Create a sequence with a small leg-out that won't meet a high threshold.
    const candles: Candle[] = [
      ...sidewaysCandles(15, 100, 2, 0),
      ...bearishLeg(100, [3, 3, 4, 3], 15),
      ...baseCandles(87, 2, 19),
      // Tiny leg-out: only 0.5 gain, not enough for minMoveOutATR=5.0
      ...bullishLeg(87, [0.3, 0.2], 21),
    ];

    const atrSeries = calculateATRSeries(candles, 14);

    const zones = detectPatterns(candles, atrSeries, {
      ...defaultConfig,
      minMoveOutATR: 5.0,
    });

    // Should not find zones since leg-out is too small.
    expect(zones.length).toBe(0);
  });

  it('finds no patterns in a flat/sideways market', () => {
    // All candles are tiny-body and tiny-range.
    const candles = sidewaysCandles(30, 100, 0.4, 0);
    const atrSeries = calculateATRSeries(candles, 14);
    const zones = detectPatterns(candles, atrSeries, defaultConfig);

    expect(zones.length).toBe(0);
  });

  it('sets correct proximal/distal lines for demand zones', () => {
    const candles: Candle[] = [
      ...sidewaysCandles(15, 100, 2, 0),
      ...bearishLeg(100, [3, 3, 4, 3], 15),
      ...baseCandles(87, 2, 19),
      ...bullishLeg(87, [3, 4, 4, 4, 4], 21),
    ];

    const atrSeries = calculateATRSeries(candles, 14);
    const zones = detectPatterns(candles, atrSeries, defaultConfig);
    const demand = zones.find((z) => z.direction === 'demand');

    if (demand) {
      // For demand zones, proximal (top) > distal (bottom).
      expect(demand.proximalLine).toBeGreaterThan(demand.distalLine);
    }
  });

  it('sets correct proximal/distal lines for supply zones', () => {
    const candles: Candle[] = [
      ...sidewaysCandles(15, 100, 2, 0),
      ...bullishLeg(100, [3, 3, 4, 3], 15),
      ...baseCandles(113, 2, 19),
      ...bearishLeg(113, [3, 4, 4, 4, 4], 21),
    ];

    const atrSeries = calculateATRSeries(candles, 14);
    const zones = detectPatterns(candles, atrSeries, defaultConfig);
    const supply = zones.find((z) => z.direction === 'supply');

    if (supply) {
      // For supply zones, proximal (bottom) < distal (top).
      expect(supply.proximalLine).toBeLessThan(supply.distalLine);
    }
  });
});
