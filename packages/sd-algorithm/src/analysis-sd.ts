import type {
  CandleSeries,
  SDZone,
  SDAlgorithmConfig,
  TradeScenario,
  TradeAnalysis,
  TradeDirection,
  SDScoreBreakdown,
} from '@rc/types';
import { calculateATR, calculateATRSeries } from './atr.js';
import { detectPatterns } from './pattern-detector.js';
import type { RawZone } from './pattern-detector.js';
import { updateZoneStates } from './zone-lifecycle.js';
import { scoreZone, computeCompositeScore } from './scorer.js';

export interface SDAlgorithmFull {
  analyze(
    daily: CandleSeries,
    fourHour: CandleSeries,
    oneHour: CandleSeries,
    config: SDAlgorithmConfig,
  ): TradeScenario[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function rawToSDZone(
  raw: RawZone,
  candles: readonly { time: number }[],
  uic: number,
  horizon: number,
  atr: number,
  currentIndex: number,
  totalCandles: number,
  config: SDAlgorithmConfig,
): SDZone {
  const breakdown: SDScoreBreakdown = scoreZone(raw, atr, currentIndex, totalCandles, {
    weights: config.weights,
    maxZoneAge: config.maxZoneAge,
  });
  const score = computeCompositeScore(breakdown, config.weights);

  return {
    id: `${uic}-${horizon}-${raw.baseStartIndex}`,
    uic,
    horizon: horizon as CandleSeries['horizon'],
    direction: raw.direction,
    patternType: raw.patternType,
    state: 'fresh' as const,
    proximalLine: raw.proximalLine,
    distalLine: raw.distalLine,
    baseStartIndex: raw.baseStartIndex,
    baseEndIndex: raw.baseEndIndex,
    baseStartTime: candles[raw.baseStartIndex]!.time,
    baseEndTime: candles[raw.baseEndIndex]!.time,
    testCount: 0,
    score,
    scoreBreakdown: breakdown,
  };
}

function runSD(series: CandleSeries, config: SDAlgorithmConfig): SDZone[] {
  const { candles: bars, uic, horizon } = series;
  if (bars.length < config.atrPeriod + 2) return [];

  const atrSeries = calculateATRSeries(bars, config.atrPeriod);
  const rawZones = detectPatterns(bars, atrSeries, {
    minMoveOutATR: config.minMoveOutATR,
    minMoveInATR: config.minMoveInATR,
    maxBaseCandles: config.maxBaseCandles,
    maxZoneWidthATR: config.maxZoneWidthATR,
  });

  const currentIndex = bars.length - 1;
  let currentATR = atrSeries[currentIndex]!;
  if (isNaN(currentATR)) {
    currentATR = 1;
    for (let i = atrSeries.length - 1; i >= 0; i--) {
      if (!isNaN(atrSeries[i]!)) {
        currentATR = atrSeries[i]!;
        break;
      }
    }
  }

  const sdZones = rawZones.map((raw: RawZone) =>
    rawToSDZone(raw, bars, uic, horizon, currentATR, currentIndex, bars.length, config),
  );

  const updated = updateZoneStates(sdZones, bars, 0);

  return updated.filter((z) => {
    if (z.state === 'broken') return false;
    if (z.testCount > config.maxTestCount) return false;
    const age = currentIndex - z.baseEndIndex;
    if (age > config.maxZoneAge) return false;
    return true;
  });
}

/**
 * Determine daily bias — is the market in an uptrend, downtrend, or neutral?
 * Uses a simple comparison of the 50-bar SMA vs the 200-bar SMA on daily candles,
 * or falls back to comparing recent close vs a midpoint if not enough data.
 */
function determineDailyBias(candles: readonly { close: number }[]): TradeDirection | 'neutral' {
  if (candles.length < 50) return 'neutral';

  const sma = (arr: readonly { close: number }[], period: number): number => {
    let sum = 0;
    for (let i = arr.length - period; i < arr.length; i++) {
      sum += arr[i]!.close;
    }
    return sum / period;
  };

  const sma20 = sma(candles, 20);
  const sma50 = sma(candles, 50);

  if (sma20 > sma50 * 1.005) return 'long';
  if (sma20 < sma50 * 0.995) return 'short';
  return 'neutral';
}

/**
 * Check if two zones overlap (have overlapping price ranges).
 */
function zonesOverlap(a: SDZone, b: SDZone): boolean {
  const aHigh = Math.max(a.proximalLine, a.distalLine);
  const aLow = Math.min(a.proximalLine, a.distalLine);
  const bHigh = Math.max(b.proximalLine, b.distalLine);
  const bLow = Math.min(b.proximalLine, b.distalLine);
  return aLow <= bHigh && bLow <= aHigh;
}

/**
 * Find the most recent swing high or swing low by scanning backwards.
 */
function findSwingLevel(
  candles: readonly { high: number; low: number }[],
  direction: 'high' | 'low',
  lookback: number = 50,
): number {
  const start = Math.max(0, candles.length - lookback);
  if (direction === 'high') {
    let best = -Infinity;
    for (let i = start; i < candles.length; i++) {
      if (candles[i]!.high > best) best = candles[i]!.high;
    }
    return best;
  } else {
    let best = Infinity;
    for (let i = start; i < candles.length; i++) {
      if (candles[i]!.low < best) best = candles[i]!.low;
    }
    return best;
  }
}

// ---------------------------------------------------------------------------
// Full analysis
// ---------------------------------------------------------------------------

/**
 * Full multi-timeframe SD algorithm for the Analysis agent.
 *
 * Runs S&D detection on Daily, 4H, and 1H time-frames, identifies nested
 * (confluent) zones, and generates trade scenarios with entries, stops,
 * and targets.
 */
export class AnalysisSD implements SDAlgorithmFull {
  analyze(
    daily: CandleSeries,
    fourHour: CandleSeries,
    oneHour: CandleSeries,
    config: SDAlgorithmConfig,
  ): TradeScenario[] {
    // 1. Run S&D on each TF.
    const dailyZones = runSD(daily, config);
    const fourHourZones = runSD(fourHour, config);
    const oneHourZones = runSD(oneHour, config);

    // 2. Determine daily bias.
    const dailyBias = determineDailyBias(daily.candles);

    // 3. Find nested zones and generate scenarios.
    const scenarios: TradeScenario[] = [];
    const currentPrice = oneHour.candles[oneHour.candles.length - 1]?.close ?? 0;
    if (currentPrice <= 0) return [];

    let dailyATR: number;
    try {
      dailyATR = calculateATR(daily.candles, config.atrPeriod);
    } catch {
      dailyATR = currentPrice * 0.02; // fallback: 2% of price
    }

    // For each 1H zone, look for alignment with higher TF zones.
    for (const hourZone of oneHourZones) {
      // Only trade in direction aligned with daily bias (or neutral).
      if (dailyBias === 'long' && hourZone.direction === 'supply') continue;
      if (dailyBias === 'short' && hourZone.direction === 'demand') continue;

      // Count confluence with higher TFs.
      let confluenceCount = 1; // the 1H zone itself
      const alignedZoneIds: string[] = [hourZone.id];

      const aligned4H = fourHourZones.find(
        (z) => z.direction === hourZone.direction && zonesOverlap(z, hourZone),
      );
      if (aligned4H) {
        confluenceCount++;
        alignedZoneIds.push(aligned4H.id);
      }

      const alignedDaily = dailyZones.find(
        (z) => z.direction === hourZone.direction && zonesOverlap(z, hourZone),
      );
      if (alignedDaily) {
        confluenceCount++;
        alignedZoneIds.push(alignedDaily.id);
      }

      const htfZoneAlignment = confluenceCount >= 2;
      const nestedZones = confluenceCount >= 3;

      // Determine trade direction.
      const tradeDirection: TradeDirection = hourZone.direction === 'demand' ? 'long' : 'short';

      // Entry at the 1H zone proximal line.
      const entry = hourZone.proximalLine;

      // Stop loss beyond the distal line + a small buffer.
      const buffer = dailyATR * 0.1;
      const stopLoss =
        tradeDirection === 'long'
          ? hourZone.distalLine - buffer
          : hourZone.distalLine + buffer;

      const riskPerUnit = Math.abs(entry - stopLoss);
      if (riskPerUnit <= 0) continue;

      // Calculate target(s).
      const targets: number[] = [];

      if (config.takeProfitMode === 'fixed-rr') {
        const target =
          tradeDirection === 'long'
            ? entry + riskPerUnit * config.minRiskReward
            : entry - riskPerUnit * config.minRiskReward;
        targets.push(target);
      } else if (config.takeProfitMode === 'next-zone') {
        // Find the nearest opposing zone.
        const opposingZones =
          tradeDirection === 'long'
            ? [...fourHourZones, ...dailyZones].filter(
                (z) => z.direction === 'supply' && z.proximalLine > entry,
              )
            : [...fourHourZones, ...dailyZones].filter(
                (z) => z.direction === 'demand' && z.proximalLine < entry,
              );

        if (opposingZones.length > 0) {
          opposingZones.sort((a, b) =>
            tradeDirection === 'long'
              ? a.proximalLine - b.proximalLine
              : b.proximalLine - a.proximalLine,
          );
          targets.push(opposingZones[0]!.proximalLine);
        } else {
          // Fallback to fixed R:R.
          const target =
            tradeDirection === 'long'
              ? entry + riskPerUnit * config.minRiskReward
              : entry - riskPerUnit * config.minRiskReward;
          targets.push(target);
        }
      } else {
        // swing mode
        const swingLevel = findSwingLevel(
          oneHour.candles,
          tradeDirection === 'long' ? 'high' : 'low',
        );
        // Only use swing if it provides at least minRiskReward.
        const swingDistance = Math.abs(swingLevel - entry);
        if (swingDistance >= riskPerUnit * config.minRiskReward) {
          targets.push(swingLevel);
        } else {
          const target =
            tradeDirection === 'long'
              ? entry + riskPerUnit * config.minRiskReward
              : entry - riskPerUnit * config.minRiskReward;
          targets.push(target);
        }
      }

      if (targets.length === 0) continue;

      const primaryTarget = targets[0]!;
      const rr = Math.abs(primaryTarget - entry) / riskPerUnit;

      // Skip if R:R is below minimum.
      if (rr < config.minRiskReward) continue;

      // Confidence based on zone score + confluence.
      const baseConfidence = hourZone.score;
      const confluenceBonus = (confluenceCount - 1) * 10;
      const confidence = Math.min(100, baseConfidence + confluenceBonus);

      const now = Date.now();

      const analysis: TradeAnalysis = {
        dailyBias,
        htfZoneAlignment,
        nestedZones,
        confluenceCount,
        notes: `${hourZone.patternType} on 1H, ${confluenceCount} TF confluence.${
          alignedDaily ? ' Daily zone aligned.' : ''
        }${aligned4H ? ' 4H zone aligned.' : ''}`,
      };

      scenarios.push({
        id: crypto.randomUUID(),
        uic: oneHour.uic,
        symbol: `UIC-${oneHour.uic}`,
        direction: tradeDirection,
        entry,
        stopLoss,
        targets,
        riskReward: Math.round(rr * 100) / 100,
        confidence: Math.round(confidence * 100) / 100,
        status: 'pending',
        zones: alignedZoneIds,
        analysis,
        createdAt: now,
        expiresAt: now + 24 * 60 * 60 * 1000, // +24 hours
      });
    }

    // Sort by confidence descending.
    scenarios.sort((a, b) => b.confidence - a.confidence);

    return scenarios;
  }
}
