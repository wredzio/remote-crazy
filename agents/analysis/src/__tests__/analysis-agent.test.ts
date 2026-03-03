import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AnalysisAgent } from '../analysis-agent.js';
import type {
  DataProvider,
  SDAlgorithmConfig,
  TypedEventBus,
  WatchlistItem,
  TradeScenario,
  CandleSeries,
  Candle,
  SDScoringWeights,
} from '@rc/types';
import type { SDAlgorithmFull } from '@rc/sd-algorithm';
import type { Logger } from '@rc/logger';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeCandle(close: number, index: number): Candle {
  return {
    time: Date.now() - (500 - index) * 86_400_000,
    open: close - 0.1,
    high: close + 0.3,
    low: close - 0.3,
    close,
    volume: 100_000,
  };
}

function makeSeries(uic: number, horizon: CandleSeries['horizon'], count: number): CandleSeries {
  const candles: Candle[] = [];
  for (let i = 0; i < count; i++) {
    candles.push(makeCandle(100 + i * 0.1, i));
  }
  return { uic, horizon, candles };
}

function makeWatchlistItem(overrides: Partial<WatchlistItem> = {}): WatchlistItem {
  return {
    uic: 1,
    symbol: 'EURUSD',
    score: 75,
    zoneCount: 3,
    closestZoneDistance: 0.5,
    ...overrides,
  };
}

function makeScenario(overrides: Partial<TradeScenario> = {}): TradeScenario {
  const now = Date.now();
  return {
    id: 'scenario-1',
    uic: 1,
    symbol: 'EURUSD',
    direction: 'long',
    entry: 1.1,
    stopLoss: 1.09,
    targets: [1.13],
    riskReward: 3.0,
    confidence: 80,
    status: 'pending',
    zones: ['zone-1'],
    analysis: {
      dailyBias: 'long',
      htfZoneAlignment: true,
      nestedZones: false,
      confluenceCount: 2,
      notes: 'DBR on 1H, 2 TF confluence.',
    },
    createdAt: now,
    expiresAt: now + 86_400_000,
    ...overrides,
  };
}

const weights: SDScoringWeights = {
  moveOutStrength: 0.2,
  freshness: 0.15,
  volumeImbalance: 0.15,
  zoneWidth: 0.1,
  timeInBase: 0.1,
  patternType: 0.1,
  ageDecay: 0.1,
  moveInStrength: 0.1,
};

const config: SDAlgorithmConfig = {
  minMoveOutATR: 1.5,
  minMoveInATR: 1.0,
  maxBaseCandles: 6,
  atrPeriod: 14,
  maxZoneWidthATR: 1.5,
  weights,
  minRiskReward: 2.0,
  maxRiskPercent: 1.0,
  takeProfitMode: 'fixed-rr',
  proximityATR: 1.0,
  scannerMinDailyVolume: 100_000,
  maxTestCount: 2,
  maxZoneAge: 200,
};

// ---------------------------------------------------------------------------
// Mock factories
// ---------------------------------------------------------------------------

function createMockLogger(): Logger {
  return {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
    fatal: vi.fn(),
    child: vi.fn(),
    level: 'info',
  } as unknown as Logger;
}

function createMockEventBus(): TypedEventBus & {
  emitCalls: Array<{ event: string; payload: unknown }>;
  handlers: Map<string, Array<(payload: unknown) => void | Promise<void>>>;
} {
  const handlers = new Map<string, Array<(payload: unknown) => void | Promise<void>>>();
  const emitCalls: Array<{ event: string; payload: unknown }> = [];

  return {
    emitCalls,
    handlers,
    emit: vi.fn((event: string, payload: unknown) => {
      emitCalls.push({ event, payload });
      const fns = handlers.get(event) ?? [];
      for (const fn of fns) {
        fn(payload);
      }
    }),
    on: vi.fn((event: string, handler: (payload: unknown) => void | Promise<void>) => {
      const fns = handlers.get(event) ?? [];
      fns.push(handler);
      handlers.set(event, fns);
    }),
    off: vi.fn(),
  };
}

function createMockDataProvider(): DataProvider & {
  getCandlesCalls: Array<{ uic: number; horizon: number; count: number }>;
} {
  const getCandlesCalls: Array<{ uic: number; horizon: number; count: number }> = [];

  return {
    getCandlesCalls,
    getCandles: vi.fn(async (uic: number, horizon: number, count: number) => {
      getCandlesCalls.push({ uic, horizon, count });
      return makeSeries(uic, horizon as CandleSeries['horizon'], count);
    }),
    getCandlesUpTo: vi.fn(async (uic: number, horizon: number, count: number) => {
      return makeSeries(uic, horizon as CandleSeries['horizon'], count);
    }),
    getInstruments: vi.fn(async () => []),
  };
}

