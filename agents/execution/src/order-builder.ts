import type { TradeScenario, Order } from '@rc/types';

/** Build order objects from trade scenarios. */
export class OrderBuilder {
  /** Build a limit order from a scenario with calculated position size. */
  buildLimitOrder(scenario: TradeScenario, quantity: number): Order {
    return {
      id: crypto.randomUUID(),
      scenarioId: scenario.id,
      uic: scenario.uic,
      direction: scenario.direction,
      type: 'Limit',
      price: scenario.entry,
      quantity,
      stopLoss: scenario.stopLoss,
      takeProfit: scenario.targets[0] ?? 0,
      status: 'pending',
    };
  }

  /** Build a market order (for immediate execution). */
  buildMarketOrder(scenario: TradeScenario, quantity: number): Order {
    return {
      id: crypto.randomUUID(),
      scenarioId: scenario.id,
      uic: scenario.uic,
      direction: scenario.direction,
      type: 'Market',
      price: scenario.entry,
      quantity,
      stopLoss: scenario.stopLoss,
      takeProfit: scenario.targets[0] ?? 0,
      status: 'pending',
    };
  }
}
