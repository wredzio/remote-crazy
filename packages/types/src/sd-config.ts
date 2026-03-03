export interface SDAlgorithmConfig {
  // Zone detection
  readonly minMoveOutATR: number; // min move-out distance in ATR multiples (default: 2.0)
  readonly minMoveInATR: number; // min move-in distance in ATR multiples (default: 1.0)
  readonly maxBaseCandles: number; // max candles in base (default: 6)
  readonly atrPeriod: number; // ATR calculation period (default: 14)
  readonly maxZoneWidthATR: number; // max zone width in ATR (default: 1.5)

  // Scoring weights (should sum to 1.0)
  readonly weights: SDScoringWeights;

  // Risk management
  readonly minRiskReward: number; // minimum R:R ratio (default: 2.0)
  readonly maxRiskPercent: number; // max risk per trade as % of account (default: 1.0)
  readonly takeProfitMode: 'fixed-rr' | 'next-zone' | 'swing';

  // Scanner-specific
  readonly proximityATR: number; // how close price must be to zone (default: 1.0)
  readonly scannerMinDailyVolume: number; // minimum daily volume filter
  readonly maxTestCount: number; // zones tested more than this are skipped (default: 2)
  readonly maxZoneAge: number; // max age in candles before zone decays (default: 200)
}

export interface SDScoringWeights {
  readonly moveOutStrength: number;
  readonly freshness: number;
  readonly volumeImbalance: number;
  readonly zoneWidth: number;
  readonly timeInBase: number;
  readonly patternType: number;
  readonly ageDecay: number;
  readonly moveInStrength: number;
}

export const DEFAULT_SD_CONFIG: SDAlgorithmConfig = {
  minMoveOutATR: 2.0,
  minMoveInATR: 1.0,
  maxBaseCandles: 6,
  atrPeriod: 14,
  maxZoneWidthATR: 1.5,
  weights: {
    moveOutStrength: 0.2,
    freshness: 0.15,
    volumeImbalance: 0.15,
    zoneWidth: 0.1,
    timeInBase: 0.1,
    patternType: 0.1,
    ageDecay: 0.1,
    moveInStrength: 0.1,
  },
  minRiskReward: 2.0,
  maxRiskPercent: 1.0,
  takeProfitMode: 'fixed-rr',
  proximityATR: 1.0,
  scannerMinDailyVolume: 100_000,
  maxTestCount: 2,
  maxZoneAge: 200,
};
