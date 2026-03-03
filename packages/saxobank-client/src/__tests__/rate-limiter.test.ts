import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { RateLimiter } from '../rate-limiter.js';

describe('RateLimiter', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('general rate limiter', () => {
    it('allows up to 120 requests before blocking', async () => {
      const limiter = new RateLimiter(120, 60_000, 1, 1_000);

      // Should be able to acquire 120 tokens without waiting
      for (let i = 0; i < 120; i++) {
        await limiter.acquire('general');
      }

      // The 121st should block
      let resolved = false;
      const promise = limiter.acquire('general').then(() => {
        resolved = true;
      });

      // Give microtasks a chance to run
      await vi.advanceTimersByTimeAsync(0);
      expect(resolved).toBe(false);

      // Advance time past the window
      await vi.advanceTimersByTimeAsync(60_000);
      await promise;
      expect(resolved).toBe(true);
    });

    it('refills tokens after the window elapses', async () => {
      const limiter = new RateLimiter(5, 100, 1, 1_000);

      // Exhaust all tokens
      for (let i = 0; i < 5; i++) {
        await limiter.acquire('general');
      }

      // Advance past window
      await vi.advanceTimersByTimeAsync(100);

      // Should be able to acquire again without blocking
      let resolved = false;
      limiter.acquire('general').then(() => {
        resolved = true;
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(resolved).toBe(true);
    });
  });

  describe('order rate limiter', () => {
    it('allows 1 request per second', async () => {
      const limiter = new RateLimiter(120, 60_000, 1, 1_000);

      // First request should go through immediately
      await limiter.acquire('order');

      // Second request should block
      let resolved = false;
      const promise = limiter.acquire('order').then(() => {
        resolved = true;
      });

      await vi.advanceTimersByTimeAsync(0);
      expect(resolved).toBe(false);

      // Advance time past the 1-second window
      await vi.advanceTimersByTimeAsync(1_000);
      await promise;
      expect(resolved).toBe(true);
    });

    it('refills the order token after the window', async () => {
      const limiter = new RateLimiter(120, 60_000, 1, 1_000);

      await limiter.acquire('order');

      // Wait for window to pass
      await vi.advanceTimersByTimeAsync(1_000);

      // Should work immediately
      let resolved = false;
      limiter.acquire('order').then(() => {
        resolved = true;
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(resolved).toBe(true);
    });
  });

  describe('acquire() waits when tokens are exhausted', () => {
    it('waits for general bucket refill', async () => {
      const limiter = new RateLimiter(2, 50, 1, 1_000);

      await limiter.acquire('general');
      await limiter.acquire('general');

      // Both tokens consumed, next call should wait ~50ms
      let resolved = false;
      const promise = limiter.acquire('general').then(() => {
        resolved = true;
      });

      await vi.advanceTimersByTimeAsync(10);
      expect(resolved).toBe(false);

      await vi.advanceTimersByTimeAsync(50);
      await promise;
      expect(resolved).toBe(true);
    });

    it('waits for order bucket refill', async () => {
      const limiter = new RateLimiter(120, 60_000, 1, 200);

      await limiter.acquire('order');

      let resolved = false;
      const promise = limiter.acquire('order').then(() => {
        resolved = true;
      });

      await vi.advanceTimersByTimeAsync(100);
      expect(resolved).toBe(false);

      await vi.advanceTimersByTimeAsync(200);
      await promise;
      expect(resolved).toBe(true);
    });
  });
});
