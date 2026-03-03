import type { Logger } from '@rc/logger';

export interface TokenStore {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // Unix timestamp ms
}

export interface AuthConfig {
  clientId: string;
  clientSecret: string;
  tokenUrl: string;
  redirectUri: string;
}

/** How many ms before expiry to proactively refresh. */
const REFRESH_MARGIN_MS = 2 * 60 * 1_000; // 2 minutes

export class SaxoAuth {
  private tokenStore: TokenStore | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private onTokenUpdate?: (store: TokenStore) => void;

  constructor(
    private config: AuthConfig,
    private logger: Logger,
  ) {}

  /** Set initial tokens (e.g., loaded from disk). */
  setTokens(store: TokenStore): void {
    this.tokenStore = store;
    this.scheduleRefresh();
  }

  /** Register callback invoked whenever tokens are refreshed. */
  onUpdate(callback: (store: TokenStore) => void): void {
    this.onTokenUpdate = callback;
  }

  /**
   * Get a valid access token.
   * If the current token is expired or about to expire, refresh first.
   */
  async getAccessToken(): Promise<string> {
    if (!this.tokenStore) {
      throw new Error('No tokens available. Call setTokens() or exchangeCode() first.');
    }

    if (!this.isTokenValid()) {
      await this.performRefresh();
    }

    return this.tokenStore.accessToken;
  }

  /** Exchange an authorization code for tokens. */
  async exchangeCode(code: string): Promise<TokenStore> {
    this.logger.info('Exchanging authorization code for tokens');

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
      redirect_uri: this.config.redirectUri,
    });

    const response = await fetch(this.config.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Token exchange failed (${response.status}): ${text}`);
    }

    const data = (await response.json()) as {
      access_token: string;
      refresh_token: string;
      expires_in: number;
    };

    const store: TokenStore = {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: Date.now() + data.expires_in * 1_000,
    };

    this.tokenStore = store;
    this.onTokenUpdate?.(store);
    this.scheduleRefresh();

    return store;
  }

  /** Force a token refresh. */
  async refresh(): Promise<void> {
    await this.performRefresh();
  }

  /** Stop the proactive refresh timer. */
  dispose(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  /** Is the current token still valid (not expired, with margin)? */
  private isTokenValid(): boolean {
    if (!this.tokenStore) return false;
    return Date.now() < this.tokenStore.expiresAt - REFRESH_MARGIN_MS;
  }

  /** Schedule a proactive refresh 2 minutes before expiry. */
  private scheduleRefresh(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }

    if (!this.tokenStore) return;

    const delay = this.tokenStore.expiresAt - Date.now() - REFRESH_MARGIN_MS;
    if (delay <= 0) {
      // Already past the refresh point; refresh on next getAccessToken()
      return;
    }

    this.refreshTimer = setTimeout(() => {
      this.performRefresh().catch((err: unknown) => {
        this.logger.error({ err }, 'Proactive token refresh failed');
      });
    }, delay);

    // Avoid keeping the Node process alive solely for this timer
    if (this.refreshTimer && typeof this.refreshTimer === 'object' && 'unref' in this.refreshTimer) {
      this.refreshTimer.unref();
    }
  }

  /** Actual refresh implementation. */
  private async performRefresh(): Promise<void> {
    if (!this.tokenStore) {
      throw new Error('No tokens available to refresh');
    }

    this.logger.info('Refreshing OAuth2 access token');

    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: this.tokenStore.refreshToken,
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
      redirect_uri: this.config.redirectUri,
    });

    const response = await fetch(this.config.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Token refresh failed (${response.status}): ${text}`);
    }

    const data = (await response.json()) as {
      access_token: string;
      refresh_token: string;
      expires_in: number;
    };

    this.tokenStore = {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: Date.now() + data.expires_in * 1_000,
    };

    this.onTokenUpdate?.(this.tokenStore);
    this.scheduleRefresh();

    this.logger.info('Token refreshed successfully');
  }
}
