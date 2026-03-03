import { z } from 'zod';
import { DEFAULT_SD_CONFIG } from '@rc/types';

// ── SaxoBank ────────────────────────────────────────────────────────────────
export const saxoBankSchema = z.object({
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  redirectUri: z.string().url(),
  baseUrl: z.string().url(),
  authUrl: z.string().url(),
  tokenUrl: z.string().url(),
  wsUrl: z.string().min(1),
});

// ── Notion ──────────────────────────────────────────────────────────────────
export const notionSchema = z.object({
  token: z.string().min(1),
  databaseId: z.string().min(1),
});

// ── SD Scoring Weights ──────────────────────────────────────────────────────
export const sdScoringWeightsSchema = z.object({
  moveOutStrength: z.coerce.number().default(DEFAULT_SD_CONFIG.weights.moveOutStrength),
  freshness: z.coerce.number().default(DEFAULT_SD_CONFIG.weights.freshness),
  volumeImbalance: z.coerce.number().default(DEFAULT_SD_CONFIG.weights.volumeImbalance),
  zoneWidth: z.coerce.number().default(DEFAULT_SD_CONFIG.weights.zoneWidth),
  timeInBase: z.coerce.number().default(DEFAULT_SD_CONFIG.weights.timeInBase),
  patternType: z.coerce.number().default(DEFAULT_SD_CONFIG.weights.patternType),
  ageDecay: z.coerce.number().default(DEFAULT_SD_CONFIG.weights.ageDecay),
  moveInStrength: z.coerce.number().default(DEFAULT_SD_CONFIG.weights.moveInStrength),
});

// ── SD Algorithm ────────────────────────────────────────────────────────────
export const sdAlgorithmConfigSchema = z.object({
  minMoveOutATR: z.coerce.number().default(DEFAULT_SD_CONFIG.minMoveOutATR),
  minMoveInATR: z.coerce.number().default(DEFAULT_SD_CONFIG.minMoveInATR),
  maxBaseCandles: z.coerce.number().int().default(DEFAULT_SD_CONFIG.maxBaseCandles),
  atrPeriod: z.coerce.number().int().default(DEFAULT_SD_CONFIG.atrPeriod),
  maxZoneWidthATR: z.coerce.number().default(DEFAULT_SD_CONFIG.maxZoneWidthATR),
  weights: sdScoringWeightsSchema.default({}),
  minRiskReward: z.coerce.number().default(DEFAULT_SD_CONFIG.minRiskReward),
  maxRiskPercent: z.coerce.number().default(DEFAULT_SD_CONFIG.maxRiskPercent),
  takeProfitMode: z
    .enum(['fixed-rr', 'next-zone', 'swing'])
    .default(DEFAULT_SD_CONFIG.takeProfitMode),
  proximityATR: z.coerce.number().default(DEFAULT_SD_CONFIG.proximityATR),
  scannerMinDailyVolume: z.coerce
    .number()
    .int()
    .default(DEFAULT_SD_CONFIG.scannerMinDailyVolume),
  maxTestCount: z.coerce.number().int().default(DEFAULT_SD_CONFIG.maxTestCount),
  maxZoneAge: z.coerce.number().int().default(DEFAULT_SD_CONFIG.maxZoneAge),
});

// ── Scanner ─────────────────────────────────────────────────────────────────
export const scannerSchema = z.object({
  topN: z.coerce.number().int().positive().default(20),
  cronSchedule: z.string().default('0 6 * * 1-5'), // 06:00 CET weekdays
});

// ── Execution ───────────────────────────────────────────────────────────────
export const executionSchema = z.object({
  mode: z.enum(['auto', 'manual']).default('manual'),
  maxRiskPercent: z.coerce.number().positive().max(5).default(1),
  maxPositions: z.coerce.number().int().positive().default(5),
  notionPollingIntervalMs: z.coerce.number().int().positive().default(10_000),
});

// ── App (top-level) ─────────────────────────────────────────────────────────
export const appConfigSchema = z.object({
  logLevel: z
    .enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal'])
    .default('info'),
  saxoBank: saxoBankSchema,
  notion: notionSchema,
  sdAlgorithm: sdAlgorithmConfigSchema.default({}),
  scanner: scannerSchema.default({}),
  execution: executionSchema.default({}),
});

export type AppConfig = z.infer<typeof appConfigSchema>;
