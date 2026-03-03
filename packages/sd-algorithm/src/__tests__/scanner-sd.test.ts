import { describe, it, expect } from 'vitest';
import { ScannerSD } from '../scanner-sd.js';
import type { Candle, CandleSeries, SDAlgorithmConfig, SDScoringWeights } from '@rc/types';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeCandle(close: number, index: number, spread: number = 0.3): Candle {
  return {
    time: Date.now() - (500 - index) * 86_400_000,
    open: close - 0.1,
    high: close + spread,
    low: close - spread,
    close,
    volume: 100_000,
  };
}

function makeSeries(prices: number[], uic: number = 1): CandleSeries {
  return {
    uic,
    horizon: 1440, // daily
    candles: prices.map((p, i) => makeCandle(p, i)),
  };
}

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

const config: SDAlgorithmConfig = {
  minMoveOutATR: 1.5,
  minMoveInATR: 1.0,
  maxBaseCandles: 6,
  atrPeriod: 14,
  maxZoneWidthATR: 1.5,
  weights,
  minRiskReward: 2.0,
  maxRiskPercent: 1.0,
  takeProfitMode: 'fixed-rr',
  proximityATR: 1.0,
  scannerMinDailyVolume: 100_000,
  maxTestCount: 2,
  maxZoneAge: 200,
};

/**
 * Build a realistic series with a clear DBR pattern.
 * Steady → drop → base → rally → continuation
 */
function buildDBRSeries(): number[] {
  const prices: number[] = [];

  // 15 candles of steady sideways (for ATR warmup)
  for (let i = 0; i < 15; i++) {
    prices.push(100 + (i % 2 === 0 ? 0.5 : -0.5));
  }

  // Strong drop (leg-in)
  prices.push(98, 95, 91, 87);

  // Base (2 small-body candles)
  prices.push(87.1, 87.2);

  // Strong rally (leg-out)
  prices.push(90, 94, 98, 102, 106);

  // Continue trending (more candles after)
  for (let i = 0; i < 10; i++) {
    prices.push(106 + i * 0.2);
  }

  return prices;
}

/**
 * Build a series with a zone that gets broken.
 */
function buildBrokenZoneSeries(): number[] {
  const prices: number[] = [];

  // ATR warmup
  for (let i = 0; i < 15; i++) {
    prices.push(100 + (i % 2 === 0 ? 0.5 : -0.5));
  }

  // Drop → base → rally (creates demand zone)
  prices.push(98, 95, 91, 87);
  prices.push(87.1, 87.2);
  prices.push(90, 94, 98, 102);

  // Then price drops back THROUGH the zone (breaks it)
  prices.push(98, 94, 90, 86, 83, 80);

  return prices;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('ScannerSD', () => {
  const scanner = new ScannerSD();

  it('returns zones for a candle series with clear S&D patterns', () => {
    const series = makeSeries(buildDBRSeries());
    const zones = scanner.scan(series, config);

    expect(zones.length).toBeGreaterThanOrEqual(1);

    // Should find at least one demand zone.
    const demandZones = zones.filter((z) => z.direction === 'demand');
    expect(demandZones.length).toBeGreaterThanOrEqual(1);
  });

  it('zones are sorted by score descending', () => {
    const series = makeSeries(buildDBRSeries());
    const zones = scanner.scan(series, config);

    for (let i = 1; i < zones.length; i++) {
      expect(zones[i - 1]!.score).toBeGreaterThanOrEqual(zones[i]!.score);
    }
  });

  it('filters out broken zones', () => {
    const series = makeSeries(buildBrokenZoneSeries());
    const zones = scanner.scan(series, config);

    // All returned zones should be fresh or tested, not broken.
    for (const zone of zones) {
      expect(zone.state).not.toBe('broken');
    }
  });

  it('respects maxTestCount', () => {
    const series = makeSeries(buildDBRSeries());
    const strictConfig = { ...config, maxTestCount: 0 };
    const zones = scanner.scan(series, strictConfig);

    // With maxTestCount=0, any tested zone should be excluded.
    for (const zone of zones) {
      expect(zone.testCount).toBeLessThanOrEqual(0);
    }
  });

  it('returns empty for insufficient candles', () => {
    const series = makeSeries([100, 101, 102]);
    const zones = scanner.scan(series, config);
    expect(zones).toEqual([]);
  });

  it('populates zone metadata correctly', () => {
    const series = makeSeries(buildDBRSeries());
    const zones = scanner.scan(series, config);

    if (zones.length > 0) {
      const zone = zones[0]!;
      expect(zone.uic).toBe(1);
      expect(zone.horizon).toBe(1440);
      expect(zone.score).toBeGreaterThan(0);
      expect(zone.score).toBeLessThanOrEqual(100);
      expect(zone.id).toBeTruthy();
      expect(zone.baseStartTime).toBeGreaterThan(0);
      expect(zone.baseEndTime).toBeGreaterThanOrEqual(zone.baseStartTime);
      expect(zone.scoreBreakdown).toBeDefined();
      expect(zone.scoreBreakdown.moveOutStrength).toBeGreaterThanOrEqual(0);
    }
  });
});
