import type { Logger } from '@rc/logger';
import { SaxoAuth } from './auth.js';
import type { AuthConfig, TokenStore } from './auth.js';
import { RateLimiter } from './rate-limiter.js';
import { SaxoHttpClient } from './http-client.js';
import { InstrumentsEndpoint } from './endpoints/instruments.js';
import { ChartsEndpoint } from './endpoints/charts.js';
import { OrdersEndpoint } from './endpoints/orders.js';
import { PositionsEndpoint } from './endpoints/positions.js';
import { SaxoStreaming } from './streaming.js';

/** Config type matching what comes from @rc/config saxoBankSchema. */
export interface SaxoBankConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  baseUrl: string;
  authUrl: string;
  tokenUrl: string;
  wsUrl: string;
}

export class SaxoBankClient {
  readonly auth: SaxoAuth;
  readonly instruments: InstrumentsEndpoint;
  readonly charts: ChartsEndpoint;
  readonly orders: OrdersEndpoint;
  readonly positions: PositionsEndpoint;
  readonly streaming: SaxoStreaming;

  private readonly rateLimiter: RateLimiter;
  private readonly httpClient: SaxoHttpClient;

  constructor(config: SaxoBankConfig, logger: Logger) {
    const authConfig: AuthConfig = {
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      tokenUrl: config.tokenUrl,
      redirectUri: config.redirectUri,
    };

    this.auth = new SaxoAuth(authConfig, logger.child({ component: 'saxo-auth' }));
    this.rateLimiter = new RateLimiter();
    this.httpClient = new SaxoHttpClient(
      config.baseUrl,
      this.auth,
      this.rateLimiter,
      logger.child({ component: 'saxo-http' }),
    );

    this.instruments = new InstrumentsEndpoint(this.httpClient);
    this.charts = new ChartsEndpoint(this.httpClient);
    this.orders = new OrdersEndpoint(this.httpClient);
    this.positions = new PositionsEndpoint(this.httpClient);
    this.streaming = new SaxoStreaming(
      config.wsUrl,
      this.auth,
      logger.child({ component: 'saxo-ws' }),
    );
  }

  /** Set initial tokens, e.g., loaded from persistent storage. */
  setTokens(store: TokenStore): void {
    this.auth.setTokens(store);
  }

  /** Clean up timers and WebSocket connections. */
  dispose(): void {
    this.auth.dispose();
    this.streaming.disconnect();
  }
}
