import type { DataProvider, CandleSeries, Horizon } from '@rc/types';

/**
 * Replays historical data bar-by-bar, simulating market progression.
 * Used by the backtest engine to feed only "past" data to the algorithm
 * at each step of the walk-forward loop.
 */
export class HistoricalReplayer {
  constructor(private dataProvider: DataProvider) {}

  /**
   * Get candle series up to a specific point in time, simulating
   * "seeing only past data" as if we were trading live at that moment.
   */
  async getCandlesUpTo(
    uic: number,
    horizon: Horizon,
    count: number,
    upTo: Date,
  ): Promise<CandleSeries> {
    return this.dataProvider.getCandlesUpTo(uic, horizon, count, upTo);
  }

  /**
   * Get all daily timestamps for a UIC in a date range.
   * These timestamps are used by the engine to iterate through time,
   * processing one bar at a time.
   */
  async getTimestamps(
    uic: number,
    startDate: Date,
    endDate: Date,
  ): Promise<number[]> {
    const candles = await this.dataProvider.getCandles(uic, 1440, 5000);
    const startMs = startDate.getTime();
    const endMs = endDate.getTime();
    return candles.candles
      .filter(c => c.time >= startMs && c.time <= endMs)
      .map(c => c.time);
  }
}
