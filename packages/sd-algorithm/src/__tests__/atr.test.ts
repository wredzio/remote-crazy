import { describe, it, expect } from 'vitest';
import { calculateATR, calculateATRSeries } from '../atr.js';
import type { Candle } from '@rc/types';

function makeCandle(open: number, high: number, low: number, close: number, i: number = 0): Candle {
  return {
    time: Date.now() - (100 - i) * 86_400_000,
    open,
    high,
    low,
    close,
    volume: 100_000,
  };
}

describe('calculateATR', () => {
  it('calculates ATR correctly with known data', () => {
    // 5 candles, period 3 → need at least 4 candles, we provide 5.
    // True Ranges (from index 1):
    //   candle 1: max(52-48, |52-50|, |48-50|) = max(4, 2, 2) = 4
    //   candle 2: max(55-45, |55-49|, |45-49|) = max(10, 6, 4) = 10
    //   candle 3: max(53-47, |53-52|, |47-52|) = max(6, 1, 5) = 6
    //   candle 4: max(56-44, |56-48|, |44-48|) = max(12, 8, 4) = 12
    //
    // ATR(3) using the last 3 TRs (indices 2,3,4) = (10+6+12)/3 = 28/3 ≈ 9.33
    const candles: Candle[] = [
      makeCandle(50, 51, 49, 50, 0),
      makeCandle(49, 52, 48, 49, 1),
      makeCandle(52, 55, 45, 52, 2),
      makeCandle(52, 53, 47, 48, 3),
      makeCandle(48, 56, 44, 48, 4),
    ];

    const atr = calculateATR(candles, 3);
    expect(atr).toBeCloseTo(28 / 3, 5);
  });

  it('throws when not enough candles are provided', () => {
    const candles: Candle[] = [
      makeCandle(50, 51, 49, 50, 0),
      makeCandle(49, 52, 48, 49, 1),
    ];

    expect(() => calculateATR(candles, 3)).toThrow('Need at least 4 candles');
  });

  it('works with period 1', () => {
    const candles: Candle[] = [
      makeCandle(50, 51, 49, 50, 0),
      makeCandle(49, 55, 45, 52, 1),
    ];
    // TR = max(55-45, |55-50|, |45-50|) = max(10, 5, 5) = 10
    const atr = calculateATR(candles, 1);
    expect(atr).toBeCloseTo(10, 5);
  });
});

describe('calculateATRSeries', () => {
  it('returns array of same length as candles', () => {
    const candles: Candle[] = Array.from({ length: 20 }, (_, i) =>
      makeCandle(100 + i, 102 + i, 98 + i, 101 + i, i),
    );
    const series = calculateATRSeries(candles, 5);
    expect(series.length).toBe(candles.length);
  });

  it('first period values are NaN', () => {
    const candles: Candle[] = Array.from({ length: 20 }, (_, i) =>
      makeCandle(100 + i, 102 + i, 98 + i, 101 + i, i),
    );
    const series = calculateATRSeries(candles, 5);

    for (let i = 0; i < 5; i++) {
      expect(series[i]).toBeNaN();
    }
    // Index 5 should be a valid number (first ATR).
    expect(series[5]).not.toBeNaN();
    expect(series[5]).toBeGreaterThan(0);
  });

  it('uses Wilder smoothing after seed SMA', () => {
    const candles: Candle[] = [
      makeCandle(50, 51, 49, 50, 0),
      makeCandle(49, 52, 48, 49, 1), // TR=4
      makeCandle(52, 55, 45, 52, 2), // TR=10
      makeCandle(52, 53, 47, 48, 3), // TR=6
      makeCandle(48, 56, 44, 48, 4), // TR=12
    ];

    const series = calculateATRSeries(candles, 3);

    // Seed SMA at index 3: (4 + 10 + 6) / 3 = 20/3
    expect(series[3]).toBeCloseTo(20 / 3, 5);

    // Wilder smoothing at index 4: (20/3 * 2 + 12) / 3 = (40/3 + 12) / 3 = 76/9
    expect(series[4]).toBeCloseTo(76 / 9, 5);
  });

  it('returns all NaN when not enough candles', () => {
    const candles: Candle[] = [makeCandle(50, 51, 49, 50, 0)];
    const series = calculateATRSeries(candles, 5);
    expect(series.length).toBe(1);
    expect(series[0]).toBeNaN();
  });
});
