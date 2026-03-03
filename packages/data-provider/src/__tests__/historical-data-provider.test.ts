import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { HistoricalDataProvider } from '../historical-data-provider.js';
import type { Candle, CandleSeries, Instrument } from '@rc/types';

function makeCandle(time: number, close: number): Candle {
  return { time, open: close - 1, high: close + 1, low: close - 2, close, volume: 100 };
}

describe('HistoricalDataProvider', () => {
  let tmpDir: string;
  let dataDir: string;
  let instrumentsFile: string;

  const candles: Candle[] = [
    makeCandle(1000, 10),
    makeCandle(2000, 20),
    makeCandle(3000, 30),
    makeCandle(4000, 40),
    makeCandle(5000, 50),
  ];

  const series: CandleSeries = { uic: 42, horizon: 60, candles };

  const instruments: Instrument[] = [
    {
      uic: 42,
      symbol: 'PKO',
      description: 'PKO BP',
      exchangeId: 'GPW',
      assetType: 'Stock',
      currency: 'PLN',
      lotSize: 1,
    },
    {
      uic: 99,
      symbol: 'CDR',
      description: 'CD Projekt',
      exchangeId: 'GPW',
      assetType: 'Stock',
      currency: 'PLN',
      lotSize: 1,
    },
  ];

  beforeEach(async () => {
    tmpDir = await mkdtemp(join(tmpdir(), 'hdp-test-'));
    dataDir = join(tmpDir, 'data');
    instrumentsFile = join(tmpDir, 'instruments.json');

    // Create data/{uic}/{horizon}.json
    const uicDir = join(dataDir, '42');
    await mkdir(uicDir, { recursive: true });
    await writeFile(join(uicDir, '60.json'), JSON.stringify(series), 'utf-8');

    // Create instruments.json
    await writeFile(instrumentsFile, JSON.stringify(instruments), 'utf-8');
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('getCandles returns last N candles', async () => {
    const provider = new HistoricalDataProvider(dataDir, instrumentsFile);
    const result = await provider.getCandles(42, 60, 3);

    expect(result.uic).toBe(42);
    expect(result.horizon).toBe(60);
    expect(result.candles).toHaveLength(3);
    expect(result.candles[0].time).toBe(3000);
    expect(result.candles[1].time).toBe(4000);
    expect(result.candles[2].time).toBe(5000);
  });

  it('getCandles returns all candles when count exceeds available', async () => {
    const provider = new HistoricalDataProvider(dataDir, instrumentsFile);
    const result = await provider.getCandles(42, 60, 100);

    expect(result.candles).toHaveLength(5);
  });

  it('getCandlesUpTo filters by date and returns last N', async () => {
    const provider = new HistoricalDataProvider(dataDir, instrumentsFile);
    // upTo = 3500ms -> includes candles at 1000, 2000, 3000; excludes 4000, 5000
    const result = await provider.getCandlesUpTo(42, 60, 2, new Date(3500));

    expect(result.candles).toHaveLength(2);
    expect(result.candles[0].time).toBe(2000);
    expect(result.candles[1].time).toBe(3000);
  });

  it('getCandlesUpTo returns fewer candles when not enough match', async () => {
    const provider = new HistoricalDataProvider(dataDir, instrumentsFile);
    // upTo = 1500ms -> only the candle at 1000
    const result = await provider.getCandlesUpTo(42, 60, 10, new Date(1500));

    expect(result.candles).toHaveLength(1);
    expect(result.candles[0].time).toBe(1000);
  });

  it('getInstruments reads from file', async () => {
    const provider = new HistoricalDataProvider(dataDir, instrumentsFile);
    const result = await provider.getInstruments();

    expect(result).toHaveLength(2);
    expect(result[0].symbol).toBe('PKO');
    expect(result[1].symbol).toBe('CDR');
  });

  it('caching works — same data returned without re-reading file', async () => {
    const provider = new HistoricalDataProvider(dataDir, instrumentsFile);

    const first = await provider.getCandles(42, 60, 5);
    // Delete the file to verify cache is used
    const { rm: rmFile } = await import('node:fs/promises');
    await rmFile(join(dataDir, '42', '60.json'));

    const second = await provider.getCandles(42, 60, 5);

    // Both calls should return candle data from cache
    expect(second.candles).toHaveLength(5);
    expect(first.candles[0].time).toBe(second.candles[0].time);
  });
});
