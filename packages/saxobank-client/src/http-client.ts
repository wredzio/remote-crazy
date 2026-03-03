import type { Logger } from '@rc/logger';
import type { SaxoAuth } from './auth.js';
import type { RateLimiter } from './rate-limiter.js';

export class SaxoApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly errorCode: string,
    message: string,
  ) {
    super(message);
    this.name = 'SaxoApiError';
  }
}

interface RequestOptions {
  body?: unknown;
  params?: Record<string, string | number>;
  rateType?: 'general' | 'order';
}

const MAX_RETRIES = 3;
const BACKOFF_BASE_MS = 1_000;

export class SaxoHttpClient {
  constructor(
    private readonly baseUrl: string,
    private readonly auth: SaxoAuth,
    private readonly rateLimiter: RateLimiter,
    private readonly logger: Logger,
  ) {}

  async get<T>(path: string, params?: Record<string, string | number>): Promise<T> {
    return this.request<T>('GET', path, { params });
  }

  async post<T>(path: string, body: unknown, rateType: 'general' | 'order' = 'general'): Promise<T> {
    return this.request<T>('POST', path, { body, rateType });
  }

  async put<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('PUT', path, { body });
  }

  async delete<T>(path: string): Promise<T> {
    return this.request<T>('DELETE', path);
  }

  private async request<T>(method: string, path: string, options?: RequestOptions): Promise<T> {
    const rateType = options?.rateType ?? 'general';
    await this.rateLimiter.acquire(rateType);

    const url = this.buildUrl(path, options?.params);
    const accessToken = await this.auth.getAccessToken();

    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    };

    const fetchOptions: RequestInit = {
      method,
      headers,
    };

    if (options?.body !== undefined) {
      fetchOptions.body = JSON.stringify(options.body);
    }

    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      if (attempt > 0) {
        this.logger.debug({ attempt, method, path }, 'Retrying request');
      }

      let response: Response;
      try {
        response = await fetch(url, fetchOptions);
      } catch (err: unknown) {
        lastError = err instanceof Error ? err : new Error(String(err));
        if (attempt < MAX_RETRIES) {
          await this.sleep(BACKOFF_BASE_MS * Math.pow(2, attempt));
          continue;
        }
        throw lastError;
      }

      if (response.ok) {
        // Some endpoints (DELETE) may return 204 No Content
        if (response.status === 204) {
          return undefined as T;
        }

        const text = await response.text();
        if (!text) {
          return undefined as T;
        }
        return JSON.parse(text) as T;
      }

      // Handle 429 Too Many Requests
      if (response.status === 429) {
        const retryAfter = response.headers.get('Retry-After');
        const waitMs = retryAfter ? parseInt(retryAfter, 10) * 1_000 : BACKOFF_BASE_MS;
        this.logger.warn({ method, path, waitMs }, 'Rate limited (429), waiting');
        await this.sleep(waitMs);
        continue;
      }

      // 5xx — retry with exponential backoff
      if (response.status >= 500) {
        const backoff = BACKOFF_BASE_MS * Math.pow(2, attempt);
        this.logger.warn({ method, path, status: response.status, backoff }, 'Server error, retrying');
        lastError = await this.buildApiError(response);
        if (attempt < MAX_RETRIES) {
          await this.sleep(backoff);
          continue;
        }
        throw lastError;
      }

      // 4xx (not 429) — fail immediately
      throw await this.buildApiError(response);
    }

    throw lastError ?? new Error('Request failed after max retries');
  }

  private buildUrl(path: string, params?: Record<string, string | number>): string {
    const url = new URL(path, this.baseUrl);

    if (params) {
      for (const [key, value] of Object.entries(params)) {
        url.searchParams.set(key, String(value));
      }
    }

    return url.toString();
  }

  private async buildApiError(response: Response): Promise<SaxoApiError> {
    let errorCode = 'Unknown';
    let message = `HTTP ${response.status}`;

    try {
      const body = (await response.json()) as { ErrorCode?: string; Message?: string };
      errorCode = body.ErrorCode ?? errorCode;
      message = body.Message ?? message;
    } catch {
      // Response body may not be JSON
    }

    return new SaxoApiError(response.status, errorCode, message);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
