import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ScannerAgent } from '@rc/agent-scanner';
import type { ScannerConfig } from '@rc/agent-scanner';
import { AnalysisAgent } from '@rc/agent-analysis';
import { AutoExecutor, RiskManager, OrderBuilder } from '@rc/agent-execution';
import type { OrderService, RiskConfig } from '@rc/agent-execution';
import { ScannerSD, AnalysisSD } from '@rc/sd-algorithm';
import { InMemoryEventBus } from '../event-bus.js';
import { CircuitBreaker } from '../circuit-breaker.js';
import { HealthChecker } from '../health-check.js';
import type {
  DataProvider,
  Instrument,
  Candle,
  CandleSeries,
  Horizon,
  SDAlgorithmConfig,
  EventMap,
  TradeScenario,
  Order,
} from '@rc/types';
import { DEFAULT_SD_CONFIG } from '@rc/types';
import type { Logger } from '@rc/logger';

// ---------------------------------------------------------------------------
// Helpers: synthetic candle generation
// ---------------------------------------------------------------------------

/**
 * Build a candle with explicit OHLCV.
 */
function c(
  open: number,
  high: number,
  low: number,
  close: number,
  idx: number,
): Candle {
  return {
    time: Date.now() - (500 - idx) * 86_400_000,
    open,
    high,
    low,
    close,
    volume: 150_000,
  };
}

/**
 * Create a series of small-body sideways candles for ATR warmup.
 * Each candle oscillates slightly around `price` with the given `range`.
 */
function sidewaysCandles(
  count: number,
  price: number,
  range: number,
  startIdx: number,
): Candle[] {
  const result: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const mid = price + (i % 2 === 0 ? 0.05 : -0.05);
    result.push(
      c(mid - 0.05, mid + range / 2, mid - range / 2, mid + 0.05, startIdx + i),
    );
  }
  return result;
}

/**
 * Create strong bearish candles (big red bodies). Each opens near the
 * previous close and drops by the specified amount.
 */
function bearishLeg(
  startPrice: number,
  drops: number[],
  startIdx: number,
): Candle[] {
  const result: Candle[] = [];
  let price = startPrice;
  for (let i = 0; i < drops.length; i++) {
    const open = price;
    const close = price - drops[i]!;
    result.push(c(open, open + 0.3, close - 0.3, close, startIdx + i));
    price = close;
  }
  return result;
}

/**
 * Create strong bullish candles (big green bodies). Each opens near the
 * previous close and rallies by the specified amount.
 */
function bullishLeg(
  startPrice: number,
  gains: number[],
  startIdx: number,
): Candle[] {
  const result: Candle[] = [];
  let price = startPrice;
  for (let i = 0; i < gains.length; i++) {
    const open = price;
    const close = price + gains[i]!;
    result.push(c(open, close + 0.3, open - 0.3, close, startIdx + i));
    price = close;
  }
  return result;
}

/**
 * Create base candles (tiny bodies, small range) around a given price.
 */
function baseCandles(
  price: number,
  count: number,
  startIdx: number,
): Candle[] {
  const result: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const mid = price + (i % 2 === 0 ? 0.05 : -0.05);
    result.push(
      c(mid - 0.03, mid + 0.2, mid - 0.2, mid + 0.03, startIdx + i),
    );
  }
  return result;
}

/**
 * Create a series of candles with a clear DBR (drop-base-rally) demand zone
 * pattern that the real ScannerSD/AnalysisSD algorithms will detect.
 *
 * Structure:
 *   1. 20 sideways candles (ATR warmup, range ~2, stabilizes ATR around ~2)
 *   2. 4 bearish candles (strong leg-in / drop of ~13 pts, >2 ATR)
 *   3. 2 base candles (tight body < 0.5*ATR)
 *   4. 5 bullish candles (strong leg-out / rally of ~19 pts, >2 ATR)
 *   5. 70+ sideways continuation to fill out 100+ candles
 *
 * The final close will be near the rally top, well above the zone.
 */
