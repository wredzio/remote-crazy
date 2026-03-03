import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { DEFAULT_SD_CONFIG } from '@rc/types';
import { appConfigSchema } from '../schemas.js';

/** Minimal valid env-like input for the schema (required fields only). */
function validRawConfig() {
  return {
    saxoBank: {
      clientId: 'test-client-id',
      clientSecret: 'test-client-secret',
      redirectUri: 'https://localhost/callback',
      baseUrl: 'https://gateway.saxobank.com',
      authUrl: 'https://auth.saxobank.com/authorize',
      tokenUrl: 'https://auth.saxobank.com/token',
      wsUrl: 'wss://streaming.saxobank.com',
    },
    notion: {
      token: 'ntn_test_token',
      databaseId: 'abc123',
    },
  };
}

describe('appConfigSchema', () => {
  // ── Happy path ──────────────────────────────────────────────────────────
  it('parses valid input and applies defaults', () => {
    const result = appConfigSchema.parse(validRawConfig());

    expect(result.logLevel).toBe('info');
    expect(result.saxoBank.clientId).toBe('test-client-id');
    expect(result.notion.token).toBe('ntn_test_token');
    expect(result.scanner.topN).toBe(20);
    expect(result.scanner.cronSchedule).toBe('0 6 * * 1-5');
    expect(result.execution.mode).toBe('manual');
    expect(result.execution.maxRiskPercent).toBe(1);
    expect(result.execution.maxPositions).toBe(5);
    expect(result.execution.notionPollingIntervalMs).toBe(10_000);
  });

  // ── Missing required fields ─────────────────────────────────────────────
  it('throws when SAXO_CLIENT_ID is missing', () => {
    const raw = validRawConfig();
    // @ts-expect-error intentionally deleting required field
    delete raw.saxoBank.clientId;

    expect(() => appConfigSchema.parse(raw)).toThrow();
  });

  it('throws when SAXO_CLIENT_SECRET is missing', () => {
    const raw = validRawConfig();
    // @ts-expect-error intentionally deleting required field
    delete raw.saxoBank.clientSecret;

    expect(() => appConfigSchema.parse(raw)).toThrow();
  });

  it('throws when NOTION_TOKEN is missing', () => {
    const raw = validRawConfig();
    // @ts-expect-error intentionally deleting required field
    delete raw.notion.token;

    expect(() => appConfigSchema.parse(raw)).toThrow();
  });

  it('throws when NOTION_DATABASE_ID is missing', () => {
    const raw = validRawConfig();
    // @ts-expect-error intentionally deleting required field
    delete raw.notion.databaseId;

    expect(() => appConfigSchema.parse(raw)).toThrow();
  });

  it('throws when redirectUri is not a valid URL', () => {
    const raw = validRawConfig();
    raw.saxoBank.redirectUri = 'not-a-url';

    expect(() => appConfigSchema.parse(raw)).toThrow();
  });

  // ── Default values ──────────────────────────────────────────────────────
  it('applies default logLevel of "info"', () => {
    const result = appConfigSchema.parse(validRawConfig());
    expect(result.logLevel).toBe('info');
  });

  it('allows overriding logLevel', () => {
    const result = appConfigSchema.parse({
      ...validRawConfig(),
      logLevel: 'debug',
    });
    expect(result.logLevel).toBe('debug');
  });

  it('applies default execution mode of "manual"', () => {
    const result = appConfigSchema.parse(validRawConfig());
    expect(result.execution.mode).toBe('manual');
  });

  it('allows overriding execution mode to "auto"', () => {
    const result = appConfigSchema.parse({
      ...validRawConfig(),
      execution: { mode: 'auto' },
    });
    expect(result.execution.mode).toBe('auto');
  });

  // ── SD config defaults match DEFAULT_SD_CONFIG ──────────────────────────
  it('SD algorithm defaults match DEFAULT_SD_CONFIG', () => {
    const result = appConfigSchema.parse(validRawConfig());
    const sd = result.sdAlgorithm;

    expect(sd.minMoveOutATR).toBe(DEFAULT_SD_CONFIG.minMoveOutATR);
    expect(sd.minMoveInATR).toBe(DEFAULT_SD_CONFIG.minMoveInATR);
    expect(sd.maxBaseCandles).toBe(DEFAULT_SD_CONFIG.maxBaseCandles);
    expect(sd.atrPeriod).toBe(DEFAULT_SD_CONFIG.atrPeriod);
    expect(sd.maxZoneWidthATR).toBe(DEFAULT_SD_CONFIG.maxZoneWidthATR);
    expect(sd.minRiskReward).toBe(DEFAULT_SD_CONFIG.minRiskReward);
    expect(sd.maxRiskPercent).toBe(DEFAULT_SD_CONFIG.maxRiskPercent);
    expect(sd.takeProfitMode).toBe(DEFAULT_SD_CONFIG.takeProfitMode);
    expect(sd.proximityATR).toBe(DEFAULT_SD_CONFIG.proximityATR);
    expect(sd.scannerMinDailyVolume).toBe(DEFAULT_SD_CONFIG.scannerMinDailyVolume);
    expect(sd.maxTestCount).toBe(DEFAULT_SD_CONFIG.maxTestCount);
    expect(sd.maxZoneAge).toBe(DEFAULT_SD_CONFIG.maxZoneAge);
  });

  it('SD scoring weights defaults match DEFAULT_SD_CONFIG.weights', () => {
    const result = appConfigSchema.parse(validRawConfig());
    const w = result.sdAlgorithm.weights;
    const dw = DEFAULT_SD_CONFIG.weights;

    expect(w.moveOutStrength).toBe(dw.moveOutStrength);
    expect(w.freshness).toBe(dw.freshness);
    expect(w.volumeImbalance).toBe(dw.volumeImbalance);
    expect(w.zoneWidth).toBe(dw.zoneWidth);
    expect(w.timeInBase).toBe(dw.timeInBase);
    expect(w.patternType).toBe(dw.patternType);
    expect(w.ageDecay).toBe(dw.ageDecay);
    expect(w.moveInStrength).toBe(dw.moveInStrength);
  });

  it('allows overriding individual SD config fields', () => {
    const result = appConfigSchema.parse({
      ...validRawConfig(),
      sdAlgorithm: {
        atrPeriod: '20',
        takeProfitMode: 'next-zone',
      },
    });

    expect(result.sdAlgorithm.atrPeriod).toBe(20);
    expect(result.sdAlgorithm.takeProfitMode).toBe('next-zone');
    // Non-overridden fields keep defaults
    expect(result.sdAlgorithm.minMoveOutATR).toBe(DEFAULT_SD_CONFIG.minMoveOutATR);
  });

  // ── Coercion ────────────────────────────────────────────────────────────
  it('coerces string numbers from env vars', () => {
    const result = appConfigSchema.parse({
      ...validRawConfig(),
      scanner: { topN: '10' },
      execution: { maxPositions: '3', maxRiskPercent: '2.5' },
    });

    expect(result.scanner.topN).toBe(10);
    expect(result.execution.maxPositions).toBe(3);
    expect(result.execution.maxRiskPercent).toBe(2.5);
  });
});

