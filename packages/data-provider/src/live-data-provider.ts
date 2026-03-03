import type { DataProvider, CandleSeries, Horizon, Instrument } from '@rc/types';

/**
 * Wraps a SaxoBankClient to implement the DataProvider interface.
 * Delegates to charts.getCandles() and instruments.getGPWStocks().
 */
export class LiveDataProvider implements DataProvider {
  constructor(
    private saxoClient: {
      charts: {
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
      };
      instruments: {
        getGPWStocks(): Promise<Instrument[]>;
      };
    },
  ) {}

  async getCandles(
    uic: number,
    horizon: Horizon,
    count: number,
  ): Promise<CandleSeries> {
    return this.saxoClient.charts.getCandles(uic, horizon, count);
  }

  async getCandlesUpTo(
    uic: number,
    horizon: Horizon,
    count: number,
    upTo: Date,
  ): Promise<CandleSeries> {
    return this.saxoClient.charts.getCandlesUpTo(uic, horizon, count, upTo);
  }

  async getInstruments(): Promise<readonly Instrument[]> {
    return this.saxoClient.instruments.getGPWStocks();
  }
}