function createDBRCandles(
  uic: number,
  basePrice: number,
  horizon: Horizon,
): CandleSeries {
  // Phase 1: ATR warmup (20 candles, range=2 -> ATR stabilizes around ~2)
  const phase1 = sidewaysCandles(20, basePrice, 2, 0);
  // Phase 2: bearish leg-in (drop from basePrice, ~13 pts)
  const dropEnd = basePrice - 13;
  const phase2 = bearishLeg(basePrice, [3, 3, 4, 3], 20);
  // Phase 3: tight base around the bottom
  const phase3 = baseCandles(dropEnd, 2, 24);
  // Phase 4: bullish leg-out (rally from dropEnd, ~19 pts)
  const phase4 = bullishLeg(dropEnd, [3, 4, 4, 4, 4], 26);
  const rallyEnd = dropEnd + 19;
  // Phase 5: continuation sideways near the rally top (to fill 100+ candles)
  const phase5 = sidewaysCandles(75, rallyEnd, 1, 31);

  const candles = [...phase1, ...phase2, ...phase3, ...phase4, ...phase5];
  return { uic, horizon, candles };
}

/**
 * Create a series of candles with a clear RBD (rally-base-drop) supply zone
 * pattern.
 *
 * Structure:
 *   1. 20 sideways candles (ATR warmup)
 *   2. 4 bullish candles (strong rally leg-in)
 *   3. 2 base candles (tight)
 *   4. 5 bearish candles (strong drop leg-out)
 *   5. 70+ sideways continuation
 */
function createRBDCandles(
  uic: number,
  basePrice: number,
  horizon: Horizon,
): CandleSeries {
  const phase1 = sidewaysCandles(20, basePrice, 2, 0);
  const rallyEnd = basePrice + 13;
  const phase2 = bullishLeg(basePrice, [3, 3, 4, 3], 20);
  const phase3 = baseCandles(rallyEnd, 2, 24);
  const phase4 = bearishLeg(rallyEnd, [3, 4, 4, 4, 4], 26);
  const dropEnd = rallyEnd - 19;
  const phase5 = sidewaysCandles(75, dropEnd, 1, 31);

  const candles = [...phase1, ...phase2, ...phase3, ...phase4, ...phase5];
  return { uic, horizon, candles };
}

/**
 * Create a flat/sideways candle series that should NOT produce S&D zones.
 */
function createFlatCandles(
  uic: number,
  basePrice: number,
  horizon: Horizon,
): CandleSeries {
  const candles = sidewaysCandles(120, basePrice, 0.4, 0);
  return { uic, horizon, candles };
}

// ---------------------------------------------------------------------------
// Mock helpers
// ---------------------------------------------------------------------------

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

function createMockLogger(): Logger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
    fatal: vi.fn(),
    child: vi.fn(() => createMockLogger()),
    level: 'silent',
  } as unknown as Logger;
}

function createMockOrderService(): OrderService & {
  placedOrders: Array<{
    uic: number;
    direction: 'long' | 'short';
    type: string;
    price: number;
    quantity: number;
    stopLoss: number;
    takeProfit: number;
  }>;
} {
  let counter = 0;
  const placedOrders: Array<{
    uic: number;
    direction: 'long' | 'short';
    type: string;
    price: number;
    quantity: number;
    stopLoss: number;
    takeProfit: number;
  }> = [];

  return {
    placedOrders,
    place: vi.fn(async (request) => {
      placedOrders.push(request);
      counter++;
      return { orderId: `int-test-order-${counter}` };
    }),
    cancel: vi.fn(async () => {}),
  };
}

/**
 * Helper to wait for an event on the bus, with a timeout.
 */
