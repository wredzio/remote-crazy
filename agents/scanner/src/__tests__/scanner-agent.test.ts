import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ScannerAgent } from '../scanner-agent.js';
import type { ScannerConfig } from '../scanner-agent.js';
import type {
  DataProvider,
  Instrument,
  Candle,
  CandleSeries,
  SDAlgorithmConfig,
  SDZone,
  SDScoreBreakdown,
  TypedEventBus,
  WatchlistItem,
  EventMap,
  EventName,
  EventPayload,
} from '@rc/types';
import type { SDAlgorithmLight } from '@rc/sd-algorithm';
import type { Logger } from '@rc/logger';

// ---------------------------------------------------------------------------
// Mock helpers
// ---------------------------------------------------------------------------

function makeCandle(close: number, index: number, spread: number = 0.3): Candle {
  return {
    time: Date.now() - (500 - index) * 86_400_000,
    open: close - 0.1,
    high: close + spread,
    low: close - spread,
    close,
    volume: 100_000,
  };
}

function makeCandleSeries(prices: number[], uic: number): CandleSeries {
  return {
    uic,
    horizon: 1440,
    candles: prices.map((p, i) => makeCandle(p, i)),
  };
}

function makeInstrument(uic: number, symbol: string): Instrument {
  return {
    uic,
    symbol,
    description: `${symbol} description`,
    exchangeId: 'GPW',
    assetType: 'Stock',
    currency: 'PLN',
    lotSize: 1,
  };
}

const defaultBreakdown: SDScoreBreakdown = {
  moveOutStrength: 70,
  freshness: 80,
  volumeImbalance: 60,
  zoneWidth: 75,
  timeInBase: 65,
  patternType: 80,
  ageDecay: 90,
  moveInStrength: 55,
};

function makeZone(overrides: Partial<SDZone> = {}): SDZone {
  return {
    id: 'zone-1',
    uic: 1,
    horizon: 1440,
    direction: 'demand',
    patternType: 'DBR',
    state: 'fresh',
    proximalLine: 95,
    distalLine: 90,
    baseStartIndex: 18,
    baseEndIndex: 19,
    baseStartTime: Date.now() - 100 * 86_400_000,
    baseEndTime: Date.now() - 99 * 86_400_000,
    testCount: 0,
    score: 72,
    scoreBreakdown: defaultBreakdown,
    ...overrides,
  };
}

// Generates a stable price series with enough candles (60+)
function makeStablePrices(length: number, basePrice: number): number[] {
  return Array.from({ length }, (_, i) => basePrice + (i % 2 === 0 ? 0.5 : -0.5));
}

// ---------------------------------------------------------------------------
// Mock factories
// ---------------------------------------------------------------------------

function createMockDataProvider(
  instruments: readonly Instrument[],
  candleMap: Map<number, CandleSeries>,
): DataProvider {
  return {
    getInstruments: vi.fn(async () => instruments),
    getCandles: vi.fn(async (uic: number) => {
      const series = candleMap.get(uic);
      if (!series) {
        throw new Error(`No candle data for uic ${uic}`);
      }
      return series;
    }),
    getCandlesUpTo: vi.fn(async () => {
      throw new Error('Not implemented in mock');
    }),
  };
}

function createMockSDAlgorithm(
  zoneMap: Map<number, SDZone[]>,
): SDAlgorithmLight {
  return {
    scan: vi.fn((candles: CandleSeries) => {
      return zoneMap.get(candles.uic) ?? [];
    }),
  };
}

interface RecordedEvent {
  event: string;
  payload: unknown;
}

function createMockEventBus(): TypedEventBus & { recorded: RecordedEvent[] } {
  const recorded: RecordedEvent[] = [];
  return {
    recorded,
    emit: vi.fn(<E extends EventName>(event: E, payload: EventPayload<E>) => {
      recorded.push({ event, payload });
    }),
    on: vi.fn(),
    off: vi.fn(),
  };
}

function createMockLogger(): Logger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
    fatal: vi.fn(),
    child: vi.fn(() => createMockLogger()),
    level: 'info',
  } as unknown as Logger;
}

