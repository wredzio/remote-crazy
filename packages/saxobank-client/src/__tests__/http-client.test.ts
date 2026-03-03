import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Logger } from '@rc/logger';
import { SaxoHttpClient, SaxoApiError } from '../http-client.js';
import type { SaxoAuth } from '../auth.js';
import type { RateLimiter } from '../rate-limiter.js';

function createMockAuth(): SaxoAuth {
  return {
    getAccessToken: vi.fn().mockResolvedValue('test-token'),
  } as unknown as SaxoAuth;
}

function createMockRateLimiter(): RateLimiter {
  return {
    acquire: vi.fn().mockResolvedValue(undefined),
  } as unknown as RateLimiter;
}

function createMockLogger(): Logger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
    fatal: vi.fn(),
    child: vi.fn().mockReturnThis(),
  } as unknown as Logger;
}

function jsonResponse(data: unknown, status = 200, headers?: Record<string, string>): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers ?? {}),
    json: async () => data,
    text: async () => JSON.stringify(data),
  } as unknown as Response;
}

describe('SaxoHttpClient', () => {
  let client: SaxoHttpClient;
  let mockAuth: SaxoAuth;
  let mockRateLimiter: RateLimiter;
  let mockFetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    mockAuth = createMockAuth();
    mockRateLimiter = createMockRateLimiter();
    mockFetch = vi.fn();
    vi.stubGlobal('fetch', mockFetch);

    client = new SaxoHttpClient(
      'https://api.saxobank.com',
      mockAuth,
      mockRateLimiter,
      createMockLogger(),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('auth header injection', () => {
    it('includes Bearer token in requests', async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ data: 'ok' }));

      await client.get('/test');

      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.saxobank.com/test',
        expect.objectContaining({
          method: 'GET',
          headers: expect.objectContaining({
            Authorization: 'Bearer test-token',
          }),
        }),
      );
    });

    it('calls rateLimiter.acquire before each request', async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ ok: true }));

      await client.get('/test');

      expect(mockRateLimiter.acquire).toHaveBeenCalledWith('general');
    });
  });

  describe('retry on 429', () => {
    it('retries after 429 using Retry-After header', async () => {
      mockFetch
        .mockResolvedValueOnce(
          jsonResponse({ ErrorCode: 'RateLimited', Message: 'Too many requests' }, 429, {
            'Retry-After': '2',
          }),
        )
        .mockResolvedValueOnce(jsonResponse({ result: 'success' }));

      const resultPromise = client.get<{ result: string }>('/test');

      // Advance past the Retry-After wait (2 seconds)
      await vi.advanceTimersByTimeAsync(2_000);

      const result = await resultPromise;
      expect(result).toEqual({ result: 'success' });
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('retries after 429 with default 1s when no Retry-After header', async () => {
      mockFetch
        .mockResolvedValueOnce(
          jsonResponse({ ErrorCode: 'RateLimited', Message: 'Slow down' }, 429),
        )
        .mockResolvedValueOnce(jsonResponse({ ok: true }));

      const resultPromise = client.get('/test');

      await vi.advanceTimersByTimeAsync(1_000);

      await resultPromise;
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  describe('retry on 5xx', () => {
    it('retries with exponential backoff on 500', async () => {
      mockFetch
        .mockResolvedValueOnce(
          jsonResponse({ ErrorCode: 'InternalError', Message: 'Server error' }, 500),
        )
        .mockResolvedValueOnce(
          jsonResponse({ ErrorCode: 'InternalError', Message: 'Server error' }, 503),
        )
        .mockResolvedValueOnce(jsonResponse({ success: true }));

      const resultPromise = client.get<{ success: boolean }>('/test');

      // First retry after 1s
      await vi.advanceTimersByTimeAsync(1_000);
      // Second retry after 2s
      await vi.advanceTimersByTimeAsync(2_000);

      const result = await resultPromise;
      expect(result).toEqual({ success: true });
      expect(mockFetch).toHaveBeenCalledTimes(3);
    });

    it('throws after max retries on persistent 5xx', async () => {
      vi.useRealTimers();

      mockFetch
        .mockResolvedValueOnce(
          jsonResponse({ ErrorCode: 'InternalError', Message: 'Down' }, 500),
        )
        .mockResolvedValueOnce(
          jsonResponse({ ErrorCode: 'InternalError', Message: 'Down' }, 500),
        )
        .mockResolvedValueOnce(
          jsonResponse({ ErrorCode: 'InternalError', Message: 'Down' }, 500),
        )
        .mockResolvedValueOnce(
          jsonResponse({ ErrorCode: 'InternalError', Message: 'Down' }, 500),
        );

      // Use a client with 0 backoff to avoid real-timer slowness
      const fastClient = new SaxoHttpClient(
        'https://api.saxobank.com',
        mockAuth,
        mockRateLimiter,
        createMockLogger(),
      );

      // Override the private sleep to be instant
      fastClient['sleep'] = () => Promise.resolve();

      await expect(fastClient.get('/test')).rejects.toThrow(SaxoApiError);
      // initial + 3 retries = 4 calls total
      expect(mockFetch).toHaveBeenCalledTimes(4);
    });
  });

  describe('no retry on 4xx', () => {
    it('throws immediately on 400 Bad Request', async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ ErrorCode: 'InvalidRequest', Message: 'Bad request' }, 400),
      );

      await expect(client.get('/test')).rejects.toThrow(SaxoApiError);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('throws immediately on 401 Unauthorized', async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ ErrorCode: 'Unauthorized', Message: 'Not authorized' }, 401),
      );

      await expect(client.get('/test')).rejects.toThrow(SaxoApiError);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('throws immediately on 403 Forbidden', async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ ErrorCode: 'Forbidden', Message: 'Access denied' }, 403),
      );

      await expect(client.get('/test')).rejects.toThrow(SaxoApiError);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('throws immediately on 404 Not Found', async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ ErrorCode: 'NotFound', Message: 'Not found' }, 404),
      );

      const err = await client.get('/test').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(SaxoApiError);
      expect((err as SaxoApiError).statusCode).toBe(404);
      expect((err as SaxoApiError).errorCode).toBe('NotFound');
    });
  });

  describe('query parameters', () => {
    it('appends query parameters to the URL', async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ Data: [] }));

      await client.get('/ref/v1/instruments', { ExchangeId: 'XWAR', AssetTypes: 'Stock' });

      const calledUrl = mockFetch.mock.calls[0]![0] as string;
      expect(calledUrl).toContain('ExchangeId=XWAR');
      expect(calledUrl).toContain('AssetTypes=Stock');
    });
  });

  describe('POST with body', () => {
    it('sends JSON body', async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ OrderId: '123' }));

      await client.post('/trade/v2/orders', { Uic: 42, Amount: 100 }, 'order');

      expect(mockRateLimiter.acquire).toHaveBeenCalledWith('order');
      expect(mockFetch).toHaveBeenCalledWith(
        'https://api.saxobank.com/trade/v2/orders',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ Uic: 42, Amount: 100 }),
        }),
      );
    });
  });
});
