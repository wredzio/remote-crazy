import type { CandleSeries, SDZone, SDAlgorithmConfig, SDScoreBreakdown } from '@rc/types';
import { calculateATRSeries } from './atr.js';
import { detectPatterns } from './pattern-detector.js';
import type { RawZone } from './pattern-detector.js';
import { updateZoneStates } from './zone-lifecycle.js';
import { scoreZone, computeCompositeScore } from './scorer.js';

export interface SDAlgorithmLight {
  scan(candles: CandleSeries, config: SDAlgorithmConfig): SDZone[];
}

/**
 * Light SD algorithm implementation for the Scanner agent.
 *
 * Operates on a single time-frame (typically Daily) and quickly detects,
 * scores, and filters supply/demand zones. Designed to be fast enough
 * to evaluate ~400 instruments per scan cycle.
 */
export class ScannerSD implements SDAlgorithmLight {
  scan(candles: CandleSeries, config: SDAlgorithmConfig): SDZone[] {
    const { candles: bars, uic, horizon } = candles;

    if (bars.length < config.atrPeriod + 2) {
      return [];
    }

    // 1. Calculate ATR series.
    const atrSeries = calculateATRSeries(bars, config.atrPeriod);

    // 2. Detect raw patterns.
    const rawZones = detectPatterns(bars, atrSeries, {
      minMoveOutATR: config.minMoveOutATR,
      minMoveInATR: config.minMoveInATR,
      maxBaseCandles: config.maxBaseCandles,
      maxZoneWidthATR: config.maxZoneWidthATR,
    });

    // 3. Score each raw zone and convert to SDZone.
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

    const sdZones: SDZone[] = rawZones.map((raw: RawZone) => {
      const breakdown: SDScoreBreakdown = scoreZone(raw, currentATR, currentIndex, bars.length, {
        weights: config.weights,
        maxZoneAge: config.maxZoneAge,
      });
      const score = computeCompositeScore(breakdown, config.weights);

      return {
        id: `${uic}-${horizon}-${raw.baseStartIndex}`,
        uic,
        horizon,
        direction: raw.direction,
        patternType: raw.patternType,
        state: 'fresh' as const,
        proximalLine: raw.proximalLine,
        distalLine: raw.distalLine,
        baseStartIndex: raw.baseStartIndex,
        baseEndIndex: raw.baseEndIndex,
        baseStartTime: bars[raw.baseStartIndex]!.time,
        baseEndTime: bars[raw.baseEndIndex]!.time,
        testCount: 0,
        score,
        scoreBreakdown: breakdown,
      };
    });

    // 4. Update zone lifecycle (mark tested/broken zones).
    const updatedZones = updateZoneStates(sdZones, bars, 0);

    // 5. Re-score zones that were tested (freshness changed).
    const rescoredZones = updatedZones.map((zone) => {
      if (zone.testCount === 0 && zone.state === 'fresh') return zone;

      const raw = rawZones.find((r) => r.baseStartIndex === zone.baseStartIndex);
      if (!raw) return zone;

      const breakdown: SDScoreBreakdown = scoreZone(
        raw,
        currentATR,
        currentIndex,
        bars.length,
        { weights: config.weights, maxZoneAge: config.maxZoneAge },
        zone.testCount,
      );
      const score = computeCompositeScore(breakdown, config.weights);

      return { ...zone, score, scoreBreakdown: breakdown };
    });

    // 6. Filter: only fresh/tested zones, within maxTestCount and maxZoneAge.
    const maxAge = config.maxZoneAge;
    const filtered = rescoredZones.filter((zone) => {
      if (zone.state === 'broken') return false;
      if (zone.testCount > config.maxTestCount) return false;
      const age = currentIndex - zone.baseEndIndex;
      if (age > maxAge) return false;
      return true;
    });

    // 7. Sort by score descending.
    filtered.sort((a, b) => b.score - a.score);

    return filtered;
  }
}
