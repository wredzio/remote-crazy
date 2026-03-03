import type { TradeScenario, TypedEventBus, Order } from '@rc/types';
import type { Logger } from '@rc/logger';
import type { RiskManager } from './risk-manager.js';
import type { OrderBuilder } from './order-builder.js';

/**
 * Interface for the SaxoBank order service methods we need.
 * Decoupled from the actual client so we can mock in tests.
 */
export interface OrderService {
  place(request: {
    uic: number;
    direction: 'long' | 'short';
    type: string;
    price: number;
    quantity: number;
    stopLoss: number;
    takeProfit: number;
  }): Promise<{ orderId: string }>;
  cancel(orderId: string): Promise<void>;
}

/** Auto-executes scenarios immediately without human approval. */
export class AutoExecutor {
  constructor(
    private orderService: OrderService,
    private riskManager: RiskManager,
    private orderBuilder: OrderBuilder,
    private eventBus: TypedEventBus,
    private logger: Logger,
  ) {}

  async executeScenarios(
    scenarios: readonly TradeScenario[],
  ): Promise<Order[]> {
    const orders: Order[] = [];
    let currentPositions = 0;

    for (const scenario of scenarios) {
      // Check risk limits
      if (!this.riskManager.canOpenPosition(currentPositions)) {
        this.logger.info(
          'Max positions reached, skipping remaining scenarios',
        );
        break;
      }

      const validation = this.riskManager.validateScenario(scenario);
      if (!validation.valid) {
        this.logger.info(
          { symbol: scenario.symbol, reason: validation.reason },
          'Scenario failed validation',
        );
        continue;
      }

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
        orders.push(placedOrder);
        currentPositions++;

        this.eventBus.emit('order:placed', {
          order: placedOrder,
          timestamp: Date.now(),
        });
        this.logger.info(
          { symbol: scenario.symbol, orderId: result.orderId },
          'Order placed',
        );
      } catch (err) {
        this.logger.error(
          { symbol: scenario.symbol, err },
          'Failed to place order',
        );
      }
    }

    return orders;
  }

  /** Listen for scenarios:ready events and auto-execute. */
  listen(): void {
    this.eventBus.on('scenarios:ready', async (payload) => {
      await this.executeScenarios(payload.scenarios);
    });
  }
}
