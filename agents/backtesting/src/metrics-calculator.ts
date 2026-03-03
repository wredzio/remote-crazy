import type { BacktestMetrics, BacktestTrade, EquityPoint } from '@rc/types';

/**
 * Calculates performance metrics from a set of completed backtest trades.
 * All methods are static — no instance state is needed.
 */
export class MetricsCalculator {
  /**
   * Calculate all backtest metrics from a list of closed trades.
   */
  static calculate(
    trades: readonly BacktestTrade[],
    initialCapital: number,
  ): BacktestMetrics {
    const totalTrades = trades.length;

    if (totalTrades === 0) {
      return {
        totalTrades: 0,
        winRate: 0,
        profitFactor: 0,
        sharpeRatio: 0,
        maxDrawdown: 0,
        maxDrawdownPercent: 0,
        expectancy: 0,
        averageRR: 0,
        totalReturn: 0,
        totalReturnPercent: 0,
      };
    }

    const wins = trades.filter(t => t.pnl > 0);
    const losses = trades.filter(t => t.pnl <= 0);

    const winRate = wins.length / totalTrades;

    const grossProfit = wins.reduce((sum, t) => sum + t.pnl, 0);
    const grossLoss = Math.abs(losses.reduce((sum, t) => sum + t.pnl, 0));
    const profitFactor = grossLoss === 0 ? Infinity : grossProfit / grossLoss;

    const totalReturn = trades.reduce((sum, t) => sum + t.pnl, 0);
    const totalReturnPercent = (totalReturn / initialCapital) * 100;

    const averageRR =
      trades.reduce((sum, t) => sum + t.rMultiple, 0) / totalTrades;
    const expectancy =
      trades.reduce((sum, t) => sum + t.pnl, 0) / totalTrades;

    // Sharpe ratio (annualized, assuming ~252 trading days)
    const returns = trades.map(t => t.pnl / initialCapital);
    const avgReturn =
      returns.reduce((s, r) => s + r, 0) / returns.length;
    const stdDev = Math.sqrt(
      returns.reduce((s, r) => s + (r - avgReturn) ** 2, 0) / returns.length,
    );
    const sharpeRatio =
      stdDev === 0 ? 0 : (avgReturn / stdDev) * Math.sqrt(252);

    // Max drawdown from equity curve
    const equityCurve = MetricsCalculator.buildEquityCurve(
      trades,
      initialCapital,
    );
    let maxDrawdown = 0;
    let maxDrawdownPercent = 0;
    let peak = initialCapital;

    for (const point of equityCurve) {
      if (point.equity > peak) peak = point.equity;
      const dd = peak - point.equity;
      const ddPct = (dd / peak) * 100;
      if (dd > maxDrawdown) maxDrawdown = dd;
      if (ddPct > maxDrawdownPercent) maxDrawdownPercent = ddPct;
    }

    return {
      totalTrades,
      winRate,
      profitFactor,
      sharpeRatio,
      maxDrawdown,
      maxDrawdownPercent,
      expectancy,
      averageRR,
      totalReturn,
      totalReturnPercent,
    };
  }

  /**
   * Build an equity curve from trade results and initial capital.
   * Each point represents the account equity after a trade closes.
   */
  static buildEquityCurve(
    trades: readonly BacktestTrade[],
    initialCapital: number,
  ): EquityPoint[] {
    let equity = initialCapital;
    let peak = initialCapital;

    return trades.map(trade => {
      equity += trade.pnl;
      if (equity > peak) peak = equity;
      const drawdown = peak - equity;
      return { time: trade.exitTime, equity, drawdown };
    });
  }
}
