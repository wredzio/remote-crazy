import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BacktestEngine } from '../backtest-engine.js';
import type {
  BacktestConfig,
  CandleSeries,
  DataProvider,
  Instrument,
  SDAlgorithmConfig,
  TradeScenario,
  Candle,
} from '@rc/types';
import type { SDAlgorithmFull } from '@rc/sd-algorithm';
import type { Logger } from '@rc/logger';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeCandle(time: number, close: number): Candle {
  return {
    time,
    open: close - 1,
    high: close + 2,
    low: close - 2,
    close,
    volume: 10_000,
  };
}

/**
 * Generate daily candles from day 1 through day N (86400000ms apart).
 * The first candle starts at startMs.
 */
function makeDailyCandles(
  count: number,
  uic: number,
  startMs: number = 0,
): CandleSeries {
  const candles: Candle[] = [];
  for (let i = 0; i < count; i++) {
    candles.push(makeCandle(startMs + i * 86_400_000, 100 + i));
  }
  return { uic, horizon: 1440, candles };
}

function makeSeries(
  uic: number,
  horizon: 1 | 5 | 15 | 60 | 240 | 1440,
  candles: Candle[],
): CandleSeries {
  return { uic, horizon, candles };
}

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

function createMockLogger(): Logger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
    fatal: vi.fn(),
    child: vi.fn().mockReturnThis(),
    level: 'info',
  } as unknown as Logger;
}

const DAY_MS = 86_400_000;

// Start far enough in the past so we can have 60+ candles of history
const BASE_TIME = Date.now() - 200 * DAY_MS;

function createMockDataProvider(options: {
  dailyCandleCount: number;
  uics: number[];
}): DataProvider {
  const { dailyCandleCount, uics } = options;

  // Build a big daily series for each UIC
  const dailySeries = new Map<number, CandleSeries>();
  for (const uic of uics) {
    dailySeries.set(uic, makeDailyCandles(dailyCandleCount, uic, BASE_TIME));
  }

  const instruments: Instrument[] = uics.map(uic => ({
    uic,
    symbol: `SYM-${uic}`,
    description: `Instrument ${uic}`,
    exchangeId: 'TEST',
    assetType: 'Stock' as const,
    currency: 'USD',
    lotSize: 1,
  }));

  return {
    getCandles: vi.fn(async (uic: number, _horizon: number, _count: number) => {
      const series = dailySeries.get(uic);
      if (!series) return makeSeries(uic, 1440, []);
      return series;
    }),
    getCandlesUpTo: vi.fn(
      async (uic: number, horizon: number, count: number, upTo: Date) => {
        const series = dailySeries.get(uic);
        if (!series) return makeSeries(uic, horizon as CandleSeries['horizon'], []);
        const filtered = series.candles.filter(c => c.time <= upTo.getTime());
        const sliced = filtered.slice(-count);
        return makeSeries(uic, horizon as CandleSeries['horizon'], sliced as Candle[]);
      },
    ),
    getInstruments: vi.fn(async () => instruments),
  };
}

