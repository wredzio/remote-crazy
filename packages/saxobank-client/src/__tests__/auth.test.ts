import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Logger } from '@rc/logger';
import { SaxoAuth } from '../auth.js';
import type { AuthConfig, TokenStore } from '../auth.js';

function createMockLogger(): Logger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
    fatal: vi.fn(),
    child: vi.fn().mockReturnThis(),
    level: 'info',
    bindings: vi.fn().mockReturnValue({}),
  } as unknown as Logger;
}

const authConfig: AuthConfig = {
  clientId: 'test-client-id',
  clientSecret: 'test-client-secret',
  tokenUrl: 'https://auth.example.com/token',
  redirectUri: 'https://app.example.com/callback',
};

describe('SaxoAuth', () => {
  let auth: SaxoAuth;
  let logger: ReturnType<typeof createMockLogger>;
  let mockFetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    logger = createMockLogger();
    auth = new SaxoAuth(authConfig, logger);
    mockFetch = vi.fn();
    vi.stubGlobal('fetch', mockFetch);
  });

  afterEach(() => {
    auth.dispose();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('getAccessToken', () => {
    it('returns stored token when valid', async () => {
      const store: TokenStore = {
        accessToken: 'valid-token',
        refreshToken: 'refresh-token',
        expiresAt: Date.now() + 30 * 60 * 1_000, // 30 minutes from now
      };

      auth.setTokens(store);

      const token = await auth.getAccessToken();
      expect(token).toBe('valid-token');
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('triggers refresh when token is expired', async () => {
      const store: TokenStore = {
        accessToken: 'expired-token',
        refreshToken: 'refresh-token',
        expiresAt: Date.now() + 60 * 1_000, // Expires in 1 minute (within 2-minute margin)
      };

      auth.setTokens(store);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          access_token: 'new-token',
          refresh_token: 'new-refresh-token',
          expires_in: 1200,
        }),
      });

      const token = await auth.getAccessToken();
      expect(token).toBe('new-token');
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('throws when no tokens are set', async () => {
      await expect(auth.getAccessToken()).rejects.toThrow(
        'No tokens available',
      );
    });
  });

  describe('token refresh scheduling', () => {
    it('schedules proactive refresh before expiry', async () => {
      const expiresIn = 10 * 60 * 1_000; // 10 minutes
      const store: TokenStore = {
        accessToken: 'token-1',
        refreshToken: 'refresh-1',
        expiresAt: Date.now() + expiresIn,
      };

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          access_token: 'token-2',
          refresh_token: 'refresh-2',
          expires_in: 1200,
        }),
      });

      auth.setTokens(store);

      // The refresh should be scheduled 2 minutes before expiry,
      // i.e., at 8 minutes from now
      expect(mockFetch).not.toHaveBeenCalled();

      // Advance to just before the scheduled refresh (8 minutes)
      await vi.advanceTimersByTimeAsync(8 * 60 * 1_000 - 100);
      expect(mockFetch).not.toHaveBeenCalled();

      // Advance past the scheduled refresh
      await vi.advanceTimersByTimeAsync(200);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it('calls onUpdate callback when tokens are refreshed', async () => {
      const store: TokenStore = {
        accessToken: 'old-token',
        refreshToken: 'old-refresh',
        expiresAt: Date.now() + 60 * 1_000, // about to expire
      };

      const onUpdate = vi.fn();
      auth.onUpdate(onUpdate);
      auth.setTokens(store);

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          access_token: 'updated-token',
          refresh_token: 'updated-refresh',
          expires_in: 1200,
        }),
      });

      await auth.getAccessToken();

      expect(onUpdate).toHaveBeenCalledTimes(1);
      expect(onUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          accessToken: 'updated-token',
          refreshToken: 'updated-refresh',
        }),
      );
    });
  });

  describe('exchangeCode', () => {
    it('exchanges authorization code for tokens', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          access_token: 'new-access',
          refresh_token: 'new-refresh',
          expires_in: 1200,
        }),
      });

      const result = await auth.exchangeCode('auth-code-123');

      expect(result.accessToken).toBe('new-access');
      expect(result.refreshToken).toBe('new-refresh');
      expect(result.expiresAt).toBeGreaterThan(Date.now());

      expect(mockFetch).toHaveBeenCalledWith(
        'https://auth.example.com/token',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        }),
      );
    });

    it('throws on failed code exchange', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 400,
        text: async () => 'invalid_grant',
      });

      await expect(auth.exchangeCode('bad-code')).rejects.toThrow(
        'Token exchange failed',
      );
    });
  });

  describe('dispose', () => {
    it('clears the refresh timer', () => {
      const store: TokenStore = {
        accessToken: 'token',
        refreshToken: 'refresh',
        expiresAt: Date.now() + 30 * 60 * 1_000,
      };

      auth.setTokens(store);
      auth.dispose();

      // Advancing time should not trigger any fetch
      vi.advanceTimersByTime(60 * 60 * 1_000);
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });
});