const sdConfig: SDAlgorithmConfig = {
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

const scannerConfig: ScannerConfig = {
  topN: 3,
  minDailyVolume: 100_000,
  proximityATR: 1.0,
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('ScannerAgent', () => {
  let eventBus: ReturnType<typeof createMockEventBus>;
  let logger: Logger;

  beforeEach(() => {
    eventBus = createMockEventBus();
    logger = createMockLogger();
  });

  it('scans all instruments and produces a watchlist', async () => {
    const instruments = [
      makeInstrument(1, 'PKO'),
      makeInstrument(2, 'CDR'),
    ];

    const candleMap = new Map<number, CandleSeries>([
      [1, makeCandleSeries(makeStablePrices(60, 100), 1)],
      [2, makeCandleSeries(makeStablePrices(60, 200), 2)],
    ]);

    const zoneMap = new Map<number, SDZone[]>([
      [1, [makeZone({ uic: 1, score: 80, proximalLine: 99 })]],
      [2, [makeZone({ uic: 2, score: 65, proximalLine: 198 })]],
    ]);

    const dataProvider = createMockDataProvider(instruments, candleMap);
    const sdAlgorithm = createMockSDAlgorithm(zoneMap);

    const agent = new ScannerAgent(
      dataProvider,
      sdAlgorithm,
      sdConfig,
      scannerConfig,
      eventBus,
      logger,
    );

    const result = await agent.run();

    expect(result).toHaveLength(2);
    expect(result[0]!.symbol).toBe('PKO');
    expect(result[1]!.symbol).toBe('CDR');
    expect(dataProvider.getInstruments).toHaveBeenCalledOnce();
    expect(dataProvider.getCandles).toHaveBeenCalledTimes(2);
  });

  it('watchlist is sorted by score descending', async () => {
    const instruments = [
      makeInstrument(1, 'AAA'),
      makeInstrument(2, 'BBB'),
      makeInstrument(3, 'CCC'),
    ];

    const candleMap = new Map<number, CandleSeries>([
      [1, makeCandleSeries(makeStablePrices(60, 100), 1)],
      [2, makeCandleSeries(makeStablePrices(60, 100), 2)],
      [3, makeCandleSeries(makeStablePrices(60, 100), 3)],
    ]);

    const zoneMap = new Map<number, SDZone[]>([
      [1, [makeZone({ uic: 1, score: 50, proximalLine: 99 })]],
      [2, [makeZone({ uic: 2, score: 90, proximalLine: 99 })]],
      [3, [makeZone({ uic: 3, score: 70, proximalLine: 99 })]],
    ]);

    const dataProvider = createMockDataProvider(instruments, candleMap);
    const sdAlgorithm = createMockSDAlgorithm(zoneMap);

    const agent = new ScannerAgent(
      dataProvider,
      sdAlgorithm,
      sdConfig,
      scannerConfig,
      eventBus,
      logger,
    );

    const result = await agent.run();

    expect(result).toHaveLength(3);
    expect(result[0]!.score).toBe(90);
    expect(result[1]!.score).toBe(70);
    expect(result[2]!.score).toBe(50);
  });

  it('topN limits results', async () => {
    const instruments = [
      makeInstrument(1, 'A'),
      makeInstrument(2, 'B'),
      makeInstrument(3, 'C'),
      makeInstrument(4, 'D'),
      makeInstrument(5, 'E'),
    ];

    const candleMap = new Map<number, CandleSeries>();
    const zoneMap = new Map<number, SDZone[]>();

    for (const inst of instruments) {
      candleMap.set(inst.uic, makeCandleSeries(makeStablePrices(60, 100), inst.uic));
      zoneMap.set(inst.uic, [
        makeZone({ uic: inst.uic, score: inst.uic * 10, proximalLine: 99 }),
      ]);
    }

    const dataProvider = createMockDataProvider(instruments, candleMap);
    const sdAlgorithm = createMockSDAlgorithm(zoneMap);

    const agent = new ScannerAgent(
      dataProvider,
      sdAlgorithm,
      sdConfig,
      { ...scannerConfig, topN: 3 },
      eventBus,
      logger,
    );

    const result = await agent.run();

    expect(result).toHaveLength(3);
    // Top 3 highest scores: 50, 40, 30
    expect(result[0]!.score).toBe(50);
    expect(result[1]!.score).toBe(40);
    expect(result[2]!.score).toBe(30);
  });

  it('emits watchlist:ready event with correct payload', async () => {
    const instruments = [makeInstrument(1, 'PKO')];

    const candleMap = new Map<number, CandleSeries>([
      [1, makeCandleSeries(makeStablePrices(60, 100), 1)],
    ]);

    const zoneMap = new Map<number, SDZone[]>([
      [1, [makeZone({ uic: 1, score: 75, proximalLine: 99 })]],
    ]);

    const dataProvider = createMockDataProvider(instruments, candleMap);
    const sdAlgorithm = createMockSDAlgorithm(zoneMap);

    const agent = new ScannerAgent(
      dataProvider,
      sdAlgorithm,
      sdConfig,
      scannerConfig,
      eventBus,
      logger,
    );

    await agent.run();

    expect(eventBus.emit).toHaveBeenCalledOnce();
    expect(eventBus.recorded).toHaveLength(1);

    const emitted = eventBus.recorded[0]!;
    expect(emitted.event).toBe('watchlist:ready');

    const payload = emitted.payload as EventMap['watchlist:ready'];
    expect(payload.items).toHaveLength(1);
    expect(payload.items[0]!.uic).toBe(1);
    expect(payload.items[0]!.symbol).toBe('PKO');
    expect(payload.items[0]!.score).toBe(75);
    expect(payload.timestamp).toBeGreaterThan(0);
  });

  it('handles instrument scan errors gracefully and continues scanning', async () => {
    const instruments = [
      makeInstrument(1, 'GOOD'),
      makeInstrument(2, 'BAD'),
      makeInstrument(3, 'ALSO_GOOD'),
    ];

    // UIC 2 is missing from candleMap, so getCandles will throw
    const candleMap = new Map<number, CandleSeries>([
      [1, makeCandleSeries(makeStablePrices(60, 100), 1)],
      [3, makeCandleSeries(makeStablePrices(60, 100), 3)],
    ]);

    const zoneMap = new Map<number, SDZone[]>([
      [1, [makeZone({ uic: 1, score: 80, proximalLine: 99 })]],
      [3, [makeZone({ uic: 3, score: 60, proximalLine: 99 })]],
    ]);

    const dataProvider = createMockDataProvider(instruments, candleMap);
    const sdAlgorithm = createMockSDAlgorithm(zoneMap);

    const agent = new ScannerAgent(
      dataProvider,
      sdAlgorithm,
      sdConfig,
      scannerConfig,
      eventBus,
      logger,
    );

    const result = await agent.run();

    // Should still produce results for instruments 1 and 3
    expect(result).toHaveLength(2);
    expect(result.map((r) => r.uic)).toEqual([1, 3]);

    // Should have logged a warning
    expect(logger.warn).toHaveBeenCalled();
  });

  it('skips instruments with insufficient candle data', async () => {
    const instruments = [
      makeInstrument(1, 'ENOUGH'),
      makeInstrument(2, 'TOO_FEW'),
    ];

    const candleMap = new Map<number, CandleSeries>([
      [1, makeCandleSeries(makeStablePrices(60, 100), 1)],
      [2, makeCandleSeries(makeStablePrices(10, 100), 2)], // Only 10 candles, < 50 threshold
    ]);

    const zoneMap = new Map<number, SDZone[]>([
      [1, [makeZone({ uic: 1, score: 70, proximalLine: 99 })]],
      [2, [makeZone({ uic: 2, score: 90, proximalLine: 99 })]],
    ]);

    const dataProvider = createMockDataProvider(instruments, candleMap);
    const sdAlgorithm = createMockSDAlgorithm(zoneMap);

    const agent = new ScannerAgent(
      dataProvider,
      sdAlgorithm,
      sdConfig,
      scannerConfig,
      eventBus,
      logger,
    );

    const result = await agent.run();

    // Only instrument 1 should be in the result
    expect(result).toHaveLength(1);
    expect(result[0]!.uic).toBe(1);

    // sdAlgorithm.scan should only be called once (for instrument 1)
    expect(sdAlgorithm.scan).toHaveBeenCalledOnce();
  });

  it('returns empty watchlist when no zones are found', async () => {
    const instruments = [
      makeInstrument(1, 'NO_ZONES_A'),
      makeInstrument(2, 'NO_ZONES_B'),
    ];

    const candleMap = new Map<number, CandleSeries>([
      [1, makeCandleSeries(makeStablePrices(60, 100), 1)],
      [2, makeCandleSeries(makeStablePrices(60, 200), 2)],
    ]);

    // No zones for any instrument
    const zoneMap = new Map<number, SDZone[]>([
      [1, []],
      [2, []],
    ]);

    const dataProvider = createMockDataProvider(instruments, candleMap);
    const sdAlgorithm = createMockSDAlgorithm(zoneMap);

    const agent = new ScannerAgent(
      dataProvider,
      sdAlgorithm,
      sdConfig,
      scannerConfig,
      eventBus,
      logger,
    );

    const result = await agent.run();

    expect(result).toHaveLength(0);

    // Event should still be emitted with empty items
    expect(eventBus.emit).toHaveBeenCalledOnce();
    const payload = eventBus.recorded[0]!.payload as EventMap['watchlist:ready'];
    expect(payload.items).toHaveLength(0);
  });

  it('calculates closestZoneDistance correctly', async () => {
    const instruments = [makeInstrument(1, 'DIST')];

    // Last candle close = 100 + 0.5 = 100.5 (even index 59)
    const candleMap = new Map<number, CandleSeries>([
      [1, makeCandleSeries(makeStablePrices(60, 100), 1)],
    ]);

    const zoneMap = new Map<number, SDZone[]>([
      [
        1,
        [
          makeZone({ uic: 1, score: 75, proximalLine: 95 }),
          makeZone({
            uic: 1,
            id: 'zone-2',
            score: 60,
            proximalLine: 98,
          }),
        ],
      ],
    ]);

    const dataProvider = createMockDataProvider(instruments, candleMap);
    const sdAlgorithm = createMockSDAlgorithm(zoneMap);

    const agent = new ScannerAgent(
      dataProvider,
      sdAlgorithm,
      sdConfig,
      scannerConfig,
      eventBus,
      logger,
    );

    const result = await agent.run();

    expect(result).toHaveLength(1);
    // Last candle index is 59 (odd), so close = 100 - 0.5 = 99.5
    // Closest zone proximal is 98, price is 99.5
    // distance = |99.5 - 98| / 99.5 = 1.5 / 99.5
    const lastPrice = 99.5;
    const expectedDistance = Math.abs(lastPrice - 98) / lastPrice;
    expect(result[0]!.closestZoneDistance).toBeCloseTo(expectedDistance, 5);
  });

  it('picks the best score among all zones for each instrument', async () => {
    const instruments = [makeInstrument(1, 'MULTI')];

    const candleMap = new Map<number, CandleSeries>([
      [1, makeCandleSeries(makeStablePrices(60, 100), 1)],
    ]);

    const zoneMap = new Map<number, SDZone[]>([
      [
        1,
        [
          makeZone({ uic: 1, score: 60, proximalLine: 99 }),
          makeZone({ uic: 1, id: 'zone-2', score: 85, proximalLine: 97 }),
          makeZone({ uic: 1, id: 'zone-3', score: 72, proximalLine: 101 }),
        ],
      ],
    ]);

    const dataProvider = createMockDataProvider(instruments, candleMap);
    const sdAlgorithm = createMockSDAlgorithm(zoneMap);

    const agent = new ScannerAgent(
      dataProvider,
      sdAlgorithm,
      sdConfig,
      scannerConfig,
      eventBus,
      logger,
    );

    const result = await agent.run();

    expect(result).toHaveLength(1);
    // Should pick best score (85) from the three zones
    expect(result[0]!.score).toBe(85);
    expect(result[0]!.zoneCount).toBe(3);
  });
});
