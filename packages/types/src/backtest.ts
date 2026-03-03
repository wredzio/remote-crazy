export interface BacktestConfig {
  readonly startDate: Date;
  readonly endDate: Date;
  readonly initialCapital: number;
  readonly uics: readonly number[];
  readonly walkForwardSplit: number; // 0.7 = 70% in-sample, 30% out-of-sample
}

export interface BacktestResult {
  readonly config: BacktestConfig;
  readonly metrics: BacktestMetrics;
  readonly trades: readonly BacktestTrade[];
  readonly equityCurve: readonly EquityPoint[];
}

export interface BacktestMetrics {
  readonly totalTrades: number;
  readonly winRate: number;
  readonly profitFactor: number;
  readonly sharpeRatio: number;
  readonly maxDrawdown: number;
  readonly maxDrawdownPercent: number;
  readonly expectancy: number;
  readonly averageRR: number;
  readonly totalReturn: number;
  readonly totalReturnPercent: number;
}

export interface BacktestTrade {
  readonly uic: number;
  readonly symbol: string;
  readonly direction: 'long' | 'short';
  readonly entryPrice: number;
  readonly exitPrice: number;
  readonly entryTime: number;
  readonly exitTime: number;
  readonly pnl: number;
  readonly rMultiple: number;
  readonly confidence: number;
}

export interface EquityPoint {
  readonly time: number;
  readonly equity: number;
  readonly drawdown: number;
}
