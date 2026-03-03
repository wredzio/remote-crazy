import type { CandleSeries, Horizon } from './candle.js';
import type { Instrument } from './instrument.js';

export interface DataProvider {
  getCandles(
    uic: number,
    horizon: Horizon,
    count: number,
  ): Promise<CandleSeries>;
  getCandlesUpTo(
    uic: number,
    horizon: Horizon,
    count: number,
    upTo: Date,
  ): Promise<CandleSeries>;
  getInstruments(): Promise<readonly Instrument[]>;
}