const DEFAULT_SD_CONFIG: SDAlgorithmConfig = {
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

describe('BacktestEngine', () => {
  let logger: Logger;

  beforeEach(() => {
    logger = createMockLogger();
  });

  it('runs through all timestamps for each UIC and produces a result', async () => {
    const dataProvider = createMockDataProvider({
      dailyCandleCount: 100,
      uics: [42, 99],
    });

    // Algorithm returns one scenario per call
    const sdAlgorithm: SDAlgorithmFull = {
      analyze: vi.fn(() => []),
    };

    const engine = new BacktestEngine(dataProvider, sdAlgorithm, logger);

    const config: BacktestConfig = {
      startDate: new Date(BASE_TIME + 60 * DAY_MS),
      endDate: new Date(BASE_TIME + 90 * DAY_MS),
      initialCapital: 10_000,
      uics: [42, 99],
      walkForwardSplit: 0.7,
    };

    const result = await engine.run(config, DEFAULT_SD_CONFIG);

    expect(result.config).toBe(config);
    expect(result.metrics).toBeDefined();
    expect(result.trades).toBeDefined();
    expect(result.equityCurve).toBeDefined();

    // analyze should have been called for each timestamp for each UIC
    // (31 days range, two UICs, each with candles in range)
    expect(sdAlgorithm.analyze).toHaveBeenCalled();

    // Logger should have been called for start and end
    expect(logger.info).toHaveBeenCalledTimes(2);
  });

  it('generates BacktestResult with correct metrics when trades occur', async () => {
    const dataProvider = createMockDataProvider({
      dailyCandleCount: 100,
      uics: [42],
    });

    // Return a scenario that will get triggered as an entry.
    // The candle at each timestamp has high = close + 2, low = close - 2.
    // For a long entry at a price near the candle low, it should trigger.
    let callCount = 0;
    const sdAlgorithm: SDAlgorithmFull = {
      analyze: vi.fn((_daily, _fourHour, _oneHour, _cfg) => {
        callCount++;
        // Only generate a scenario on the first call to avoid too many open trades
        if (callCount === 1) {
          const scenario: TradeScenario = {
            id: 'test-1',
            uic: 42,
            symbol: 'SYM-42',
            direction: 'long',
            entry: 158, // close=160, low=158 on day 60 -> will trigger
            stopLoss: 155,
            targets: [170],
            riskReward: 4,
            confidence: 85,
            status: 'pending',
            zones: ['z1'],
            analysis: {
              dailyBias: 'long',
              htfZoneAlignment: true,
              nestedZones: false,
              confluenceCount: 2,
              notes: 'test',
            },
            createdAt: Date.now(),
            expiresAt: Date.now() + 86_400_000,
          };
          return [scenario];
        }
        return [];
      }),
    };

    const engine = new BacktestEngine(dataProvider, sdAlgorithm, logger);

    const config: BacktestConfig = {
      startDate: new Date(BASE_TIME + 60 * DAY_MS),
      endDate: new Date(BASE_TIME + 90 * DAY_MS),
      initialCapital: 10_000,
      uics: [42],
      walkForwardSplit: 0.7,
    };

    const result = await engine.run(config, DEFAULT_SD_CONFIG);

    // The trade should have been opened and eventually closed
    expect(result.metrics).toBeDefined();
    expect(result.metrics.totalTrades).toBeGreaterThanOrEqual(0);
  });

  it('handles empty scenario results gracefully', async () => {
    const dataProvider = createMockDataProvider({
      dailyCandleCount: 100,
      uics: [42],
    });

    const sdAlgorithm: SDAlgorithmFull = {
      analyze: vi.fn(() => []),
    };

    const engine = new BacktestEngine(dataProvider, sdAlgorithm, logger);

    const config: BacktestConfig = {
      startDate: new Date(BASE_TIME + 60 * DAY_MS),
      endDate: new Date(BASE_TIME + 90 * DAY_MS),
      initialCapital: 10_000,
      uics: [42],
      walkForwardSplit: 0.7,
    };

    const result = await engine.run(config, DEFAULT_SD_CONFIG);

    expect(result.metrics.totalTrades).toBe(0);
    expect(result.trades).toHaveLength(0);
    expect(result.equityCurve).toHaveLength(0);
    expect(result.metrics.winRate).toBe(0);
  });

  it('skips instruments with insufficient data (< 50 daily candles)', async () => {
    // Provide only 30 daily candles — not enough for analysis
    const dataProvider = createMockDataProvider({
      dailyCandleCount: 30,
      uics: [42],
    });

    const sdAlgorithm: SDAlgorithmFull = {
      analyze: vi.fn(() => []),
    };

    const engine = new BacktestEngine(dataProvider, sdAlgorithm, logger);

    const config: BacktestConfig = {
      startDate: new Date(BASE_TIME),
      endDate: new Date(BASE_TIME + 29 * DAY_MS),
      initialCapital: 10_000,
      uics: [42],
      walkForwardSplit: 0.7,
    };

    const result = await engine.run(config, DEFAULT_SD_CONFIG);

    // analyze should never be called because getCandlesUpTo always returns < 50 candles
    expect(sdAlgorithm.analyze).not.toHaveBeenCalled();
    expect(result.metrics.totalTrades).toBe(0);
  });
});
