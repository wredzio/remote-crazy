/**
 * Token-bucket rate limiter with two separate buckets:
 * - General API: 120 requests per 60 seconds
 * - Order API: 1 request per 1 second
 */
export class RateLimiter {
  private generalTokens: number;
  private orderTokens: number;
  private generalLastRefill: number;
  private orderLastRefill: number;

  constructor(
    private readonly generalLimit: number = 120,
    private readonly generalWindowMs: number = 60_000,
    private readonly orderLimit: number = 1,
    private readonly orderWindowMs: number = 1_000,
  ) {
    this.generalTokens = this.generalLimit;
    this.orderTokens = this.orderLimit;
    this.generalLastRefill = Date.now();
    this.orderLastRefill = Date.now();
  }

  /**
   * Acquire a token for the given rate-limit type.
   * If no tokens are available, waits until the next refill.
   */
  async acquire(type: 'general' | 'order'): Promise<void> {
    if (type === 'general') {
      await this.acquireGeneral();
    } else {
      await this.acquireOrder();
    }
  }

  private async acquireGeneral(): Promise<void> {
    this.refillGeneral();

    if (this.generalTokens > 0) {
      this.generalTokens -= 1;
      return;
    }

    // Wait until the general window resets
    const elapsed = Date.now() - this.generalLastRefill;
    const waitMs = this.generalWindowMs - elapsed;

    if (waitMs > 0) {
      await this.sleep(waitMs);
    }

    this.refillGeneral();
    this.generalTokens -= 1;
  }

  private async acquireOrder(): Promise<void> {
    this.refillOrder();

    if (this.orderTokens > 0) {
      this.orderTokens -= 1;
      return;
    }

    // Wait until the order window resets
    const elapsed = Date.now() - this.orderLastRefill;
    const waitMs = this.orderWindowMs - elapsed;

    if (waitMs > 0) {
      await this.sleep(waitMs);
    }

    this.refillOrder();
    this.orderTokens -= 1;
  }

  private refillGeneral(): void {
    const now = Date.now();
    const elapsed = now - this.generalLastRefill;

    if (elapsed >= this.generalWindowMs) {
      this.generalTokens = this.generalLimit;
      this.generalLastRefill = now;
    }
  }

  private refillOrder(): void {
    const now = Date.now();
    const elapsed = now - this.orderLastRefill;

    if (elapsed >= this.orderWindowMs) {
      this.orderTokens = this.orderLimit;
      this.orderLastRefill = now;
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
