import { describe, it, expect, vi, beforeEach } from 'vitest';
import { InMemoryEventBus } from '../event-bus.js';
import type { Logger } from '@rc/logger';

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

describe('InMemoryEventBus', () => {
  let bus: InMemoryEventBus;
  let logger: Logger;

  beforeEach(() => {
    logger = createMockLogger();
    bus = new InMemoryEventBus(logger);
  });

  it('emit calls registered handlers', () => {
    const handler = vi.fn();
    bus.on('watchlist:ready', handler);

    const payload = { items: [], timestamp: Date.now() };
    bus.emit('watchlist:ready', payload);

    expect(handler).toHaveBeenCalledOnce();
    expect(handler).toHaveBeenCalledWith(payload);
  });

  it('multiple handlers on same event are all called', () => {
    const handler1 = vi.fn();
    const handler2 = vi.fn();
    const handler3 = vi.fn();

    bus.on('watchlist:ready', handler1);
    bus.on('watchlist:ready', handler2);
    bus.on('watchlist:ready', handler3);

    const payload = { items: [], timestamp: Date.now() };
    bus.emit('watchlist:ready', payload);

    expect(handler1).toHaveBeenCalledOnce();
    expect(handler2).toHaveBeenCalledOnce();
    expect(handler3).toHaveBeenCalledOnce();
  });

  it('off removes handler', () => {
    const handler = vi.fn();
    bus.on('watchlist:ready', handler);
    bus.off('watchlist:ready', handler);

    bus.emit('watchlist:ready', { items: [], timestamp: Date.now() });

    expect(handler).not.toHaveBeenCalled();
  });

  it('handlers for different events do not interfere', () => {
    const watchlistHandler = vi.fn();
    const scenariosHandler = vi.fn();

    bus.on('watchlist:ready', watchlistHandler);
    bus.on('scenarios:ready', scenariosHandler);

    bus.emit('watchlist:ready', { items: [], timestamp: Date.now() });

    expect(watchlistHandler).toHaveBeenCalledOnce();
    expect(scenariosHandler).not.toHaveBeenCalled();
  });

  it('async handler errors are caught and do not crash', async () => {
    const errorHandler = vi.fn().mockRejectedValue(new Error('handler boom'));
    const goodHandler = vi.fn();

    bus.on('watchlist:ready', errorHandler);
    bus.on('watchlist:ready', goodHandler);

    const payload = { items: [], timestamp: Date.now() };
    bus.emit('watchlist:ready', payload);

    // Both handlers should have been called
    expect(errorHandler).toHaveBeenCalledOnce();
    expect(goodHandler).toHaveBeenCalledOnce();

    // Wait for the async error handling to complete
    await vi.waitFor(() => {
      expect(logger.error).toHaveBeenCalled();
    });
  });

  it('emit with no handlers does not throw', () => {
    expect(() => {
      bus.emit('watchlist:ready', { items: [], timestamp: Date.now() });
    }).not.toThrow();
  });
});
