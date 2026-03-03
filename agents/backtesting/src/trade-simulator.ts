import type { TradeScenario, BacktestTrade, Candle } from '@rc/types';

export interface OpenTrade {
  scenario: TradeScenario;
  entryPrice: number;
  entryTime: number;
  stopLoss: number;
  takeProfit: number;
  direction: 'long' | 'short';
}

/**
 * Simulates trade execution and position management during a backtest.
 * Handles entry detection (limit order fills) and exit detection
 * (stop loss / take profit hits).
 */
export class TradeSimulator {
  private openTrades: OpenTrade[] = [];
  private closedTrades: BacktestTrade[] = [];

  /**
   * Check if a scenario's limit order would be triggered by a candle.
   *
   * For long trades: entry is triggered when candle low <= entry price
   *   (price dips down to our buy limit).
   * For short trades: entry is triggered when candle high >= entry price
   *   (price rallies up to our sell limit).
   *
   * Returns an OpenTrade if triggered, null otherwise.
   */
  checkEntry(scenario: TradeScenario, candle: Candle): OpenTrade | null {
    const direction = scenario.direction;
    const entry = scenario.entry;
    const primaryTarget = scenario.targets[0];

    if (primaryTarget === undefined) return null;

    let triggered = false;

    if (direction === 'long') {
      // Buy limit: triggered when price dips to or below entry
      triggered = candle.low <= entry;
    } else {
      // Sell limit: triggered when price rallies to or above entry
      triggered = candle.high >= entry;
    }

    if (!triggered) return null;

    const openTrade: OpenTrade = {
      scenario,
      entryPrice: entry,
      entryTime: candle.time,
      stopLoss: scenario.stopLoss,
      takeProfit: primaryTarget,
      direction,
    };

    this.openTrades.push(openTrade);
    return openTrade;
  }

  /**
   * Check if any open trades hit their stop loss or take profit during a candle.
   *
   * Stop loss is checked before take profit (conservative approach):
   * if the candle would hit both, we assume stop loss was hit first.
   *
   * Returns array of trades that were closed during this candle.
   */
  checkExits(candle: Candle, symbol: string): BacktestTrade[] {
    const closed: BacktestTrade[] = [];

    this.openTrades = this.openTrades.filter(trade => {
      let exitPrice: number | null = null;
      let hitStop = false;

      if (trade.direction === 'long') {
        // Stop loss hit: candle low goes at or below stop
        if (candle.low <= trade.stopLoss) {
          exitPrice = trade.stopLoss;
          hitStop = true;
        }
        // Take profit hit: candle high goes at or above target
        // Only if stop was not hit first (conservative)
        if (!hitStop && candle.high >= trade.takeProfit) {
          exitPrice = trade.takeProfit;
        }
      } else {
        // Short trade
        // Stop loss hit: candle high goes at or above stop
        if (candle.high >= trade.stopLoss) {
          exitPrice = trade.stopLoss;
          hitStop = true;
        }
        // Take profit hit: candle low goes at or below target
        if (!hitStop && candle.low <= trade.takeProfit) {
          exitPrice = trade.takeProfit;
        }
      }

      if (exitPrice === null) return true; // keep open

      const riskPerUnit = Math.abs(trade.entryPrice - trade.stopLoss);
      const pnl =
        trade.direction === 'long'
          ? exitPrice - trade.entryPrice
          : trade.entryPrice - exitPrice;
      const rMultiple = riskPerUnit > 0 ? pnl / riskPerUnit : 0;

      const backtestTrade: BacktestTrade = {
        uic: trade.scenario.uic,
        symbol,
        direction: trade.direction,
        entryPrice: trade.entryPrice,
        exitPrice,
        entryTime: trade.entryTime,
        exitTime: candle.time,
        pnl,
        rMultiple,
        confidence: trade.scenario.confidence,
      };

      closed.push(backtestTrade);
      return false; // remove from open trades
    });

    this.closedTrades.push(...closed);
    return closed;
  }

  getOpenTrades(): readonly OpenTrade[] {
    return this.openTrades;
  }

  getClosedTrades(): readonly BacktestTrade[] {
    return this.closedTrades;
  }

  reset(): void {
    this.openTrades = [];
    this.closedTrades = [];
  }
}
