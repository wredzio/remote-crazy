import type { Logger } from '@rc/logger';
import type { SaxoAuth } from './auth.js';

export interface PriceUpdate {
  uic: number;
  bid: number;
  ask: number;
  last: number;
  volume: number;
  timestamp: number;
}

interface Subscription {
  uic: number;
  callback: (price: PriceUpdate) => void;
}

let subscriptionCounter = 0;

export class SaxoStreaming {
  private ws: WebSocket | null = null;
  private subscriptions = new Map<string, Subscription>();
  private reconnecting = false;
  private disposed = false;

  constructor(
    private readonly wsUrl: string,
    private readonly auth: SaxoAuth,
    private readonly logger: Logger,
  ) {}

  /** Connect to the SaxoBank WebSocket streaming API. */
  async connect(): Promise<void> {
    const token = await this.auth.getAccessToken();
    const url = `${this.wsUrl}?authorization=${encodeURIComponent(`Bearer ${token}`)}`;

    return new Promise<void>((resolve, reject) => {
      try {
        this.ws = new WebSocket(url);
      } catch (err) {
        reject(err);
        return;
      }

      this.ws.onopen = () => {
        this.logger.info('WebSocket connected');
        this.reconnecting = false;
        resolve();
      };

      this.ws.onmessage = (event: MessageEvent) => {
        this.handleMessage(event);
      };

      this.ws.onerror = (event: Event) => {
        this.logger.error({ event }, 'WebSocket error');
        reject(new Error('WebSocket connection error'));
      };

      this.ws.onclose = () => {
        this.logger.info('WebSocket closed');
        if (!this.disposed) {
          this.attemptReconnect();
        }
      };
    });
  }

  /**
   * Subscribe to price updates for a given UIC.
   * Returns a subscription ID for later unsubscription.
   */
  subscribe(uic: number, callback: (price: PriceUpdate) => void): string {
    const subscriptionId = `sub_${++subscriptionCounter}`;

    this.subscriptions.set(subscriptionId, { uic, callback });

    // Send subscribe message if already connected
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendSubscribe(subscriptionId, uic);
    }

    return subscriptionId;
  }

  /** Unsubscribe from price updates. */
  unsubscribe(subscriptionId: string): void {
    const sub = this.subscriptions.get(subscriptionId);
    if (!sub) return;

    this.subscriptions.delete(subscriptionId);

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          ReferenceId: subscriptionId,
          Action: 'Unsubscribe',
        }),
      );
    }
  }

  /** Disconnect and clean up. */
  disconnect(): void {
    this.disposed = true;
    this.subscriptions.clear();

    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  private sendSubscribe(referenceId: string, uic: number): void {
    if (!this.ws) return;

    this.ws.send(
      JSON.stringify({
        ReferenceId: referenceId,
        Arguments: {
          Uic: uic,
          AssetType: 'Stock',
        },
      }),
    );
  }

  private handleMessage(event: MessageEvent): void {
    try {
      const data = JSON.parse(String(event.data)) as {
        ReferenceId?: string;
        Data?: {
          Uic?: number;
          Quote?: {
            Bid?: number;
            Ask?: number;
            Last?: number;
          };
          LastTradedVolume?: number;
          LastUpdated?: string;
        };
      };

      if (!data.ReferenceId || !data.Data) return;

      const sub = this.subscriptions.get(data.ReferenceId);
      if (!sub) return;

      const quote = data.Data.Quote;
      const update: PriceUpdate = {
        uic: data.Data.Uic ?? sub.uic,
        bid: quote?.Bid ?? 0,
        ask: quote?.Ask ?? 0,
        last: quote?.Last ?? 0,
        volume: data.Data.LastTradedVolume ?? 0,
        timestamp: data.Data.LastUpdated
          ? new Date(data.Data.LastUpdated).getTime()
          : Date.now(),
      };

      sub.callback(update);
    } catch (err) {
      this.logger.error({ err }, 'Failed to parse WebSocket message');
    }
  }

  private attemptReconnect(): void {
    if (this.reconnecting || this.disposed) return;
    this.reconnecting = true;

    this.logger.info('Attempting WebSocket reconnect in 5s');

    setTimeout(() => {
      if (this.disposed) return;

      this.connect()
        .then(() => {
          // Re-subscribe to all active subscriptions
          for (const [id, sub] of this.subscriptions) {
            this.sendSubscribe(id, sub.uic);
          }
        })
        .catch((err: unknown) => {
          this.logger.error({ err }, 'Reconnect failed, retrying');
          this.reconnecting = false;
          this.attemptReconnect();
        });
    }, 5_000);
  }
}
