import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ManualExecutor } from '../manual-executor.js';
import type { OrderService } from '../auto-executor.js';
import { RiskManager } from '../risk-manager.js';
import type { RiskConfig } from '../risk-manager.js';
import { OrderBuilder } from '../order-builder.js';
import type {
  TradeScenario,
  TradeAnalysis,
  TypedEventBus,
  Order,
} from '@rc/types';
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
} {
  let orderCounter = 0;
  const placeCalls: Array<unknown> = [];

  return {
    placeCalls,
    place: vi.fn(async (request: unknown) => {
      placeCalls.push(request);
      orderCounter++;
      return { orderId: `saxo-order-${orderCounter}` };
    }),
    cancel: vi.fn(async () => {}),
  };
}

interface MockNotionDb {
  createScenario: (s: TradeScenario) => Promise<string>;
  addAnalysisContent: (
    pageId: string,
    analysis: TradeAnalysis,
  ) => Promise<void>;
  createCalls: Array<TradeScenario>;
  analysisCalls: Array<{ pageId: string; analysis: TradeAnalysis }>;
}

function createMockNotionDb(): MockNotionDb {
  const createCalls: Array<TradeScenario> = [];
  const analysisCalls: Array<{ pageId: string; analysis: TradeAnalysis }> = [];
  let pageCounter = 0;

  const mock: MockNotionDb = {
    createCalls,
    analysisCalls,
    createScenario: vi.fn(async (s: TradeScenario): Promise<string> => {
      createCalls.push(s);
      pageCounter++;
      return `page-${pageCounter}`;
    }),
    addAnalysisContent: vi.fn(
      async (pageId: string, analysis: TradeAnalysis): Promise<void> => {
        analysisCalls.push({ pageId, analysis });
      },
    ),
  };
  return mock;
}

interface MockNotionPoller {
  start: (callback: (scenarios: TradeScenario[]) => void) => void;
  stop: () => void;
  triggerApproval: (scenarios: TradeScenario[]) => void;
}

