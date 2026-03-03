import type { SDScoreBreakdown, SDScoringWeights } from '@rc/types';
import type { RawZone } from './pattern-detector.js';

// ---------------------------------------------------------------------------
// Individual scoring functions — each returns 0-100
// ---------------------------------------------------------------------------

/**
 * Move-out strength: larger move away from the base = higher score.
 * 4 ATR move = 100.
 */
function scoreMoveOut(moveOutSize: number, atr: number): number {
  if (atr <= 0) return 0;
  return Math.min(100, (moveOutSize / atr) * 25);
}

/**
 * Freshness: how many times has the zone been tested?
 * Fresh (0 tests) = 100, 1 test = 70, 2 tests = 40, 3+ tests or broken = 0.
 *
 * Note: When scoring a RawZone that has not yet been through the lifecycle
 * manager, it is always considered fresh (testCount = 0).
 */
function scoreFreshness(_rawZone: RawZone, testCount: number = 0): number {
  if (testCount === 0) return 100;
  if (testCount === 1) return 70;
  if (testCount === 2) return 40;
  return 0;
}

/**
 * Volume imbalance: placeholder (would compare buy vs sell volume within the base).
 * Returns a neutral 50 since we don't have order-level volume data.
 */
function scoreVolumeImbalance(_rawZone: RawZone): number {
  return 50;
}

/**
 * Zone width: narrower zones are better (more precise levels).
 * A zone with width = 1.5 ATR scores ~0; width = 0 ATR scores 100.
 */
function scoreZoneWidth(rawZone: RawZone, atr: number): number {
  if (atr <= 0) return 0;
  const width = Math.abs(rawZone.proximalLine - rawZone.distalLine);
  return Math.max(0, 100 - (width / atr) * 67);
}

/**
 * Time in base: fewer candles in the base = better (faster institutional reaction).
 * 1 candle = 100, each additional candle costs 20 points.
 */
function scoreTimeInBase(rawZone: RawZone): number {
  return Math.max(0, 100 - (rawZone.baseCandles - 1) * 20);
}

/**
 * Pattern type: reversal patterns (DBR, RBD) are stronger than continuation (RBR, DBD).
 */
function scorePatternType(patternType: RawZone['patternType']): number {
  if (patternType === 'DBR' || patternType === 'RBD') return 100;
  return 70; // RBR, DBD
}

/**
 * Age decay: newer zones score higher. A zone at maxZoneAge candles old scores 0.
 */
function scoreAgeDecay(baseEndIndex: number, currentIndex: number, maxZoneAge: number): number {
  if (maxZoneAge <= 0) return 0;
  const age = currentIndex - baseEndIndex;
  return Math.max(0, 100 - (age / maxZoneAge) * 100);
}

/**
 * Move-in strength: larger move into the base = higher score.
 * 3 ATR move = 100.
 */
function scoreMoveIn(moveInSize: number, atr: number): number {
  if (atr <= 0) return 0;
  return Math.min(100, (moveInSize / atr) * 33);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Score a raw zone on all 8 factors, each 0-100.
 */
export function scoreZone(
  rawZone: RawZone,
  atr: number,
  currentIndex: number,
  _totalCandles: number,
  config: { weights: SDScoringWeights; maxZoneAge: number },
  testCount: number = 0,
): SDScoreBreakdown {
  return {
    moveOutStrength: scoreMoveOut(rawZone.moveOutSize, atr),
    freshness: scoreFreshness(rawZone, testCount),
    volumeImbalance: scoreVolumeImbalance(rawZone),
    zoneWidth: scoreZoneWidth(rawZone, atr),
    timeInBase: scoreTimeInBase(rawZone),
    patternType: scorePatternType(rawZone.patternType),
    ageDecay: scoreAgeDecay(rawZone.baseEndIndex, currentIndex, config.maxZoneAge),
    moveInStrength: scoreMoveIn(rawZone.moveInSize, atr),
  };
}

/**
 * Compute a weighted composite score from a breakdown and weights.
 * Result is 0-100.
 */
export function computeCompositeScore(
  breakdown: SDScoreBreakdown,
  weights: SDScoringWeights,
): number {
  const totalWeight =
    weights.moveOutStrength +
    weights.freshness +
    weights.volumeImbalance +
    weights.zoneWidth +
    weights.timeInBase +
    weights.patternType +
    weights.ageDecay +
    weights.moveInStrength;

  if (totalWeight <= 0) return 0;

  const raw =
    breakdown.moveOutStrength * weights.moveOutStrength +
    breakdown.freshness * weights.freshness +
    breakdown.volumeImbalance * weights.volumeImbalance +
    breakdown.zoneWidth * weights.zoneWidth +
    breakdown.timeInBase * weights.timeInBase +
    breakdown.patternType * weights.patternType +
    breakdown.ageDecay * weights.ageDecay +
    breakdown.moveInStrength * weights.moveInStrength;

  // Normalise so that the result is 0-100 even if weights don't sum to 1.
  return raw / totalWeight;
}
