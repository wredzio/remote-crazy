import type { TradeScenario } from '@rc/types';
import type { Logger } from '@rc/logger';
import type { NotionTradeDB } from './notion-trade-db.js';

export class NotionPoller {
  private interval: ReturnType<typeof setInterval> | null = null;
  private onApproved?: (scenarios: TradeScenario[]) => void;

  constructor(
    private db: NotionTradeDB,
    private pollingIntervalMs: number,
    private logger: Logger,
  ) {}

  /**
   * Start polling for approved scenarios.
   * The callback is invoked whenever at least one approved scenario is found.
   */
  start(callback: (scenarios: TradeScenario[]) => void): void {
    this.onApproved = callback;
    this.interval = setInterval(
      () => void this.poll(),
      this.pollingIntervalMs,
    );
    this.logger.info(
      { intervalMs: this.pollingIntervalMs },
      'Notion poller started',
    );
  }

  /**
   * Stop polling.
   */
  stop(): void {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
    this.logger.info('Notion poller stopped');
  }

  private async poll(): Promise<void> {
    try {
      const approved = await this.db.getByStatus('approved');
      if (approved.length > 0) {
        this.logger.info(
          { count: approved.length },
          'Found approved scenarios',
        );
        this.onApproved?.(approved);
      }
    } catch (err) {
      this.logger.error({ err }, 'Notion polling error');
    }
  }
}
