import { describe, it, expect } from 'vitest';
import { MetricsCalculator } from '../metrics-calculator.js';
import type { BacktestTrade } from '@rc/types';

function makeTrade(overrides: Partial<BacktestTrade> = {}): BacktestTrade {
  return {
    uic: 42,
    symbol: 'TEST',
    direction: 'long',
    entryPrice: 100,
    exitPrice: 110,
    entryTime: 1000,
    exitTime: 2000,
    pnl: 10,
    rMultiple: 2,
    confidence: 80,
    ...overrides,
  };
}

describe('MetricsCalculator', () => {
  describe('calculate', () => {
    it('returns zero metrics for zero trades', () => {
      const metrics = MetricsCalculator.calculate([], 10_000);

      expect(metrics.totalTrades).toBe(0);
      expect(metrics.winRate).toBe(0);
      expect(metrics.profitFactor).toBe(0);
      expect(metrics.sharpeRatio).toBe(0);
      expect(metrics.maxDrawdown).toBe(0);
      expect(metrics.maxDrawdownPercent).toBe(0);
      expect(metrics.expectancy).toBe(0);
      expect(metrics.averageRR).toBe(0);
      expect(metrics.totalReturn).toBe(0);
      expect(metrics.totalReturnPercent).toBe(0);
    });

    it('calculates win rate correctly (3 wins, 2 losses = 60%)', () => {
      const trades: BacktestTrade[] = [
        makeTrade({ pnl: 10, rMultiple: 2 }),
        makeTrade({ pnl: -5, rMultiple: -1 }),
        makeTrade({ pnl: 15, rMultiple: 3 }),
        makeTrade({ pnl: -5, rMultiple: -1 }),
        makeTrade({ pnl: 20, rMultiple: 4 }),
      ];

      const metrics = MetricsCalculator.calculate(trades, 10_000);

      expect(metrics.totalTrades).toBe(5);
      expect(metrics.winRate).toBeCloseTo(0.6, 5);
    });

    it('calculates profit factor correctly (gross profit / gross loss)', () => {
      const trades: BacktestTrade[] = [
        makeTrade({ pnl: 100, rMultiple: 2 }),
        makeTrade({ pnl: -50, rMultiple: -1 }),
        makeTrade({ pnl: 200, rMultiple: 4 }),
        makeTrade({ pnl: -50, rMultiple: -1 }),
      ];

      const metrics = MetricsCalculator.calculate(trades, 10_000);

      // grossProfit = 300, grossLoss = 100 => profitFactor = 3.0
      expect(metrics.profitFactor).toBeCloseTo(3.0, 5);
    });

    it('returns Infinity profit factor when no losses', () => {
      const trades: BacktestTrade[] = [
        makeTrade({ pnl: 100, rMultiple: 2 }),
        makeTrade({ pnl: 50, rMultiple: 1 }),
      ];

      const metrics = MetricsCalculator.calculate(trades, 10_000);
      expect(metrics.profitFactor).toBe(Infinity);
    });

    it('calculates positive Sharpe ratio for profitable strategy', () => {
      // All positive trades with consistent returns -> positive Sharpe
      const trades: BacktestTrade[] = [
        makeTrade({ pnl: 100, rMultiple: 2, exitTime: 1000 }),
        makeTrade({ pnl: 150, rMultiple: 3, exitTime: 2000 }),
        makeTrade({ pnl: 120, rMultiple: 2.4, exitTime: 3000 }),
        makeTrade({ pnl: 130, rMultiple: 2.6, exitTime: 4000 }),
      ];

      const metrics = MetricsCalculator.calculate(trades, 10_000);
      expect(metrics.sharpeRatio).toBeGreaterThan(0);
    });

    it('calculates max drawdown correctly', () => {
      // Equity: 10000 -> 10100 -> 10000 -> 9900 -> 10200
      // Peak at 10100, drawdown to 9900 = 200 absolute, ~1.98%
      const trades: BacktestTrade[] = [
        makeTrade({ pnl: 100, rMultiple: 2, exitTime: 1000 }),
        makeTrade({ pnl: -100, rMultiple: -1, exitTime: 2000 }),
        makeTrade({ pnl: -100, rMultiple: -1, exitTime: 3000 }),
        makeTrade({ pnl: 300, rMultiple: 3, exitTime: 4000 }),
      ];

      const metrics = MetricsCalculator.calculate(trades, 10_000);

      expect(metrics.maxDrawdown).toBeCloseTo(200, 5);
      expect(metrics.maxDrawdownPercent).toBeCloseTo((200 / 10100) * 100, 5);
    });

    it('calculates expectancy correctly', () => {
      const trades: BacktestTrade[] = [
        makeTrade({ pnl: 100, rMultiple: 2 }),
        makeTrade({ pnl: -50, rMultiple: -1 }),
        makeTrade({ pnl: 200, rMultiple: 4 }),
      ];

      const metrics = MetricsCalculator.calculate(trades, 10_000);

      // expectancy = (100 + -50 + 200) / 3 = 250 / 3
      expect(metrics.expectancy).toBeCloseTo(250 / 3, 5);
    });

    it('calculates total return and total return percent', () => {
      const trades: BacktestTrade[] = [
        makeTrade({ pnl: 500, rMultiple: 2 }),
        makeTrade({ pnl: -200, rMultiple: -1 }),
        makeTrade({ pnl: 300, rMultiple: 1.5 }),
      ];

      const metrics = MetricsCalculator.calculate(trades, 10_000);

      expect(metrics.totalReturn).toBeCloseTo(600, 5);
      expect(metrics.totalReturnPercent).toBeCloseTo(6.0, 5);
    });

    it('calculates average R-multiple', () => {
      const trades: BacktestTrade[] = [
        makeTrade({ pnl: 100, rMultiple: 2 }),
        makeTrade({ pnl: -50, rMultiple: -1 }),
        makeTrade({ pnl: 200, rMultiple: 4 }),
      ];

      const metrics = MetricsCalculator.calculate(trades, 10_000);

      // averageRR = (2 + -1 + 4) / 3 = 5/3
      expect(metrics.averageRR).toBeCloseTo(5 / 3, 5);
    });
  });

  describe('buildEquityCurve', () => {
    it('builds equity curve correctly from trades', () => {
      const trades: BacktestTrade[] = [
        makeTrade({ pnl: 100, exitTime: 1000 }),
        makeTrade({ pnl: -50, exitTime: 2000 }),
        makeTrade({ pnl: 200, exitTime: 3000 }),
      ];

      const curve = MetricsCalculator.buildEquityCurve(trades, 10_000);

      expect(curve).toHaveLength(3);

      // After first trade: equity = 10100, peak = 10100, dd = 0
      expect(curve[0]!.time).toBe(1000);
      expect(curve[0]!.equity).toBeCloseTo(10_100, 5);
      expect(curve[0]!.drawdown).toBeCloseTo(0, 5);

      // After second trade: equity = 10050, peak = 10100, dd = 50
      expect(curve[1]!.time).toBe(2000);
      expect(curve[1]!.equity).toBeCloseTo(10_050, 5);
      expect(curve[1]!.drawdown).toBeCloseTo(50, 5);

      // After third trade: equity = 10250, peak = 10250, dd = 0
      expect(curve[2]!.time).toBe(3000);
      expect(curve[2]!.equity).toBeCloseTo(10_250, 5);
      expect(curve[2]!.drawdown).toBeCloseTo(0, 5);
    });

    it('returns empty array for no trades', () => {
      const curve = MetricsCalculator.buildEquityCurve([], 10_000);
      expect(curve).toHaveLength(0);
    });
  });
});
