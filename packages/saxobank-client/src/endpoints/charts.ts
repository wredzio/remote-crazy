import type { Candle, CandleSeries, Horizon } from '@rc/types';
import type { SaxoHttpClient } from '../http-client.js';

/** SaxoBank chart data point. */
interface SaxoChartDataPoint {
  Time: string;
  OpenBid: number;
  HighBid: number;
  LowBid: number;
  CloseBid: number;
  Volume: number;
}

/** SaxoBank chart API response. */
interface SaxoChartResponse {
  Data: SaxoChartDataPoint[];
}

function mapCandle(raw: SaxoChartDataPoint): Candle {
  return {
    time: new Date(raw.Time).getTime(),
    open: raw.OpenBid,
    high: raw.HighBid,
    low: raw.LowBid,
    close: raw.CloseBid,
    volume: raw.Volume,
  };
}

/**
 * Map our Horizon type to SaxoBank's numeric minute values.
 * SaxoBank uses the same minute-based integers: 1, 5, 15, 60, 240, 1440.
 */
function horizonToSaxo(horizon: Horizon): number {
  return horizon;
}

export class ChartsEndpoint {
  constructor(private readonly http: SaxoHttpClient) {}

  /** Get N most recent candles for a given UIC and horizon. */
  async getCandles(uic: number, horizon: Horizon, count: number): Promise<CandleSeries> {
    const response = await this.http.get<SaxoChartResponse>('/chart/v3/charts', {
      Uic: uic,
      AssetType: 'Stock',
      Horizon: horizonToSaxo(horizon),
      Count: count,
    });

    return {
      uic,
      horizon,
      candles: response.Data.map(mapCandle),
    };
  }

  /** Get candles up to a specific date. */
  async getCandlesUpTo(
    uic: number,
    horizon: Horizon,
    count: number,
    upTo: Date,
  ): Promise<CandleSeries> {
    const response = await this.http.get<SaxoChartResponse>('/chart/v3/charts', {
      Uic: uic,
      AssetType: 'Stock',
      Horizon: horizonToSaxo(horizon),
      Count: count,
      Time: upTo.toISOString(),
      Mode: 'UpTo',
    });

    return {
      uic,
      horizon,
      candles: response.Data.map(mapCandle),
    };
  }
}
