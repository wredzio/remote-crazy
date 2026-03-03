import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Orchestrator } from '../orchestrator.js';
import { InMemoryEventBus } from '../event-bus.js';
import { CircuitBreaker } from '../circuit-breaker.js';
import { HealthChecker } from '../health-check.js';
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

describe('Orchestrator', () => {
  let logger: Logger;
  let eventBus: InMemoryEventBus;
  let circuitBreaker: CircuitBreaker;
  let healthChecker: HealthChecker;
  let mockScanner: { run: ReturnType<typeof vi.fn<() => Promise<any>>> };
  let mockAnalysisAgent: { listen: ReturnType<typeof vi.fn<() => void>> };
  let mockExecutionAgent: { start: ReturnType<typeof vi.fn<() => void>>; stop: ReturnType<typeof vi.fn<() => void>> };
  let mockScheduler: {
    schedule: ReturnType<typeof vi.fn<(name: string, cron: string, task: () => Promise<void>) => void>>;
    start: ReturnType<typeof vi.fn<() => void>>;
    stop: ReturnType<typeof vi.fn<() => void>>;
  };

  beforeEach(() => {
    logger = createMockLogger();
    eventBus = new InMemoryEventBus(logger);
    circuitBreaker = new CircuitBreaker(5, 60_000, logger);
    healthChecker = new HealthChecker(logger);
    mockScanner = { run: vi.fn().mockResolvedValue([]) };
    mockAnalysisAgent = { listen: vi.fn() };
    mockExecutionAgent = { start: vi.fn(), stop: vi.fn() };
    mockScheduler = {
      schedule: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    };
  });

  function createOrchestrator(cronSchedule = '0 8 * * 1-5'): Orchestrator {
    return new Orchestrator(
      mockScanner,
      mockAnalysisAgent,
      mockExecutionAgent,
      mockScheduler as any,
      circuitBreaker,
      healthChecker,
      eventBus,
      cronSchedule,
      logger,
    );
  }

  it('start() wires up agents and scheduler', async () => {
    const orchestrator = createOrchestrator();
    await orchestrator.start();

    expect(mockAnalysisAgent.listen).toHaveBeenCalledOnce();
    expect(mockExecutionAgent.start).toHaveBeenCalledOnce();
    expect(mockScheduler.schedule).toHaveBeenCalledOnce();
    expect(mockScheduler.schedule).toHaveBeenCalledWith(
      'daily-scan',
      '0 8 * * 1-5',
      expect.any(Function),
    );
    expect(mockScheduler.start).toHaveBeenCalledOnce();
  });

  it('stop() cleans up', async () => {
    const orchestrator = createOrchestrator();
    await orchestrator.start();
    await orchestrator.stop();

    expect(mockScheduler.stop).toHaveBeenCalledOnce();
    expect(mockExecutionAgent.stop).toHaveBeenCalledOnce();
  });

  it('manual scan runs scanner', async () => {
    const orchestrator = createOrchestrator();
    await orchestrator.runManualScan();

    expect(mockScanner.run).toHaveBeenCalledOnce();
  });

  it('scheduled scan calls scanner when circuit breaker is closed', async () => {
    const orchestrator = createOrchestrator();
    await orchestrator.start();

    // Extract the scheduled task callback
    const scheduledFn = mockScheduler.schedule.mock.calls[0]![2] as () => Promise<void>;
    await scheduledFn();

    expect(mockScanner.run).toHaveBeenCalledOnce();
  });

  it('circuit breaker prevents scan when open', async () => {
    const orchestrator = createOrchestrator();
    await orchestrator.start();

    // Trip the circuit breaker open
    for (let i = 0; i < 5; i++) {
      circuitBreaker.recordFailure();
    }
    expect(circuitBreaker.getState()).toBe('open');

    // Extract the scheduled task callback and invoke it
    const scheduledFn = mockScheduler.schedule.mock.calls[0]![2] as () => Promise<void>;
    await scheduledFn();

    // Scanner should NOT have been called
    expect(mockScanner.run).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('Circuit breaker open, skipping scan');
  });

  it('health check returns correct status when healthy', async () => {
    const orchestrator = createOrchestrator();
    await orchestrator.start();

    const health = orchestrator.getHealth();
    expect(health.status).toBe('healthy');
    expect(health.circuitBreakerState).toBe('closed');
    expect(health.errors).toBe(0);
  });

  it('health check returns unhealthy when circuit breaker is open', async () => {
    const orchestrator = createOrchestrator();
    await orchestrator.start();

    for (let i = 0; i < 5; i++) {
      circuitBreaker.recordFailure();
    }

    const health = orchestrator.getHealth();
    expect(health.status).toBe('unhealthy');
    expect(health.circuitBreakerState).toBe('open');
  });

  it('scheduled scan records failure on error', async () => {
    mockScanner.run.mockRejectedValue(new Error('scan failed'));

    const orchestrator = createOrchestrator();
    await orchestrator.start();

    const scheduledFn = mockScheduler.schedule.mock.calls[0]![2] as () => Promise<void>;
    await scheduledFn();

    expect(circuitBreaker.getFailureCount()).toBe(1);
    const health = orchestrator.getHealth();
    expect(health.errors).toBe(1);
  });
});
