import type { Horizon } from './candle.js';

export type SDPatternType = 'DBR' | 'RBD' | 'RBR' | 'DBD';
export type SDDirection = 'demand' | 'supply';
export type SDZoneState = 'fresh' | 'tested' | 'broken';

export interface SDZone {
  readonly id: string;
  readonly uic: number;
  readonly horizon: Horizon;
  readonly direction: SDDirection;
  readonly patternType: SDPatternType;
  readonly state: SDZoneState;
  readonly proximalLine: number; // closest to current price
  readonly distalLine: number; // furthest from current price
  readonly baseStartIndex: number;
  readonly baseEndIndex: number;
  readonly baseStartTime: number;
  readonly baseEndTime: number;
  readonly testCount: number;
  readonly score: number; // 0-100 composite score
  readonly scoreBreakdown: SDScoreBreakdown;
}

export interface SDScoreBreakdown {
  readonly moveOutStrength: number; // 0-100
  readonly freshness: number; // 0-100
  readonly volumeImbalance: number; // 0-100
  readonly zoneWidth: number; // 0-100 (narrower = better)
  readonly timeInBase: number; // 0-100 (shorter = better)
  readonly patternType: number; // 0-100
  readonly ageDecay: number; // 0-100
  readonly moveInStrength: number; // 0-100
}
