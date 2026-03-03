export interface Candle {
  time: number; // Unix timestamp ms
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface CandleSeries {
  readonly uic: number;
  readonly horizon: Horizon;
  readonly candles: readonly Candle[];
}

// SaxoBank horizon values in minutes
export type Horizon = 1 | 5 | 15 | 60 | 240 | 1440;

export const HORIZON_LABELS: Record<Horizon, string> = {
  1: '1m',
  5: '5m',
  15: '15m',
  60: '1H',
  240: '4H',
  1440: 'D',
} as const;
