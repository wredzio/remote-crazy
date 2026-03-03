import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CircuitBreaker } from '../circuit-breaker.js';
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

describe('CircuitBreaker', () => {
  let logger: Logger;

  beforeEach(() => {
    vi.useFakeTimers();
    logger = createMockLogger();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts in closed state', () => {
    const cb = new CircuitBreaker(3, 5000, logger);
    expect(cb.getState()).toBe('closed');
    expect(cb.canExecute()).toBe(true);
  });

  it('opens after maxFailures consecutive failures', () => {
    const cb = new CircuitBreaker(3, 5000, logger);

    cb.recordFailure();
    expect(cb.getState()).toBe('closed');
    cb.recordFailure();
    expect(cb.getState()).toBe('closed');
    cb.recordFailure();
    expect(cb.getState()).toBe('open');
    expect(cb.canExecute()).toBe(false);
  });

  it('blocks execution when open', () => {
    const cb = new CircuitBreaker(2, 10_000, logger);

    cb.recordFailure();
    cb.recordFailure();
    expect(cb.getState()).toBe('open');
    expect(cb.canExecute()).toBe(false);
  });

  it('transitions to half-open after cooldown', () => {
    const cb = new CircuitBreaker(2, 5000, logger);

    cb.recordFailure();
    cb.recordFailure();
    expect(cb.getState()).toBe('open');
    expect(cb.canExecute()).toBe(false);

    // Advance time past cooldown
    vi.advanceTimersByTime(5000);

    expect(cb.canExecute()).toBe(true);
    expect(cb.getState()).toBe('half-open');
  });

  it('closes on success in half-open state', () => {
    const cb = new CircuitBreaker(2, 5000, logger);

    cb.recordFailure();
    cb.recordFailure();
    expect(cb.getState()).toBe('open');

    vi.advanceTimersByTime(5000);
    cb.canExecute(); // triggers transition to half-open
    expect(cb.getState()).toBe('half-open');

    cb.recordSuccess();
    expect(cb.getState()).toBe('closed');
    expect(cb.getFailureCount()).toBe(0);
  });

  it('opens again on failure in half-open state', () => {
    const cb = new CircuitBreaker(2, 5000, logger);

    cb.recordFailure();
    cb.recordFailure();
    expect(cb.getState()).toBe('open');

    vi.advanceTimersByTime(5000);
    cb.canExecute(); // triggers transition to half-open
    expect(cb.getState()).toBe('half-open');

    cb.recordFailure();
    expect(cb.getState()).toBe('open');
  });

  it('reset works', () => {
    const cb = new CircuitBreaker(2, 5000, logger);

    cb.recordFailure();
    cb.recordFailure();
    expect(cb.getState()).toBe('open');
    expect(cb.getFailureCount()).toBe(2);

    cb.reset();
    expect(cb.getState()).toBe('closed');
    expect(cb.getFailureCount()).toBe(0);
    expect(cb.canExecute()).toBe(true);
  });

  it('does not open if failures are below threshold', () => {
    const cb = new CircuitBreaker(5, 5000, logger);

    cb.recordFailure();
    cb.recordFailure();
    cb.recordFailure();
    cb.recordFailure();
    expect(cb.getState()).toBe('closed');
    expect(cb.canExecute()).toBe(true);
  });
});
