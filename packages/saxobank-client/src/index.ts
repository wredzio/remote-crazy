export { SaxoBankClient } from './client.js';
export type { SaxoBankConfig } from './client.js';

export { SaxoAuth } from './auth.js';
export type { TokenStore, AuthConfig } from './auth.js';

export { RateLimiter } from './rate-limiter.js';

export { SaxoHttpClient, SaxoApiError } from './http-client.js';

export { InstrumentsEndpoint } from './endpoints/instruments.js';
export { ChartsEndpoint } from './endpoints/charts.js';
export { OrdersEndpoint } from './endpoints/orders.js';
export type {
  PlaceOrderRequest,
  PlaceOrderResponse,
  ModifyOrderRequest,
  SaxoOrder,
} from './endpoints/orders.js';
export { PositionsEndpoint } from './endpoints/positions.js';
export type { SaxoPosition } from './endpoints/positions.js';

export { SaxoStreaming } from './streaming.js';
export type { PriceUpdate } from './streaming.js';