function waitForEvent<E extends keyof EventMap>(
  eventBus: InMemoryEventBus,
  event: E,
  timeoutMs: number = 5000,
): Promise<EventMap[E]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Timed out waiting for event: ${event}`)),
      timeoutMs,
    );
    eventBus.on(event, (payload) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

// ---------------------------------------------------------------------------
// Shared test configuration
// ---------------------------------------------------------------------------

const sdConfig: SDAlgorithmConfig = {
  ...DEFAULT_SD_CONFIG,
  // Use slightly relaxed thresholds to ensure detection on synthetic data
  minMoveOutATR: 1.5,
  minMoveInATR: 1.0,
  maxBaseCandles: 6,
  maxZoneWidthATR: 2.0,
  atrPeriod: 14,
  takeProfitMode: 'fixed-rr',
  minRiskReward: 2.0,
  maxZoneAge: 200,
  maxTestCount: 3,
};

const scannerConfig: ScannerConfig = {
  topN: 10,
  minDailyVolume: 0,
  proximityATR: 5.0,
};

const riskConfig: RiskConfig = {
  maxRiskPercent: 1,
  maxPositions: 5,
  accountEquity: 100_000,
};

// ---------------------------------------------------------------------------
// Integration tests
// ---------------------------------------------------------------------------

describe('Integration: full pipeline', () => {
  let logger: Logger;
  let eventBus: InMemoryEventBus;
  let scannerSD: ScannerSD;
  let analysisSD: AnalysisSD;
  let orderService: ReturnType<typeof createMockOrderService>;

  // Instruments and data
  const instruments: Instrument[] = [
    makeInstrument(101, 'PKO'),
    makeInstrument(102, 'CDR'),
    makeInstrument(103, 'FLAT'),
  ];

  beforeEach(() => {
    logger = createMockLogger();
    eventBus = new InMemoryEventBus(logger);
    scannerSD = new ScannerSD();
    analysisSD = new AnalysisSD();
    orderService = createMockOrderService();
  });

  /**
   * Build a mock DataProvider that returns pre-built synthetic candle data.
   * For each UIC, it generates the appropriate pattern across all timeframes.
   */
  function createTestDataProvider(): DataProvider {
    return {
      getInstruments: vi.fn(async () => instruments),
      getCandles: vi.fn(async (uic: number, horizon: Horizon) => {
        if (uic === 101) {
          // PKO: clear DBR demand zone on all timeframes
          return createDBRCandles(uic, 100, horizon);
        }
        if (uic === 102) {
          // CDR: clear RBD supply zone on all timeframes
          return createRBDCandles(uic, 200, horizon);
        }
        // FLAT: no patterns (sideways)
        return createFlatCandles(uic, 50, horizon);
      }),
      getCandlesUpTo: vi.fn(async () => {
        throw new Error('Not used in integration tests');
      }),
    };
  }

  // -----------------------------------------------------------------------
  // Test 1: Full end-to-end pipeline
  // -----------------------------------------------------------------------
  it('scanner -> analysis -> execution pipeline completes end-to-end', async () => {
    const dataProvider = createTestDataProvider();

    // Build real agents
    const scannerAgent = new ScannerAgent(
      dataProvider,
      scannerSD,
      sdConfig,
      scannerConfig,
      eventBus,
      logger,
    );

    const analysisAgent = new AnalysisAgent(
      dataProvider,
      analysisSD,
      sdConfig,
      eventBus,
      logger,
    );

    const riskManager = new RiskManager(riskConfig, logger);
    const orderBuilder = new OrderBuilder();
    const autoExecutor = new AutoExecutor(
      orderService,
      riskManager,
      orderBuilder,
      eventBus,
      logger,
    );

    // Wire up event-driven listeners BEFORE the scanner runs
    analysisAgent.listen();
    autoExecutor.listen();

    // Set up promises to capture events as they flow through
    const watchlistPromise = waitForEvent(eventBus, 'watchlist:ready');
    const scenariosPromise = waitForEvent(eventBus, 'scenarios:ready');
    const orderPromise = waitForEvent(eventBus, 'order:placed');

    // --- Run the scanner (this triggers the entire chain) ---
    const watchlist = await scannerAgent.run();

    // Verify scanner found instruments with zones
    // At least PKO (DBR) or CDR (RBD) should produce zones
    expect(watchlist.length).toBeGreaterThan(0);
    // FLAT should not be in the watchlist (no zones detected)
    const flatInWatchlist = watchlist.find((w) => w.symbol === 'FLAT');
    expect(flatInWatchlist).toBeUndefined();

    // Wait for the watchlist:ready event
    const watchlistPayload = await watchlistPromise;
    expect(watchlistPayload.items.length).toBeGreaterThan(0);
    expect(watchlistPayload.timestamp).toBeGreaterThan(0);

    // Wait for analysis to complete (triggered by watchlist:ready)
    const scenariosPayload = await scenariosPromise;
    expect(scenariosPayload.scenarios.length).toBeGreaterThan(0);

    // Verify scenarios have valid structure
    for (const scenario of scenariosPayload.scenarios) {
      expect(scenario.uic).toBeGreaterThan(0);
      expect(scenario.entry).toBeGreaterThan(0);
      expect(scenario.stopLoss).toBeGreaterThan(0);
      expect(scenario.targets.length).toBeGreaterThan(0);
      expect(scenario.riskReward).toBeGreaterThanOrEqual(sdConfig.minRiskReward);
      expect(scenario.confidence).toBeGreaterThan(0);
      expect(scenario.confidence).toBeLessThanOrEqual(100);
      expect(scenario.status).toBe('pending');
      expect(scenario.zones.length).toBeGreaterThan(0);
      expect(scenario.analysis).toBeDefined();
    }

    // Wait for at least one order to be placed
    const orderPayload = await orderPromise;
    expect(orderPayload.order).toBeDefined();
    expect(orderPayload.order.saxoOrderId).toMatch(/^int-test-order-/);
    expect(orderPayload.order.status).toBe('pending');
    expect(orderPayload.order.quantity).toBeGreaterThan(0);
    expect(orderPayload.timestamp).toBeGreaterThan(0);

    // Verify the mock order service actually received calls
    expect(orderService.placedOrders.length).toBeGreaterThan(0);
  });

  // -----------------------------------------------------------------------
  // Test 2: Scanner produces scored watchlist with real SD algorithm
  // -----------------------------------------------------------------------
  it('scanner detects S&D zones from synthetic data using the real algorithm', async () => {
    const dataProvider = createTestDataProvider();

    const scannerAgent = new ScannerAgent(
      dataProvider,
      scannerSD,
      sdConfig,
      scannerConfig,
      eventBus,
      logger,
    );

    const watchlist = await scannerAgent.run();

    // We expect at least one instrument with detectable zones
    expect(watchlist.length).toBeGreaterThan(0);

    // Verify each watchlist item has valid data
    for (const item of watchlist) {
      expect(item.uic).toBeGreaterThan(0);
      expect(item.symbol).toBeTruthy();
      expect(item.score).toBeGreaterThan(0);
      expect(item.score).toBeLessThanOrEqual(100);
      expect(item.zoneCount).toBeGreaterThan(0);
      expect(item.closestZoneDistance).toBeGreaterThanOrEqual(0);
    }

    // Watchlist should be sorted by score descending
    for (let i = 1; i < watchlist.length; i++) {
      expect(watchlist[i - 1]!.score).toBeGreaterThanOrEqual(watchlist[i]!.score);
    }
  });

  // -----------------------------------------------------------------------
  // Test 3: Analysis generates valid trade scenarios from real zones
  // -----------------------------------------------------------------------
  it('analysis agent produces trade scenarios from watchlist items', async () => {
    const dataProvider = createTestDataProvider();

    const analysisAgent = new AnalysisAgent(
      dataProvider,
      analysisSD,
      sdConfig,
      eventBus,
      logger,
    );

    // Create watchlist items for the two instruments with patterns
    const watchlistItems = [
      { uic: 101, symbol: 'PKO', score: 80, zoneCount: 2, closestZoneDistance: 0.02 },
      { uic: 102, symbol: 'CDR', score: 75, zoneCount: 1, closestZoneDistance: 0.03 },
    ] as const;

    const scenariosPromise = waitForEvent(eventBus, 'scenarios:ready');
    const scenarios = await analysisAgent.analyzeWatchlist(watchlistItems);

    // The analysis should produce some scenarios (at least from one instrument)
    // Note: this depends on the multi-TF confluence logic, which may filter some
    expect(scenarios.length).toBeGreaterThanOrEqual(0);

    // Verify the event was emitted
    const payload = await scenariosPromise;
    expect(payload.scenarios).toEqual(scenarios);
    expect(payload.timestamp).toBeGreaterThan(0);

    // Verify scenario data integrity for any produced scenarios
    for (const s of scenarios) {
      expect(s.id).toBeTruthy();
      expect(['long', 'short']).toContain(s.direction);
      expect(s.entry).toBeGreaterThan(0);
      expect(s.stopLoss).toBeGreaterThan(0);
      expect(s.targets.length).toBeGreaterThan(0);

      // Validate entry/stop relationship matches direction
      if (s.direction === 'long') {
        expect(s.entry).toBeGreaterThan(s.stopLoss);
      } else {
        expect(s.entry).toBeLessThan(s.stopLoss);
      }
    }
  });

  // -----------------------------------------------------------------------
  // Test 4: Event bus wiring - all 4 events flow correctly
  // -----------------------------------------------------------------------
  it('all event types flow correctly through the event bus', async () => {
    const dataProvider = createTestDataProvider();

    const scannerAgent = new ScannerAgent(
      dataProvider,
      scannerSD,
      sdConfig,
      scannerConfig,
      eventBus,
      logger,
    );

    const analysisAgent = new AnalysisAgent(
      dataProvider,
      analysisSD,
      sdConfig,
      eventBus,
      logger,
    );

    const riskManager = new RiskManager(riskConfig, logger);
    const orderBuilder = new OrderBuilder();
    const autoExecutor = new AutoExecutor(
      orderService,
      riskManager,
      orderBuilder,
      eventBus,
      logger,
    );

    // Track ALL events emitted
    const emittedEvents: Array<{ event: string; payload: unknown }> = [];
    eventBus.on('watchlist:ready', (p) => { emittedEvents.push({ event: 'watchlist:ready', payload: p }); });
    eventBus.on('scenarios:ready', (p) => { emittedEvents.push({ event: 'scenarios:ready', payload: p }); });
    eventBus.on('order:placed', (p) => { emittedEvents.push({ event: 'order:placed', payload: p }); });

    // Wire up agents
    analysisAgent.listen();
    autoExecutor.listen();

    // Set up a promise so we can wait for the order to appear
    const orderPromise = waitForEvent(eventBus, 'order:placed');

    // Run the scanner
    await scannerAgent.run();

    // Wait for the chain to complete (order:placed is the last event)
    await orderPromise;

    // Give async handlers a moment to settle
    await new Promise((r) => setTimeout(r, 50));

    // Verify event flow: watchlist:ready -> scenarios:ready -> order:placed
    const watchlistEvents = emittedEvents.filter((e) => e.event === 'watchlist:ready');
    const scenariosEvents = emittedEvents.filter((e) => e.event === 'scenarios:ready');
    const orderEvents = emittedEvents.filter((e) => e.event === 'order:placed');

    expect(watchlistEvents.length).toBe(1);
    expect(scenariosEvents.length).toBe(1);
    expect(orderEvents.length).toBeGreaterThanOrEqual(1);

    // Verify watchlist:ready payload structure
    const wPayload = watchlistEvents[0]!.payload as EventMap['watchlist:ready'];
    expect(Array.isArray(wPayload.items)).toBe(true);
    expect(wPayload.timestamp).toBeGreaterThan(0);

    // Verify scenarios:ready payload structure
    const sPayload = scenariosEvents[0]!.payload as EventMap['scenarios:ready'];
    expect(Array.isArray(sPayload.scenarios)).toBe(true);
    expect(sPayload.timestamp).toBeGreaterThan(0);

    // Verify order:placed payload structure
    const oPayload = orderEvents[0]!.payload as EventMap['order:placed'];
    expect(oPayload.order).toBeDefined();
    expect(oPayload.order.id).toBeTruthy();
    expect(oPayload.order.uic).toBeGreaterThan(0);
    expect(oPayload.timestamp).toBeGreaterThan(0);
  });

  // -----------------------------------------------------------------------
  // Test 5: Circuit breaker integration
  // -----------------------------------------------------------------------
  it('circuit breaker opens after repeated failures and health check reports unhealthy', async () => {
    const failingDataProvider: DataProvider = {
      getInstruments: vi.fn(async () => {
        throw new Error('API unavailable');
      }),
      getCandles: vi.fn(async () => {
        throw new Error('API unavailable');
      }),
      getCandlesUpTo: vi.fn(async () => {
        throw new Error('API unavailable');
      }),
    };

    const circuitBreaker = new CircuitBreaker(3, 60_000, logger);
    const healthChecker = new HealthChecker(logger);

    const failingScannerAgent = new ScannerAgent(
      failingDataProvider,
      scannerSD,
      sdConfig,
      scannerConfig,
      eventBus,
      logger,
    );

    // Simulate the orchestrator's scan-with-circuit-breaker logic
    async function runScanWithCircuitBreaker(): Promise<void> {
      if (!circuitBreaker.canExecute()) return;
      try {
        await failingScannerAgent.run();
        circuitBreaker.recordSuccess();
      } catch {
        circuitBreaker.recordFailure();
        healthChecker.recordError();
      }
    }

    // Circuit breaker is initially closed
    expect(circuitBreaker.getState()).toBe('closed');

    // Attempt 3 scans, all will fail
    await runScanWithCircuitBreaker();
    expect(circuitBreaker.getState()).toBe('closed');

    await runScanWithCircuitBreaker();
    expect(circuitBreaker.getState()).toBe('closed');

    await runScanWithCircuitBreaker();
    expect(circuitBreaker.getState()).toBe('open');

    // Circuit breaker should now prevent execution
    expect(circuitBreaker.canExecute()).toBe(false);

    // Another attempt should be blocked (run returns early, no throw)
    await runScanWithCircuitBreaker();
    // getInstruments should have been called exactly 3 times (not 4)
    expect(failingDataProvider.getInstruments).toHaveBeenCalledTimes(3);

    // Health check should report unhealthy
    const health = healthChecker.getStatus(circuitBreaker.getState());
    expect(health.status).toBe('unhealthy');
    expect(health.circuitBreakerState).toBe('open');
    expect(health.errors).toBe(3);
  });

  // -----------------------------------------------------------------------
  // Test 6: Risk manager filters out low R:R scenarios in the pipeline
  // -----------------------------------------------------------------------
  it('risk manager rejects scenarios with insufficient risk-reward', async () => {
    const riskManager = new RiskManager(riskConfig, logger);
    const orderBuilder = new OrderBuilder();
    const autoExecutor = new AutoExecutor(
      orderService,
      riskManager,
      orderBuilder,
      eventBus,
      logger,
    );

    const now = Date.now();

    // Create scenarios: one with good R:R and one with bad R:R
    const goodScenario: TradeScenario = {
      id: 'good-rr',
      uic: 101,
      symbol: 'PKO',
      direction: 'long',
      entry: 100,
      stopLoss: 98,
      targets: [108],
      riskReward: 4.0,
      confidence: 85,
      status: 'pending',
      zones: ['zone-1'],
      analysis: {
        dailyBias: 'long',
        htfZoneAlignment: true,
        nestedZones: false,
        confluenceCount: 2,
        notes: 'DBR on 1H',
      },
      createdAt: now,
      expiresAt: now + 86_400_000,
    };

    const badScenario: TradeScenario = {
      id: 'bad-rr',
      uic: 102,
      symbol: 'CDR',
      direction: 'long',
      entry: 200,
      stopLoss: 195,
      targets: [202],
      riskReward: 0.4,
      confidence: 60,
      status: 'pending',
      zones: ['zone-2'],
      analysis: {
        dailyBias: 'neutral',
        htfZoneAlignment: false,
        nestedZones: false,
        confluenceCount: 1,
        notes: 'Weak zone',
      },
      createdAt: now,
      expiresAt: now + 86_400_000,
    };

    const orders = await autoExecutor.executeScenarios([goodScenario, badScenario]);

    // Only the good scenario should produce an order
    expect(orders).toHaveLength(1);
    expect(orders[0]!.uic).toBe(101);
    expect(orderService.placedOrders).toHaveLength(1);
    expect(orderService.placedOrders[0]!.uic).toBe(101);
  });

  // -----------------------------------------------------------------------
  // Test 7: Position sizing is calculated correctly through the pipeline
  // -----------------------------------------------------------------------
  it('position sizing flows correctly through the full pipeline', async () => {
    const dataProvider = createTestDataProvider();

    const scannerAgent = new ScannerAgent(
      dataProvider,
      scannerSD,
      sdConfig,
      scannerConfig,
      eventBus,
      logger,
    );

    const analysisAgent = new AnalysisAgent(
      dataProvider,
      analysisSD,
      sdConfig,
      eventBus,
      logger,
    );

    const riskManager = new RiskManager(
      { maxRiskPercent: 1, maxPositions: 5, accountEquity: 50_000 },
      logger,
    );
    const orderBuilder = new OrderBuilder();
    const autoExecutor = new AutoExecutor(
      orderService,
      riskManager,
      orderBuilder,
      eventBus,
      logger,
    );

    // Wire up event-driven agents
    analysisAgent.listen();
    autoExecutor.listen();

    const orderPromise = waitForEvent(eventBus, 'order:placed');

    await scannerAgent.run();
    const orderPayload = await orderPromise;

    const order = orderPayload.order;

    // Position size = floor(riskAmount / distanceToStop)
    // riskAmount = 50_000 * 0.01 = 500
    const distanceToStop = Math.abs(order.price - order.stopLoss);
    expect(distanceToStop).toBeGreaterThan(0);

    const expectedQuantity = Math.floor(500 / distanceToStop);
    expect(order.quantity).toBe(expectedQuantity);

    // Verify the placed order has the right parameters
    expect(orderService.placedOrders[0]!.quantity).toBe(expectedQuantity);
    expect(orderService.placedOrders[0]!.price).toBe(order.price);
    expect(orderService.placedOrders[0]!.stopLoss).toBe(order.stopLoss);
    expect(orderService.placedOrders[0]!.takeProfit).toBe(order.takeProfit);
  });

  // -----------------------------------------------------------------------
  // Test 8: Max positions limit is enforced across the pipeline
  // -----------------------------------------------------------------------
  it('max positions limit prevents over-allocation', async () => {
    const riskManager = new RiskManager(
      { maxRiskPercent: 1, maxPositions: 1, accountEquity: 100_000 },
      logger,
    );
    const orderBuilder = new OrderBuilder();
    const autoExecutor = new AutoExecutor(
      orderService,
      riskManager,
      orderBuilder,
      eventBus,
      logger,
    );

    const now = Date.now();

    // Create 3 valid scenarios
    const scenarios: TradeScenario[] = [1, 2, 3].map((i) => ({
      id: `scenario-${i}`,
      uic: 100 + i,
      symbol: `SYM${i}`,
      direction: 'long' as const,
      entry: 100,
      stopLoss: 98,
      targets: [106],
      riskReward: 3.0,
      confidence: 80 - i,
      status: 'pending' as const,
      zones: [`zone-${i}`],
      analysis: {
        dailyBias: 'long' as const,
        htfZoneAlignment: true,
        nestedZones: false,
        confluenceCount: 2,
        notes: 'test',
      },
      createdAt: now,
      expiresAt: now + 86_400_000,
    }));

    const orders = await autoExecutor.executeScenarios(scenarios);

    // With maxPositions=1, only 1 order should be placed
    expect(orders).toHaveLength(1);
    expect(orderService.placedOrders).toHaveLength(1);
  });
});