describe('loadConfig (via process.env)', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    // Set all required env vars
    process.env.SAXO_CLIENT_ID = 'env-client-id';
    process.env.SAXO_CLIENT_SECRET = 'env-client-secret';
    process.env.SAXO_REDIRECT_URI = 'https://localhost/callback';
    process.env.SAXO_BASE_URL = 'https://gateway.saxobank.com';
    process.env.SAXO_AUTH_URL = 'https://auth.saxobank.com/authorize';
    process.env.SAXO_TOKEN_URL = 'https://auth.saxobank.com/token';
    process.env.SAXO_WS_URL = 'wss://streaming.saxobank.com';
    process.env.NOTION_TOKEN = 'env-notion-token';
    process.env.NOTION_DATABASE_ID = 'env-db-id';
  });

  afterEach(() => {
    process.env = { ...savedEnv };
  });

  it('loadConfig succeeds with valid env vars', async () => {
    // Dynamic import so the module picks up the env vars we just set
    const { loadConfig } = await import('../loader.js');
    const config = loadConfig();

    expect(config.saxoBank.clientId).toBe('env-client-id');
    expect(config.notion.token).toBe('env-notion-token');
    expect(config.logLevel).toBe('info');
    expect(config.sdAlgorithm.atrPeriod).toBe(DEFAULT_SD_CONFIG.atrPeriod);
  });

  it('loadConfig throws when required env var is missing', async () => {
    delete process.env.SAXO_CLIENT_ID;

    const { loadConfig } = await import('../loader.js');
    expect(() => loadConfig()).toThrow();
  });
});
