import type { Candle } from '@rc/types';

/**
 * Calculate the True Range for a single candle given the previous candle's close.
 */
function trueRange(candle: Candle, prevClose: number): number {
  const highLow = candle.high - candle.low;
  const highPrevClose = Math.abs(candle.high - prevClose);
  const lowPrevClose = Math.abs(candle.low - prevClose);
  return Math.max(highLow, highPrevClose, lowPrevClose);
}

/**
 * Calculate the Average True Range for the most recent period.
 *
 * Requires at least `period + 1` candles (we need a previous close to compute TR).
 * Returns the most recent ATR value, computed as the Simple Moving Average of the
 * last `period` True Range values.
 *
 * @throws if fewer than `period + 1` candles are supplied.
 */
export function calculateATR(candles: readonly Candle[], period: number): number {
  if (candles.length < period + 1) {
    throw new Error(
      `Need at least ${period + 1} candles for ATR(${period}), got ${candles.length}`,
    );
  }

  // Compute TR for the last `period` candles (indices length-period .. length-1).
  // Each TR needs the previous candle's close.
  let sum = 0;
  const start = candles.length - period;
  for (let i = start; i < candles.length; i++) {
    sum += trueRange(candles[i]!, candles[i - 1]!.close);
  }
  return sum / period;
}

/**
 * Calculate an ATR series aligned with the candle array.
 *
 * Returns an array of the same length as `candles`.
 * The first `period` values are `NaN` (not enough data).
 * From index `period` onward the value is the rolling ATR.
 *
 * Uses Wilder's smoothing after the initial SMA seed:
 *   ATR_i = (ATR_{i-1} * (period - 1) + TR_i) / period
 */
export function calculateATRSeries(candles: readonly Candle[], period: number): number[] {
  const result: number[] = new Array<number>(candles.length).fill(NaN);

  if (candles.length < period + 1) {
    return result;
  }

  // First valid TR is at index 1 (needs index 0 as prevClose).
  // We need `period` TR values for the seed SMA, so the first ATR lands at index `period`.

  // Compute seed SMA of first `period` TR values (indices 1..period).
  let sum = 0;
  for (let i = 1; i <= period; i++) {
    sum += trueRange(candles[i]!, candles[i - 1]!.close);
  }
  let atr = sum / period;
  result[period] = atr;

  // Wilder's smoothing for the rest.
  for (let i = period + 1; i < candles.length; i++) {
    const tr = trueRange(candles[i]!, candles[i - 1]!.close);
    atr = (atr * (period - 1) + tr) / period;
    result[i] = atr;
  }

  return result;
}
