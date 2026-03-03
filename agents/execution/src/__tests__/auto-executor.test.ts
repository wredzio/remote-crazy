import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AutoExecutor } from '../auto-executor.js';
import type { OrderService } from '../auto-executor.js';
import { RiskManager } from '../risk-manager.js';
import type { RiskConfig } from '../risk-manager.js';
import { OrderBuilder } from '../order-builder.js';
import type { TradeScenario, TypedEventBus, Order } from '@rc/types';
import type { Logger } from '@rc/logger';

// ---------------------------------------------------------------------------
// Helpers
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
  const handlers = new Map<
    string,
    Array<(payload: unknown) => void | Promise<void>>
  >();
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
    on: vi.fn(
      (
        event: string,
        handler: (payload: unknown) => void | Promise<void>,
      ) => {
        const fns = handlers.get(event) ?? [];
        fns.push(handler);
        handlers.set(event, fns);
      },
    ),
    off: vi.fn(),
  };
}

function createMockOrderService(): OrderService & {
  placeCalls: Array<unknown>;
  cancelCalls: Array<string>;
} {
  let orderCounter = 0;
  const placeCalls: Array<unknown> = [];
  const cancelCalls: Array<string> = [];

  return {
    placeCalls,
    cancelCalls,
    place: vi.fn(async (request: unknown) => {
      placeCalls.push(request);
      orderCounter++;
      return { orderId: `saxo-order-${orderCounter}` };
    }),
    cancel: vi.fn(async (orderId: string) => {
      cancelCalls.push(orderId);
    }),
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

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('AutoExecutor', () => {
  let orderService: ReturnType<typeof createMockOrderService>;
  let riskManager: RiskManager;
  let orderBuilder: OrderBuilder;
  let eventBus: ReturnType<typeof createMockEventBus>;
  let logger: Logger;
  let riskConfig: RiskConfig;

  beforeEach(() => {
    orderService = createMockOrderService();
    riskConfig = {
      maxRiskPercent: 1,
      maxPositions: 3,
      accountEquity: 10_000,
    };
    logger = createMockLogger();
    riskManager = new RiskManager(riskConfig, logger);
    orderBuilder = new OrderBuilder();
    eventBus = createMockEventBus();
  });

  describe('executeScenarios', () => {
    it('executes scenarios and places orders', async () => {
      const executor = new AutoExecutor(
        orderService,
        riskManager,
        orderBuilder,
        eventBus,
        logger,
      );

      const scenarios = [
        makeScenario({ id: 's1', symbol: 'EURUSD' }),
        makeScenario({ id: 's2', symbol: 'GBPUSD', uic: 2 }),
      ];

      const orders = await executor.executeScenarios(scenarios);

      expect(orders).toHaveLength(2);
      expect(orderService.placeCalls).toHaveLength(2);
      expect(orders[0]!.saxoOrderId).toBe('saxo-order-1');
      expect(orders[1]!.saxoOrderId).toBe('saxo-order-2');
    });

    it('stops at max positions', async () => {
      riskConfig.maxPositions = 1;
      riskManager = new RiskManager(riskConfig, logger);

      const executor = new AutoExecutor(
        orderService,
        riskManager,
        orderBuilder,
        eventBus,
        logger,
      );

      const scenarios = [
        makeScenario({ id: 's1', symbol: 'EURUSD' }),
        makeScenario({ id: 's2', symbol: 'GBPUSD', uic: 2 }),
      ];

      const orders = await executor.executeScenarios(scenarios);

      expect(orders).toHaveLength(1);
      expect(orderService.placeCalls).toHaveLength(1);
      expect(logger.info).toHaveBeenCalledWith(
        'Max positions reached, skipping remaining scenarios',
      );
    });

    it('skips scenarios that fail validation', async () => {
      const executor = new AutoExecutor(
        orderService,
        riskManager,
        orderBuilder,
        eventBus,
        logger,
      );

      const scenarios = [
        makeScenario({ id: 's1', riskReward: 1.0 }), // fails R:R check
        makeScenario({ id: 's2', symbol: 'GBPUSD', riskReward: 3.0 }),
      ];

      const orders = await executor.executeScenarios(scenarios);

      expect(orders).toHaveLength(1);
      expect(orderService.placeCalls).toHaveLength(1);
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'R:R too low: 1' }),
        'Scenario failed validation',
      );
    });

    it('emits order:placed events', async () => {
      const executor = new AutoExecutor(
        orderService,
        riskManager,
        orderBuilder,
        eventBus,
        logger,
      );

      const scenarios = [makeScenario({ id: 's1' })];
      await executor.executeScenarios(scenarios);

      expect(eventBus.emitCalls).toHaveLength(1);
      expect(eventBus.emitCalls[0]!.event).toBe('order:placed');

      const payload = eventBus.emitCalls[0]!.payload as {
        order: Order;
        timestamp: number;
      };
      expect(payload.order.saxoOrderId).toBe('saxo-order-1');
      expect(payload.order.status).toBe('pending');
      expect(payload.timestamp).toBeGreaterThan(0);
    });

    it('handles order placement errors', async () => {
      orderService.place = vi.fn(async () => {
        throw new Error('Network error');
      });

      const executor = new AutoExecutor(
        orderService,
        riskManager,
        orderBuilder,
        eventBus,
        logger,
      );

      const scenarios = [
        makeScenario({ id: 's1', symbol: 'EURUSD' }),
        makeScenario({ id: 's2', symbol: 'GBPUSD', uic: 2 }),
      ];

      const orders = await executor.executeScenarios(scenarios);

      expect(orders).toHaveLength(0);
      expect(logger.error).toHaveBeenCalledTimes(2);
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ symbol: 'EURUSD' }),
        'Failed to place order',
      );
    });

    it('continues after a single order failure', async () => {
      let callCount = 0;
      orderService.place = vi.fn(async () => {
        callCount++;
        if (callCount === 1) throw new Error('Temporary failure');
        return { orderId: 'saxo-order-recovered' };
      });

      const executor = new AutoExecutor(
        orderService,
        riskManager,
        orderBuilder,
        eventBus,
        logger,
      );

      const scenarios = [
        makeScenario({ id: 's1', symbol: 'EURUSD' }),
        makeScenario({ id: 's2', symbol: 'GBPUSD', uic: 2 }),
      ];

      const orders = await executor.executeScenarios(scenarios);

      // First fails, second succeeds
      expect(orders).toHaveLength(1);
      expect(orders[0]!.saxoOrderId).toBe('saxo-order-recovered');
      expect(logger.error).toHaveBeenCalledTimes(1);
    });

    it('passes correct order parameters to the service', async () => {
      const executor = new AutoExecutor(
        orderService,
        riskManager,
        orderBuilder,
        eventBus,
        logger,
      );

      // Use integer-friendly values to avoid floating-point issues
      const scenario = makeScenario({
        uic: 42,
        direction: 'long',
        entry: 100,
        stopLoss: 99,
        targets: [103],
      });

      await executor.executeScenarios([scenario]);

      expect(orderService.placeCalls[0]).toEqual(
        expect.objectContaining({
          uic: 42,
          direction: 'long',
          type: 'Limit',
          price: 100,
          stopLoss: 99,
          takeProfit: 103,
          quantity: 100, // equity=10000, risk=1%=100, distance=1, floor(100/1)=100
        }),
      );
    });
  });

  describe('listen', () => {
    it('registers handler on event bus for scenarios:ready', () => {
      const executor = new AutoExecutor(
        orderService,
        riskManager,
        orderBuilder,
        eventBus,
        logger,
      );
      executor.listen();

      expect(eventBus.on).toHaveBeenCalledWith(
        'scenarios:ready',
        expect.any(Function),
      );
    });

    it('auto-executes when scenarios:ready is emitted', async () => {
      const executor = new AutoExecutor(
        orderService,
        riskManager,
        orderBuilder,
        eventBus,
        logger,
      );
      executor.listen();

      const scenario = makeScenario({ id: 's1' });
      const handler = eventBus.handlers.get('scenarios:ready')![0]!;
      await handler({ scenarios: [scenario], timestamp: Date.now() });

      expect(orderService.placeCalls).toHaveLength(1);
      expect(eventBus.emitCalls).toHaveLength(1);
      expect(eventBus.emitCalls[0]!.event).toBe('order:placed');
    });
  });
});
