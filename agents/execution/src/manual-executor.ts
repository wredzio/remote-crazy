import type { TradeScenario, TradeAnalysis, TypedEventBus, Order } from '@rc/types';
import type { Logger } from '@rc/logger';
import type { OrderService } from './auto-executor.js';
import type { RiskManager } from './risk-manager.js';
import type { OrderBuilder } from './order-builder.js';

/** Manual executor: pushes scenarios to Notion, polls for approvals, then executes. */
export class ManualExecutor {
  constructor(
    private notionDb: {
      createScenario(s: TradeScenario): Promise<string>;
      addAnalysisContent(
        pageId: string,
        analysis: TradeAnalysis,
      ): Promise<void>;
    },
    private notionPoller: {
      start(callback: (scenarios: TradeScenario[]) => void): void;
      stop(): void;
    },
    private orderService: OrderService,
    private riskManager: RiskManager,
    private orderBuilder: OrderBuilder,
    private eventBus: TypedEventBus,
    private logger: Logger,
  ) {}

  /** Push scenarios to Notion for manual review. */
  async pushToNotion(scenarios: readonly TradeScenario[]): Promise<void> {
    for (const scenario of scenarios) {
      try {
        const pageId = await this.notionDb.createScenario(scenario);
        await this.notionDb.addAnalysisContent(pageId, scenario.analysis);
        this.logger.info(
          { symbol: scenario.symbol, pageId },
          'Scenario pushed to Notion',
        );
      } catch (err) {
        this.logger.error(
          { symbol: scenario.symbol, err },
          'Failed to push to Notion',
        );
      }
    }
  }

  /** Start polling Notion for approved scenarios. */
  startPolling(): void {
    this.notionPoller.start(async (approved) => {
      this.logger.info({ count: approved.length }, 'Approved scenarios received');
      // Execute approved scenarios using the same order flow
      for (const scenario of approved) {
        const validation = this.riskManager.validateScenario(scenario);
        if (!validation.valid) continue;

        try {
          const quantity = this.riskManager.calculatePositionSize(scenario);
          const order = this.orderBuilder.buildLimitOrder(scenario, quantity);

          const result = await this.orderService.place({
            uic: order.uic,
            direction: order.direction,
            type: order.type,
            price: order.price,
            quantity: order.quantity,
            stopLoss: order.stopLoss,
            takeProfit: order.takeProfit,
          });

          const placedOrder: Order = {
            ...order,
            status: 'pending',
            saxoOrderId: result.orderId,
          };
          this.eventBus.emit('order:placed', {
            order: placedOrder,
            timestamp: Date.now(),
          });
          this.logger.info(
            { symbol: scenario.symbol, orderId: result.orderId },
            'Approved order placed',
          );
        } catch (err) {
          this.logger.error(
            { symbol: scenario.symbol, err },
            'Failed to place approved order',
          );
        }
      }
    });
  }

  /** Stop polling Notion. */
  stopPolling(): void {
    this.notionPoller.stop();
  }

  /** Listen for scenarios:ready, push to Notion. */
  listen(): void {
    this.eventBus.on('scenarios:ready', async (payload) => {
      await this.pushToNotion(payload.scenarios);
    });
  }
}
