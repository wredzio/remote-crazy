import type {
  DataProvider,
  CandleSeries,
  Horizon,
  Instrument,
} from '@rc/types';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Reads OHLCV data from local JSON files for backtesting.
 *
 * File structure: `{dataDir}/{uic}/{horizon}.json`
 * Each file contains: `{ uic, horizon, candles: Candle[] }` sorted by time ascending.
 */
export class HistoricalDataProvider implements DataProvider {
  private cache = new Map<string, CandleSeries>();

  constructor(
    private dataDir: string,
    private instrumentsFile: string,
  ) {}

  async getCandles(
    uic: number,
    horizon: Horizon,
    count: number,
  ): Promise<CandleSeries> {
    const series = await this.loadSeries(uic, horizon);
    const candles = series.candles.slice(-count);
    return { uic, horizon, candles };
  }

  async getCandlesUpTo(
    uic: number,
    horizon: Horizon,
    count: number,
    upTo: Date,
  ): Promise<CandleSeries> {
    const series = await this.loadSeries(uic, horizon);
    const upToMs = upTo.getTime();
    const filtered = series.candles.filter((c) => c.time <= upToMs);
    const candles = filtered.slice(-count);
    return { uic, horizon, candles };
  }

  async getInstruments(): Promise<readonly Instrument[]> {
    const raw = await readFile(this.instrumentsFile, 'utf-8');
    return JSON.parse(raw) as Instrument[];
  }

  private async loadSeries(
    uic: number,
    horizon: Horizon,
  ): Promise<CandleSeries> {
    const key = `${uic}:${horizon}`;
    const cached = this.cache.get(key);
    if (cached) return cached;

    const filePath = join(this.dataDir, String(uic), `${horizon}.json`);
    const raw = await readFile(filePath, 'utf-8');
    const series = JSON.parse(raw) as CandleSeries;
    this.cache.set(key, series);
    return series;
  }
}
