import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CachedDataProvider } from '../cached-data-provider.js';
import type { DataProvider, CandleSeries, Instrument } from '@rc/types';

function makeMockProvider(): DataProvider & {
  getCandlesCalls: number;
  getCandlesUpToCalls: number;
  getInstrumentsCalls: number;
} {
  const series: CandleSeries = {
    uic: 1,
    horizon: 60,
    candles: [
      { time: 1000, open: 9, high: 11, low: 8, close: 10, volume: 100 },
      { time: 2000, open: 10, high: 12, low: 9, close: 11, volume: 200 },
    ],
  };

  const instruments: Instrument[] = [
    {
      uic: 1,
      symbol: 'PKO',
      description: 'PKO BP',
      exchangeId: 'GPW',
      assetType: 'Stock',
      currency: 'PLN',
      lotSize: 1,
    },
  ];

  return {
    getCandlesCalls: 0,
    getCandlesUpToCalls: 0,
    getInstrumentsCalls: 0,

    async getCandles() {
      this.getCandlesCalls++;
      return series;
    },

    async getCandlesUpTo() {
      this.getCandlesUpToCalls++;
      return series;
    },

    async getInstruments() {
      this.getInstrumentsCalls++;
      return instruments;
    },
  };
}

describe('CachedDataProvider', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('cache hit returns same data without calling inner provider again', async () => {
    const mock = makeMockProvider();
    const cached = new CachedDataProvider(mock);

    const first = await cached.getCandles(1, 60, 2);
    const second = await cached.getCandles(1, 60, 2);

    expect(first).toBe(second);
    expect(mock.getCandlesCalls).toBe(1);
  });

  it('cache miss calls inner provider for different keys', async () => {
    const mock = makeMockProvider();
    const cached = new CachedDataProvider(mock);

    await cached.getCandles(1, 60, 2);
    await cached.getCandles(1, 60, 5); // different count -> different key

    expect(mock.getCandlesCalls).toBe(2);
  });

  it('getCandlesUpTo cache hit works', async () => {
    const mock = makeMockProvider();
    const cached = new CachedDataProvider(mock);
    const upTo = new Date(3000);

    const first = await cached.getCandlesUpTo(1, 60, 2, upTo);
    const second = await cached.getCandlesUpTo(1, 60, 2, upTo);

    expect(first).toBe(second);
    expect(mock.getCandlesUpToCalls).toBe(1);
  });

  it('getInstruments cache hit works', async () => {
    const mock = makeMockProvider();
    const cached = new CachedDataProvider(mock);

    const first = await cached.getInstruments();
    const second = await cached.getInstruments();

    expect(first).toBe(second);
    expect(mock.getInstrumentsCalls).toBe(1);
  });

  it('candle cache expires after TTL', async () => {
    const mock = makeMockProvider();
    const candleTtl = 5 * 60 * 1000; // 5 minutes
    const cached = new CachedDataProvider(mock, candleTtl);

    await cached.getCandles(1, 60, 2);
    expect(mock.getCandlesCalls).toBe(1);

    // Advance time past TTL
    vi.advanceTimersByTime(candleTtl + 1);

    await cached.getCandles(1, 60, 2);
    expect(mock.getCandlesCalls).toBe(2);
  });

  it('getCandlesUpTo cache expires after TTL', async () => {
    const mock = makeMockProvider();
    const candleTtl = 5 * 60 * 1000;
    const cached = new CachedDataProvider(mock, candleTtl);
    const upTo = new Date(3000);

    await cached.getCandlesUpTo(1, 60, 2, upTo);
    expect(mock.getCandlesUpToCalls).toBe(1);

    vi.advanceTimersByTime(candleTtl + 1);

    await cached.getCandlesUpTo(1, 60, 2, upTo);
    expect(mock.getCandlesUpToCalls).toBe(2);
  });

  it('instruments cache expires after TTL', async () => {
    const mock = makeMockProvider();
    const instrumentsTtl = 60 * 60 * 1000; // 1 hour
    const cached = new CachedDataProvider(mock, 5 * 60 * 1000, instrumentsTtl);

    await cached.getInstruments();
    expect(mock.getInstrumentsCalls).toBe(1);

    // Advance time past instruments TTL
    vi.advanceTimersByTime(instrumentsTtl + 1);

    await cached.getInstruments();
    expect(mock.getInstrumentsCalls).toBe(2);
  });

  it('candle cache still valid before TTL', async () => {
    const mock = makeMockProvider();
    const candleTtl = 5 * 60 * 1000;
    const cached = new CachedDataProvider(mock, candleTtl);

    await cached.getCandles(1, 60, 2);

    // Advance time but stay within TTL
    vi.advanceTimersByTime(candleTtl - 1000);

    await cached.getCandles(1, 60, 2);
    expect(mock.getCandlesCalls).toBe(1);
  });
});
