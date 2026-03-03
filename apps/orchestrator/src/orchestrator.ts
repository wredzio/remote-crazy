import type { Logger } from '@rc/logger';
import type { Scheduler } from './scheduler.js';
import type { CircuitBreaker } from './circuit-breaker.js';
import type { HealthChecker, HealthStatus } from './health-check.js';
import type { InMemoryEventBus } from './event-bus.js';

// Main orchestrator that wires everything together
export class Orchestrator {
  constructor(
    private scanner: { run(): Promise<any> },
    private analysisAgent: { listen(): void },
    private executionAgent: { start(): void; stop(): void },
    private scheduler: Scheduler,
    private circuitBreaker: CircuitBreaker,
    private healthChecker: HealthChecker,
    private eventBus: InMemoryEventBus,
    private cronSchedule: string,
    private logger: Logger,
  ) {}

  async start(): Promise<void> {
    this.logger.info('Orchestrator starting');

    // Wire up event-driven agents
    this.analysisAgent.listen();
    this.executionAgent.start();

    // Set up health monitoring via event bus
    this.eventBus.on('watchlist:ready', () => this.healthChecker.recordScan());
    this.eventBus.on('scenarios:ready', () => this.healthChecker.recordAnalysis());

    // Schedule daily scan
    this.scheduler.schedule('daily-scan', this.cronSchedule, async () => {
      if (!this.circuitBreaker.canExecute()) {
        this.logger.warn('Circuit breaker open, skipping scan');
        return;
      }

      try {
        await this.scanner.run();
        this.circuitBreaker.recordSuccess();
      } catch (err) {
        this.circuitBreaker.recordFailure();
        this.healthChecker.recordError();
        this.logger.error({ err }, 'Daily scan failed');
      }
    });

    this.scheduler.start();
    this.logger.info('Orchestrator started');
  }

  async stop(): Promise<void> {
    this.scheduler.stop();
    this.executionAgent.stop();
    this.logger.info('Orchestrator stopped');
  }

  getHealth(): HealthStatus {
    return this.healthChecker.getStatus(this.circuitBreaker.getState());
  }

  // Run a manual scan (for testing/debugging)
  async runManualScan(): Promise<void> {
    this.logger.info('Running manual scan');
    await this.scanner.run();
  }
}
