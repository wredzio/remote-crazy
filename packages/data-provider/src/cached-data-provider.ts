import type {
  DataProvider,
  CandleSeries,
  Horizon,
  Instrument,
} from '@rc/types';

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

/**
 * Wraps any DataProvider with an in-memory TTL-based cache.
 *
 * - Candle results are cached with a configurable TTL (default 5 min).
 * - Instrument results are cached with a configurable TTL (default 1 hour).
 */
export class CachedDataProvider implements DataProvider {
  private candleCache = new Map<string, CacheEntry<CandleSeries>>();
  private candlesUpToCache = new Map<string, CacheEntry<CandleSeries>>();
  private instrumentsCache: CacheEntry<readonly Instrument[]> | null = null;

  constructor(
    private inner: DataProvider,
    private candleTtlMs: number = 5 * 60 * 1000,
    private instrumentsTtlMs: number = 60 * 60 * 1000,
  ) {}

  async getCandles(
    uic: number,
    horizon: Horizon,
    count: number,
  ): Promise<CandleSeries> {
    const key = `${uic}:${horizon}:${count}`;
    const now = Date.now();

    const cached = this.candleCache.get(key);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }

    const data = await this.inner.getCandles(uic, horizon, count);
    this.candleCache.set(key, { data, expiresAt: now + this.candleTtlMs });
    return data;
  }

  async getCandlesUpTo(
    uic: number,
    horizon: Horizon,
    count: number,
    upTo: Date,
  ): Promise<CandleSeries> {
    const key = `${uic}:${horizon}:${count}:${upTo.getTime()}`;
    const now = Date.now();

    const cached = this.candlesUpToCache.get(key);
    if (cached && cached.expiresAt > now) {
      return cached.data;
    }

    const data = await this.inner.getCandlesUpTo(uic, horizon, count, upTo);
    this.candlesUpToCache.set(key, {
      data,
      expiresAt: now + this.candleTtlMs,
    });
    return data;
  }

  async getInstruments(): Promise<readonly Instrument[]> {
    const now = Date.now();

    if (this.instrumentsCache && this.instrumentsCache.expiresAt > now) {
      return this.instrumentsCache.data;
    }

    const data = await this.inner.getInstruments();
    this.instrumentsCache = { data, expiresAt: now + this.instrumentsTtlMs };
    return data;
  }
}
