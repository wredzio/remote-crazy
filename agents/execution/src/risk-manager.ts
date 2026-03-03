import type { TradeScenario } from '@rc/types';
import type { Logger } from '@rc/logger';

export interface RiskConfig {
  maxRiskPercent: number; // max risk per trade as % of account equity
  maxPositions: number; // max simultaneous positions
  accountEquity: number; // current account equity
}

export class RiskManager {
  constructor(
    private config: RiskConfig,
    private logger: Logger,
  ) {}

  /** Calculate position size based on risk parameters. */
  calculatePositionSize(scenario: TradeScenario): number {
    const riskAmount =
      this.config.accountEquity * (this.config.maxRiskPercent / 100);
    const distanceToStop = Math.abs(scenario.entry - scenario.stopLoss);
    if (distanceToStop === 0) return 0;
    const positionSize = Math.floor(riskAmount / distanceToStop);
    this.logger.debug(
      {
        riskAmount,
        distanceToStop,
        positionSize,
      },
      'Position size calculated',
    );
    return positionSize;
  }

  /** Check if we can open a new position. */
  canOpenPosition(currentPositions: number): boolean {
    return currentPositions < this.config.maxPositions;
  }

  /** Validate a scenario meets risk criteria. */
  validateScenario(
    scenario: TradeScenario,
  ): { valid: boolean; reason?: string } {
    if (scenario.riskReward < 2.0) {
      return { valid: false, reason: `R:R too low: ${scenario.riskReward}` };
    }
    const positionSize = this.calculatePositionSize(scenario);
    if (positionSize <= 0) {
      return { valid: false, reason: 'Position size is zero' };
    }
    return { valid: true };
  }

  /** Update account equity for position sizing recalculations. */
  updateEquity(newEquity: number): void {
    this.config.accountEquity = newEquity;
  }
}