function createMockSDAlgorithm(scenarios: TradeScenario[] = []): SDAlgorithmFull & {
  analyzeCalls: Array<{
    daily: CandleSeries;
    fourHour: CandleSeries;
    oneHour: CandleSeries;
    config: SDAlgorithmConfig;
  }>;
} {
  const analyzeCalls: Array<{
    daily: CandleSeries;
    fourHour: CandleSeries;
    oneHour: CandleSeries;
    config: SDAlgorithmConfig;
  }> = [];

  return {
    analyzeCalls,
    analyze: vi.fn(
      (daily: CandleSeries, fourHour: CandleSeries, oneHour: CandleSeries, cfg: SDAlgorithmConfig) => {
        analyzeCalls.push({ daily, fourHour, oneHour, config: cfg });
        return scenarios;
      },
    ),
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('AnalysisAgent', () => {
  let dataProvider: ReturnType<typeof createMockDataProvider>;
  let sdAlgorithm: ReturnType<typeof createMockSDAlgorithm>;
  let eventBus: ReturnType<typeof createMockEventBus>;
  let logger: Logger;

  beforeEach(() => {
    dataProvider = createMockDataProvider();
    sdAlgorithm = createMockSDAlgorithm();
    eventBus = createMockEventBus();
    logger = createMockLogger();
  });

  describe('analyzeWatchlist', () => {
    it('fetches candles for D/4H/1H for each watchlist item', async () => {
      const items = [
        makeWatchlistItem({ uic: 10, symbol: 'EURUSD' }),
        makeWatchlistItem({ uic: 20, symbol: 'GBPUSD' }),
      ];

      const agent = new AnalysisAgent(dataProvider, sdAlgorithm, config, eventBus, logger);
      await agent.analyzeWatchlist(items);

      // Each item triggers 3 candle fetches: D(1440), 4H(240), 1H(60)
      expect(dataProvider.getCandlesCalls).toHaveLength(6);

      // Verify calls for the first item
      expect(dataProvider.getCandlesCalls[0]).toEqual({ uic: 10, horizon: 1440, count: 300 });
      expect(dataProvider.getCandlesCalls[1]).toEqual({ uic: 10, horizon: 240, count: 500 });
      expect(dataProvider.getCandlesCalls[2]).toEqual({ uic: 10, horizon: 60, count: 500 });

      // Verify calls for the second item
      expect(dataProvider.getCandlesCalls[3]).toEqual({ uic: 20, horizon: 1440, count: 300 });
      expect(dataProvider.getCandlesCalls[4]).toEqual({ uic: 20, horizon: 240, count: 500 });
      expect(dataProvider.getCandlesCalls[5]).toEqual({ uic: 20, horizon: 60, count: 500 });
    });

    it('runs full S&D analysis for each instrument', async () => {
      const items = [
        makeWatchlistItem({ uic: 10 }),
        makeWatchlistItem({ uic: 20 }),
      ];

      const agent = new AnalysisAgent(dataProvider, sdAlgorithm, config, eventBus, logger);
      await agent.analyzeWatchlist(items);

      // analyze() should be called once per item
      expect(sdAlgorithm.analyzeCalls).toHaveLength(2);

      // Verify the config is passed through
      expect(sdAlgorithm.analyzeCalls[0]!.config).toBe(config);
      expect(sdAlgorithm.analyzeCalls[1]!.config).toBe(config);

      // Verify the correct candle series are passed
      expect(sdAlgorithm.analyzeCalls[0]!.daily.horizon).toBe(1440);
      expect(sdAlgorithm.analyzeCalls[0]!.fourHour.horizon).toBe(240);
      expect(sdAlgorithm.analyzeCalls[0]!.oneHour.horizon).toBe(60);
    });

    it('sorts scenarios by confidence descending', async () => {
      const s1 = makeScenario({ id: 's1', confidence: 50 });
      const s2 = makeScenario({ id: 's2', confidence: 90 });
      const s3 = makeScenario({ id: 's3', confidence: 70 });

      // Return different scenarios for two items
      let callCount = 0;
      sdAlgorithm.analyze = vi.fn(() => {
        callCount++;
        if (callCount === 1) return [s1, s3];
        return [s2];
      });

      const items = [
        makeWatchlistItem({ uic: 10 }),
        makeWatchlistItem({ uic: 20 }),
      ];

      const agent = new AnalysisAgent(dataProvider, sdAlgorithm, config, eventBus, logger);
      const result = await agent.analyzeWatchlist(items);

      expect(result).toHaveLength(3);
      expect(result[0]!.confidence).toBe(90);
      expect(result[1]!.confidence).toBe(70);
      expect(result[2]!.confidence).toBe(50);
    });

    it('emits scenarios:ready event', async () => {
      const s1 = makeScenario({ id: 's1', confidence: 80 });
      sdAlgorithm.analyze = vi.fn(() => [s1]);

      const items = [makeWatchlistItem()];

      const agent = new AnalysisAgent(dataProvider, sdAlgorithm, config, eventBus, logger);
      await agent.analyzeWatchlist(items);

      expect(eventBus.emitCalls).toHaveLength(1);
      expect(eventBus.emitCalls[0]!.event).toBe('scenarios:ready');

      const payload = eventBus.emitCalls[0]!.payload as {
        scenarios: readonly TradeScenario[];
        timestamp: number;
      };
      expect(payload.scenarios).toHaveLength(1);
      expect(payload.scenarios[0]!.id).toBe('s1');
      expect(payload.timestamp).toBeGreaterThan(0);
    });

    it('handles individual instrument failures gracefully', async () => {
      const s1 = makeScenario({ id: 's1', confidence: 80, uic: 20 });

      let callCount = 0;
      dataProvider.getCandles = vi.fn(async (uic: number, horizon: number, count: number) => {
        callCount++;
        // Fail the first instrument's daily candle fetch
        if (uic === 10 && horizon === 1440) {
          throw new Error('Network error');
        }
        return makeSeries(uic, horizon as CandleSeries['horizon'], count);
      });

      sdAlgorithm.analyze = vi.fn(() => [s1]);

      const items = [
        makeWatchlistItem({ uic: 10, symbol: 'EURUSD' }),
        makeWatchlistItem({ uic: 20, symbol: 'GBPUSD' }),
      ];

      const agent = new AnalysisAgent(dataProvider, sdAlgorithm, config, eventBus, logger);
      const result = await agent.analyzeWatchlist(items);

      // First item fails, but second item succeeds
      expect(result).toHaveLength(1);
      expect(result[0]!.id).toBe('s1');

      // Error should be logged
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ symbol: 'EURUSD' }),
        'Failed to analyze instrument',
      );

      // scenarios:ready should still be emitted with the successful scenarios
      expect(eventBus.emitCalls).toHaveLength(1);
      expect(eventBus.emitCalls[0]!.event).toBe('scenarios:ready');
    });

    it('returns empty array when no items are provided', async () => {
      const agent = new AnalysisAgent(dataProvider, sdAlgorithm, config, eventBus, logger);
      const result = await agent.analyzeWatchlist([]);

      expect(result).toEqual([]);
      expect(dataProvider.getCandlesCalls).toHaveLength(0);
      expect(sdAlgorithm.analyzeCalls).toHaveLength(0);

      // Should still emit scenarios:ready with empty array
      expect(eventBus.emitCalls).toHaveLength(1);
      const payload = eventBus.emitCalls[0]!.payload as {
        scenarios: readonly TradeScenario[];
        timestamp: number;
      };
      expect(payload.scenarios).toEqual([]);
    });

    it('logs analysis start, per-instrument progress, and completion', async () => {
      sdAlgorithm.analyze = vi.fn(() => [makeScenario()]);

      const items = [makeWatchlistItem({ uic: 10, symbol: 'EURUSD' })];

      const agent = new AnalysisAgent(dataProvider, sdAlgorithm, config, eventBus, logger);
      await agent.analyzeWatchlist(items);

      // Start log
      expect(logger.info).toHaveBeenCalledWith(
        { count: 1 },
        'Analysis agent started',
      );

      // Per-instrument log
      expect(logger.info).toHaveBeenCalledWith(
        { symbol: 'EURUSD', scenarios: 1 },
        'Instrument analyzed',
      );

      // Completion log
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({
          analyzed: 1,
          scenarios: 1,
        }),
        'Analysis completed',
      );
    });
  });

  describe('listen', () => {
    it('registers handler on event bus for watchlist:ready', () => {
      const agent = new AnalysisAgent(dataProvider, sdAlgorithm, config, eventBus, logger);
      agent.listen();

      expect(eventBus.on).toHaveBeenCalledWith('watchlist:ready', expect.any(Function));
    });

    it('logs that it is listening', () => {
      const agent = new AnalysisAgent(dataProvider, sdAlgorithm, config, eventBus, logger);
      agent.listen();

      expect(logger.info).toHaveBeenCalledWith(
        'Analysis agent listening for watchlist:ready events',
      );
    });

    it('analyzes watchlist when watchlist:ready event is emitted', async () => {
      const s1 = makeScenario({ id: 's1', confidence: 85 });
      sdAlgorithm.analyze = vi.fn(() => [s1]);

      const agent = new AnalysisAgent(dataProvider, sdAlgorithm, config, eventBus, logger);
      agent.listen();

      const items = [makeWatchlistItem({ uic: 10, symbol: 'EURUSD' })];

      // Simulate the event emission - call the registered handler directly
      const registeredHandler = eventBus.handlers.get('watchlist:ready')![0]!;
      await registeredHandler({ items, timestamp: Date.now() });

      // The analysis should have run
      expect(dataProvider.getCandles).toHaveBeenCalled();
      expect(sdAlgorithm.analyze).toHaveBeenCalled();

      // scenarios:ready should be emitted
      expect(eventBus.emitCalls).toHaveLength(1);
      expect(eventBus.emitCalls[0]!.event).toBe('scenarios:ready');
    });
  });
});
