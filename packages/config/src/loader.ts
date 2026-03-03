import 'dotenv/config';
import { appConfigSchema, type AppConfig } from './schemas.js';

/**
 * Reads environment variables, maps them into the raw config shape,
 * validates with Zod, and returns the typed AppConfig.
 *
 * Required env vars (no defaults):
 *   SAXO_CLIENT_ID, SAXO_CLIENT_SECRET, SAXO_REDIRECT_URI,
 *   SAXO_BASE_URL, SAXO_AUTH_URL, SAXO_TOKEN_URL, SAXO_WS_URL,
 *   NOTION_TOKEN, NOTION_DATABASE_ID
 *
 * Optional env vars (have defaults via Zod):
 *   LOG_LEVEL, EXECUTION_MODE, MAX_RISK_PERCENT, MAX_POSITIONS,
 *   NOTION_POLLING_INTERVAL_MS, SCANNER_TOP_N, CRON_SCHEDULE,
 *   SD_MIN_MOVE_OUT_ATR, SD_MIN_MOVE_IN_ATR, SD_MAX_BASE_CANDLES,
 *   SD_ATR_PERIOD, SD_MAX_ZONE_WIDTH_ATR, SD_MIN_RISK_REWARD,
 *   SD_MAX_RISK_PERCENT, SD_TAKE_PROFIT_MODE, SD_PROXIMITY_ATR,
 *   SD_SCANNER_MIN_DAILY_VOLUME, SD_MAX_TEST_COUNT, SD_MAX_ZONE_AGE,
 *   SD_WEIGHT_MOVE_OUT_STRENGTH, SD_WEIGHT_FRESHNESS,
 *   SD_WEIGHT_VOLUME_IMBALANCE, SD_WEIGHT_ZONE_WIDTH,
 *   SD_WEIGHT_TIME_IN_BASE, SD_WEIGHT_PATTERN_TYPE,
 *   SD_WEIGHT_AGE_DECAY, SD_WEIGHT_MOVE_IN_STRENGTH
 */
export function loadConfig(): AppConfig {
  const env = process.env;

  const raw = {
    logLevel: env.LOG_LEVEL,

    saxoBank: {
      clientId: env.SAXO_CLIENT_ID,
      clientSecret: env.SAXO_CLIENT_SECRET,
      redirectUri: env.SAXO_REDIRECT_URI,
      baseUrl: env.SAXO_BASE_URL,
      authUrl: env.SAXO_AUTH_URL,
      tokenUrl: env.SAXO_TOKEN_URL,
      wsUrl: env.SAXO_WS_URL,
    },

    notion: {
      token: env.NOTION_TOKEN,
      databaseId: env.NOTION_DATABASE_ID,
    },

    sdAlgorithm: {
      minMoveOutATR: env.SD_MIN_MOVE_OUT_ATR,
      minMoveInATR: env.SD_MIN_MOVE_IN_ATR,
      maxBaseCandles: env.SD_MAX_BASE_CANDLES,
      atrPeriod: env.SD_ATR_PERIOD,
      maxZoneWidthATR: env.SD_MAX_ZONE_WIDTH_ATR,
      weights: {
        moveOutStrength: env.SD_WEIGHT_MOVE_OUT_STRENGTH,
        freshness: env.SD_WEIGHT_FRESHNESS,
        volumeImbalance: env.SD_WEIGHT_VOLUME_IMBALANCE,
        zoneWidth: env.SD_WEIGHT_ZONE_WIDTH,
        timeInBase: env.SD_WEIGHT_TIME_IN_BASE,
        patternType: env.SD_WEIGHT_PATTERN_TYPE,
        ageDecay: env.SD_WEIGHT_AGE_DECAY,
        moveInStrength: env.SD_WEIGHT_MOVE_IN_STRENGTH,
      },
      minRiskReward: env.SD_MIN_RISK_REWARD,
      maxRiskPercent: env.SD_MAX_RISK_PERCENT,
      takeProfitMode: env.SD_TAKE_PROFIT_MODE,
      proximityATR: env.SD_PROXIMITY_ATR,
      scannerMinDailyVolume: env.SD_SCANNER_MIN_DAILY_VOLUME,
      maxTestCount: env.SD_MAX_TEST_COUNT,
      maxZoneAge: env.SD_MAX_ZONE_AGE,
    },

    scanner: {
      topN: env.SCANNER_TOP_N,
      cronSchedule: env.CRON_SCHEDULE,
    },

    execution: {
      mode: env.EXECUTION_MODE,
      maxRiskPercent: env.MAX_RISK_PERCENT,
      maxPositions: env.MAX_POSITIONS,
      notionPollingIntervalMs: env.NOTION_POLLING_INTERVAL_MS,
    },
  };

  return appConfigSchema.parse(raw);
}