function createMockNotionPoller(): MockNotionPoller {
  let callback: ((scenarios: TradeScenario[]) => void) | null = null;

  const mock: MockNotionPoller = {
    start: vi.fn((cb: (scenarios: TradeScenario[]) => void) => {
      callback = cb;
    }),
    stop: vi.fn(),
    triggerApproval: (scenarios: TradeScenario[]) => {
      callback?.(scenarios);
    },
  };
  return mock;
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

describe('ManualExecutor', () => {
  let orderService: ReturnType<typeof createMockOrderService>;
  let riskManager: RiskManager;
  let orderBuilder: OrderBuilder;
  let eventBus: ReturnType<typeof createMockEventBus>;
  let logger: Logger;
  let notionDb: ReturnType<typeof createMockNotionDb>;
  let notionPoller: ReturnType<typeof createMockNotionPoller>;

  beforeEach(() => {
    orderService = createMockOrderService();
    const riskConfig: RiskConfig = {
      maxRiskPercent: 1,
      maxPositions: 3,
      accountEquity: 10_000,
    };
    logger = createMockLogger();
    riskManager = new RiskManager(riskConfig, logger);
    orderBuilder = new OrderBuilder();
    eventBus = createMockEventBus();
    notionDb = createMockNotionDb();
    notionPoller = createMockNotionPoller();
  });

  describe('pushToNotion', () => {
    it('creates scenarios in Notion with analysis content', async () => {
      const executor = new ManualExecutor(
        notionDb,
        notionPoller,
        orderService,
        riskManager,
        orderBuilder,
        eventBus,
        logger,
      );

      const s1 = makeScenario({ id: 's1', symbol: 'EURUSD' });
      const s2 = makeScenario({ id: 's2', symbol: 'GBPUSD' });

      await executor.pushToNotion([s1, s2]);

      expect(notionDb.createScenario).toHaveBeenCalledTimes(2);
      expect(notionDb.createCalls).toHaveLength(2);
      expect(notionDb.createCalls[0]!.id).toBe('s1');
      expect(notionDb.createCalls[1]!.id).toBe('s2');

      expect(notionDb.addAnalysisContent).toHaveBeenCalledTimes(2);
      expect(notionDb.analysisCalls[0]).toEqual({
        pageId: 'page-1',
        analysis: s1.analysis,
      });
      expect(notionDb.analysisCalls[1]).toEqual({
        pageId: 'page-2',
        analysis: s2.analysis,
      });
    });

    it('logs info for each pushed scenario', async () => {
      const executor = new ManualExecutor(
        notionDb,
        notionPoller,
        orderService,
        riskManager,
        orderBuilder,
        eventBus,
        logger,
      );

      await executor.pushToNotion([makeScenario({ symbol: 'EURUSD' })]);

      expect(logger.info).toHaveBeenCalledWith(
        { symbol: 'EURUSD', pageId: 'page-1' },
        'Scenario pushed to Notion',
      );
    });

    it('handles Notion errors gracefully', async () => {
      notionDb.createScenario = vi.fn(async (): Promise<string> => {
        throw new Error('Notion API error');
      });

      const executor = new ManualExecutor(
        notionDb,
        notionPoller,
        orderService,
        riskManager,
        orderBuilder,
        eventBus,
        logger,
      );

      const s1 = makeScenario({ id: 's1', symbol: 'EURUSD' });
      const s2 = makeScenario({ id: 's2', symbol: 'GBPUSD' });

      // Should not throw
      await executor.pushToNotion([s1, s2]);

      expect(logger.error).toHaveBeenCalledTimes(2);
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ symbol: 'EURUSD' }),
        'Failed to push to Notion',
      );
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ symbol: 'GBPUSD' }),
        'Failed to push to Notion',
      );
    });

    it('handles addAnalysisContent failure gracefully', async () => {
      notionDb.addAnalysisContent = vi.fn(async (): Promise<void> => {
        throw new Error('Block append error');
      });

      const executor = new ManualExecutor(
        notionDb,
        notionPoller,
        orderService,
        riskManager,
        orderBuilder,
        eventBus,
        logger,
      );

      await executor.pushToNotion([makeScenario({ symbol: 'EURUSD' })]);

      // createScenario succeeded but addAnalysisContent failed
      expect(notionDb.createScenario).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ symbol: 'EURUSD' }),
        'Failed to push to Notion',
      );
    });
  });

  describe('startPolling', () => {
    it('starts the notion poller', () => {
      const executor = new ManualExecutor(
        notionDb,
        notionPoller,
        orderService,
        riskManager,
        orderBuilder,
        eventBus,
        logger,
      );

      executor.startPolling();

      expect(notionPoller.start).toHaveBeenCalledWith(expect.any(Function));
    });

    it('executes approved scenarios when poller triggers', async () => {
      const executor = new ManualExecutor(
        notionDb,
        notionPoller,
        orderService,
        riskManager,
        orderBuilder,
        eventBus,
        logger,
      );

      executor.startPolling();

      const approved = [
        makeScenario({ id: 's1', symbol: 'EURUSD', status: 'approved' }),
      ];

      notionPoller.triggerApproval(approved);

      // Need to wait for async processing
      await vi.waitFor(() => {
        expect(orderService.placeCalls).toHaveLength(1);
      });

      expect(eventBus.emitCalls).toHaveLength(1);
      expect(eventBus.emitCalls[0]!.event).toBe('order:placed');

      const payload = eventBus.emitCalls[0]!.payload as {
        order: Order;
        timestamp: number;
      };
      expect(payload.order.saxoOrderId).toBe('saxo-order-1');
    });

    it('skips approved scenarios that fail validation', async () => {
      const executor = new ManualExecutor(
        notionDb,
        notionPoller,
        orderService,
        riskManager,
        orderBuilder,
        eventBus,
        logger,
      );

      executor.startPolling();

      const approved = [
        makeScenario({ id: 's1', riskReward: 1.0 }), // fails R:R
        makeScenario({ id: 's2', symbol: 'GBPUSD', riskReward: 3.0 }),
      ];

      notionPoller.triggerApproval(approved);

      await vi.waitFor(() => {
        expect(orderService.placeCalls).toHaveLength(1);
      });

      expect(eventBus.emitCalls).toHaveLength(1);
    });

    it('handles order placement errors during polling', async () => {
      orderService.place = vi.fn(async () => {
        throw new Error('Order placement failed');
      });

      const executor = new ManualExecutor(
        notionDb,
        notionPoller,
        orderService,
        riskManager,
        orderBuilder,
        eventBus,
        logger,
      );

      executor.startPolling();

      notionPoller.triggerApproval([makeScenario({ symbol: 'EURUSD' })]);

      await vi.waitFor(() => {
        expect(logger.error).toHaveBeenCalledWith(
          expect.objectContaining({ symbol: 'EURUSD' }),
          'Failed to place approved order',
        );
      });

      expect(eventBus.emitCalls).toHaveLength(0);
    });
  });

  describe('stopPolling', () => {
    it('stops the notion poller', () => {
      const executor = new ManualExecutor(
        notionDb,
        notionPoller,
        orderService,
        riskManager,
        orderBuilder,
        eventBus,
        logger,
      );

      executor.stopPolling();

      expect(notionPoller.stop).toHaveBeenCalled();
    });
  });

  describe('listen', () => {
    it('registers handler on event bus for scenarios:ready', () => {
      const executor = new ManualExecutor(
        notionDb,
        notionPoller,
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

    it('pushes scenarios to Notion when scenarios:ready is emitted', async () => {
      const executor = new ManualExecutor(
        notionDb,
        notionPoller,
        orderService,
        riskManager,
        orderBuilder,
        eventBus,
        logger,
      );
      executor.listen();

      const scenario = makeScenario({ id: 's1', symbol: 'EURUSD' });
      const handler = eventBus.handlers.get('scenarios:ready')![0]!;
      await handler({ scenarios: [scenario], timestamp: Date.now() });

      expect(notionDb.createScenario).toHaveBeenCalledTimes(1);
      expect(notionDb.addAnalysisContent).toHaveBeenCalledTimes(1);
    });
  });
});
