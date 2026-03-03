import type { Logger } from '@rc/logger';

export type CircuitState = 'closed' | 'open' | 'half-open';

export class CircuitBreaker {
  private state: CircuitState = 'closed';
  private failureCount = 0;
  private lastFailureTime = 0;
  private successCount = 0;

  constructor(
    private maxFailures: number = 5,
    private cooldownMs: number = 60_000,
    private logger: Logger,
  ) {}

  // Check if circuit allows execution
  canExecute(): boolean {
    if (this.state === 'closed') return true;
    if (this.state === 'open') {
      // Check if cooldown has passed
      if (Date.now() - this.lastFailureTime >= this.cooldownMs) {
        this.state = 'half-open';
        this.logger.info('Circuit breaker entering half-open state');
        return true;
      }
      return false;
    }
    // half-open: allow one request
    return true;
  }

  recordSuccess(): void {
    if (this.state === 'half-open') {
      this.state = 'closed';
      this.failureCount = 0;
      this.logger.info('Circuit breaker closed (recovered)');
    }
    this.successCount++;
  }

  recordFailure(): void {
    this.failureCount++;
    this.lastFailureTime = Date.now();

    if (this.state === 'half-open') {
      this.state = 'open';
      this.logger.warn('Circuit breaker opened (half-open failure)');
      return;
    }

    if (this.failureCount >= this.maxFailures) {
      this.state = 'open';
      this.logger.warn({ failures: this.failureCount }, 'Circuit breaker opened');
    }
  }

  getState(): CircuitState { return this.state; }
  getFailureCount(): number { return this.failureCount; }
  reset(): void {
    this.state = 'closed';
    this.failureCount = 0;
    this.successCount = 0;
  }
}
