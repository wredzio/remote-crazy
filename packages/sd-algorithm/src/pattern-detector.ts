import type { Candle, SDPatternType, SDDirection } from '@rc/types';

export interface RawZone {
  readonly patternType: SDPatternType;
  readonly direction: SDDirection;
  readonly baseStartIndex: number;
  readonly baseEndIndex: number;
  readonly proximalLine: number;
  readonly distalLine: number;
  readonly moveInSize: number;
  readonly moveOutSize: number;
  readonly baseCandles: number;
}

export interface PatternConfig {
  readonly minMoveOutATR: number;
  readonly minMoveInATR: number;
  readonly maxBaseCandles: number;
  readonly maxZoneWidthATR: number;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Body size of a candle (absolute). */
function bodySize(c: Candle): number {
  return Math.abs(c.close - c.open);
}

/** Returns true when the candle body is "small" relative to ATR — a base candle. */
function isBaseCandle(c: Candle, atr: number): boolean {
  // A base candle has a body that is less than half the ATR.
  return bodySize(c) < 0.5 * atr;
}

/** Highest high in a slice of candles. */
function highestHigh(candles: readonly Candle[], from: number, to: number): number {
  let h = -Infinity;
  for (let i = from; i <= to; i++) {
    if (candles[i]!.high > h) h = candles[i]!.high;
  }
  return h;
}

/** Lowest low in a slice of candles. */
function lowestLow(candles: readonly Candle[], from: number, to: number): number {
  let l = Infinity;
  for (let i = from; i <= to; i++) {
    if (candles[i]!.low < l) l = candles[i]!.low;
  }
  return l;
}

// ---------------------------------------------------------------------------
// Leg measurement
// ---------------------------------------------------------------------------

/**
 * Measure the size of a "leg" (strong directional move) ending at `endIndex`.
 *
 * We walk backwards from `endIndex` looking for consecutive candles that move
 * predominantly in the same direction. The leg size is the price distance from
 * the extreme to the starting point of the move.
 *
 * Returns { size, direction } where direction is 'up' or 'down'.
 */
function measureLegIn(
  candles: readonly Candle[],
  endIndex: number,
  atrSeries: number[],
  minLookback: number,
): { size: number; direction: 'up' | 'down' } | null {
  if (endIndex < minLookback) return null;

  // Look at the candle just before the base to determine direction.
  const refCandle = candles[endIndex]!;
  const isBearish = refCandle.close < refCandle.open;

  // Walk backwards collecting the leg.
  let extremeHigh = refCandle.high;
  let extremeLow = refCandle.low;
  let legCandles = 1;

  for (let i = endIndex - 1; i >= Math.max(0, endIndex - 20); i--) {
    const c = candles[i]!;
    const atr = atrSeries[i];
    if (!atr || isNaN(atr)) break;

    // Stop if this candle contradicts the leg direction significantly.
    if (isBearish && c.close > c.open && bodySize(c) > 0.5 * atr) break;
    if (!isBearish && c.close < c.open && bodySize(c) > 0.5 * atr) break;

    if (c.high > extremeHigh) extremeHigh = c.high;
    if (c.low < extremeLow) extremeLow = c.low;
    legCandles++;

    if (legCandles >= minLookback) break;
  }

  if (legCandles < 2) return null;

  if (isBearish) {
    // Leg-in was a drop: high at top of leg down to low at end.
    return { size: extremeHigh - extremeLow, direction: 'down' };
  } else {
    // Leg-in was a rally: low at bottom up to high at end.
    return { size: extremeHigh - extremeLow, direction: 'up' };
  }
}

/**
 * Measure the leg-out starting from `startIndex`.
 * Returns the max distance travelled from the base edge.
 */
function measureLegOut(
  candles: readonly Candle[],
  startIndex: number,
  baseHigh: number,
  baseLow: number,
  maxLookForward: number,
): { size: number; direction: 'up' | 'down' } | null {
  let bestUp = 0;
  let bestDown = 0;
  const end = Math.min(candles.length - 1, startIndex + maxLookForward);

  for (let i = startIndex; i <= end; i++) {
    const c = candles[i]!;
    const distUp = c.high - baseHigh;
    const distDown = baseLow - c.low;
    if (distUp > bestUp) bestUp = distUp;
    if (distDown > bestDown) bestDown = distDown;
  }

  if (bestUp <= 0 && bestDown <= 0) return null;

  if (bestUp >= bestDown) {
    return { size: bestUp, direction: 'up' };
  } else {
    return { size: bestDown, direction: 'down' };
  }
}

// ---------------------------------------------------------------------------
// Core pattern detection
// ---------------------------------------------------------------------------

/**
 * Detect all Supply & Demand patterns in a candle series.
 *
 * Algorithm overview:
 * 1. Iterate through candles starting from where ATR data is available.
 * 2. At each index, try to identify a "base" — a cluster of 1..maxBaseCandles
 *    candles with small bodies (relative to ATR) and limited total range.
 * 3. For each valid base, measure the leg-in (move into the base) and
 *    the leg-out (move away from the base).
 * 4. Classify the pattern based on leg-in and leg-out directions.
 * 5. Filter by minimum leg sizes (ATR multiples) and max zone width.
 */
export function detectPatterns(
  candles: readonly Candle[],
  atrSeries: number[],
  config: PatternConfig,
): RawZone[] {
  const zones: RawZone[] = [];
  const { minMoveOutATR, minMoveInATR, maxBaseCandles, maxZoneWidthATR } = config;

  // We need valid ATR, so start where the ATR series has real values.
  // Also need room for a leg-in before the base.
  const startIdx = atrSeries.findIndex((v) => !isNaN(v));
  if (startIdx < 0) return zones;

  // Track base-start indices we have already used to avoid duplicates.
  const used = new Set<number>();

  // Scan potential base starts.
  for (let i = Math.max(startIdx, 3); i < candles.length - 2; i++) {
    const atr = atrSeries[i]!;
    if (isNaN(atr) || atr <= 0) continue;

    // Try different base lengths at this position.
    for (let baseLen = 1; baseLen <= maxBaseCandles; baseLen++) {
      const baseEnd = i + baseLen - 1;
      if (baseEnd >= candles.length - 1) break; // need at least 1 candle after base

      // Check that all candles in the candidate base are "small body" candles.
      let allSmall = true;
      for (let b = i; b <= baseEnd; b++) {
        if (!isBaseCandle(candles[b]!, atr)) {
          allSmall = false;
          break;
        }
      }
      if (!allSmall) break; // if this candle isn't a base candle, longer bases starting here won't work either

      // Check zone width (range of the base).
      const baseHigh = highestHigh(candles, i, baseEnd);
      const baseLow = lowestLow(candles, i, baseEnd);
      const zoneWidth = baseHigh - baseLow;
      if (zoneWidth > maxZoneWidthATR * atr) continue;

      // Avoid duplicate bases that start at the same index with shorter lengths
      // (we keep the longest valid base length).
      // Actually, we want to avoid overlapping zones. Use a set keyed on base start.
      if (used.has(i)) continue;

      // Measure leg-in (move into the base).
      const legIn = measureLegIn(candles, i - 1, atrSeries, 2);
      if (!legIn) continue;
      if (legIn.size < minMoveInATR * atr) continue;

      // Measure leg-out (move away from the base).
      const legOut = measureLegOut(candles, baseEnd + 1, baseHigh, baseLow, 20);
      if (!legOut) continue;
      if (legOut.size < minMoveOutATR * atr) continue;

      // Classify the pattern.
      const moveInDir = legIn.direction;
      const moveOutDir = legOut.direction;

      let patternType: SDPatternType;
      let direction: SDDirection;

      if (moveInDir === 'down' && moveOutDir === 'up') {
        patternType = 'DBR';
        direction = 'demand';
      } else if (moveInDir === 'up' && moveOutDir === 'down') {
        patternType = 'RBD';
        direction = 'supply';
      } else if (moveInDir === 'up' && moveOutDir === 'up') {
        patternType = 'RBR';
        direction = 'demand';
      } else {
        // moveInDir === 'down' && moveOutDir === 'down'
        patternType = 'DBD';
        direction = 'supply';
      }

      // Determine proximal and distal lines.
      let proximalLine: number;
      let distalLine: number;

      if (direction === 'demand') {
        // Demand zone: proximal = top (closest to price coming from above)
        proximalLine = baseHigh;
        distalLine = baseLow;
      } else {
        // Supply zone: proximal = bottom (closest to price coming from below)
        proximalLine = baseLow;
        distalLine = baseHigh;
      }

      zones.push({
        patternType,
        direction,
        baseStartIndex: i,
        baseEndIndex: baseEnd,
        proximalLine,
        distalLine,
        moveInSize: legIn.size,
        moveOutSize: legOut.size,
        baseCandles: baseLen,
      });

      used.add(i);
      break; // use the first valid base length at this position
    }
  }

  return zones;
}
