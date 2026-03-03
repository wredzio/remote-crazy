import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { TradeScenario } from '@rc/types';
import { NotionPoller } from '../notion-poller.js';
import type { NotionTradeDB } from '../notion-trade-db.js';

// ── Helpers ─────────────────────────────────────────────────────────────────

function makeScenario(id: string): TradeScenario {
  return {
    id,
    uic: 12345,
    symbol: 'PKN',
    direction: 'long',
    entry: 52.3,
    stopLoss: 50.0,
    targets: [56.0],
    riskReward: 1.61,
    confidence: 75,
    status: 'approved',
    zones: [],
    analysis: {
      dailyBias: 'long',
      htfZoneAlignment: true,
      nestedZones: false,
      confluenceCount: 3,
      notes: '',
    },
    createdAt: Date.now(),
    expiresAt: Date.now() + 86_400_000,
  };
}

function makeMockDb(
  getByStatusFn: () => Promise<TradeScenario[]>,
): NotionTradeDB {
  return {
    getByStatus: vi.fn(getByStatusFn),
  } as unknown as NotionTradeDB;
}

function makeMockLogger() {
  return {
    info: vi.fn(),
    debug: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  } as any;
}

// ── Tests ───────────────────────────────────────────────────────────────────

describe('NotionPoller', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('calls callback when approved scenarios are found', async () => {
    const scenarios = [makeScenario('sc-1'), makeScenario('sc-2')];
    const db = makeMockDb(() => Promise.resolve(scenarios));
    const logger = makeMockLogger();
    const callback = vi.fn();

    const poller = new NotionPoller(db, 5_000, logger);
    poller.start(callback);

    // Advance past one polling interval
    await vi.advanceTimersByTimeAsync(5_000);

    expect(db.getByStatus).toHaveBeenCalledWith('approved');
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(scenarios);

    poller.stop();
  });

  it('does not call callback when no approved scenarios found', async () => {
    const db = makeMockDb(() => Promise.resolve([]));
    const logger = makeMockLogger();
    const callback = vi.fn();

    const poller = new NotionPoller(db, 5_000, logger);
    poller.start(callback);

    await vi.advanceTimersByTimeAsync(5_000);

    expect(db.getByStatus).toHaveBeenCalledWith('approved');
    expect(callback).not.toHaveBeenCalled();

    poller.stop();
  });

  it('polls repeatedly at the configured interval', async () => {
    const db = makeMockDb(() =>
      Promise.resolve([makeScenario('sc-1')]),
    );
    const logger = makeMockLogger();
    const callback = vi.fn();

    const poller = new NotionPoller(db, 2_000, logger);
    poller.start(callback);

    // Advance through three intervals
    await vi.advanceTimersByTimeAsync(6_000);

    expect(db.getByStatus).toHaveBeenCalledTimes(3);
    expect(callback).toHaveBeenCalledTimes(3);

    poller.stop();
  });

  it('stops polling when stop() is called', async () => {
    const db = makeMockDb(() =>
      Promise.resolve([makeScenario('sc-1')]),
    );
    const logger = makeMockLogger();
    const callback = vi.fn();

    const poller = new NotionPoller(db, 2_000, logger);
    poller.start(callback);

    // One poll fires
    await vi.advanceTimersByTimeAsync(2_000);
    expect(callback).toHaveBeenCalledTimes(1);

    poller.stop();

    // Advance more time — no additional polls
    await vi.advanceTimersByTimeAsync(10_000);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('catches and logs polling errors', async () => {
    const error = new Error('Notion API failure');
    const db = makeMockDb(() => Promise.reject(error));
    const logger = makeMockLogger();
    const callback = vi.fn();

    const poller = new NotionPoller(db, 5_000, logger);
    poller.start(callback);

    await vi.advanceTimersByTimeAsync(5_000);

    expect(callback).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      { err: error },
      'Notion polling error',
    );

    poller.stop();
  });

  it('logs on start and stop', () => {
    const db = makeMockDb(() => Promise.resolve([]));
    const logger = makeMockLogger();

    const poller = new NotionPoller(db, 3_000, logger);
    poller.start(vi.fn());

    expect(logger.info).toHaveBeenCalledWith(
      { intervalMs: 3_000 },
      'Notion poller started',
    );

    poller.stop();

    expect(logger.info).toHaveBeenCalledWith('Notion poller stopped');
  });

  it('is safe to call stop() when not started', () => {
    const db = makeMockDb(() => Promise.resolve([]));
    const logger = makeMockLogger();

    const poller = new NotionPoller(db, 5_000, logger);

    // Should not throw
    expect(() => poller.stop()).not.toThrow();
  });
});
