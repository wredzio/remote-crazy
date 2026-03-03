import type {
  BacktestConfig,
  BacktestResult,
  SDAlgorithmConfig,
  DataProvider,
} from '@rc/types';
import type { SDAlgorithmFull } from '@rc/sd-algorithm';
import type { Logger } from '@rc/logger';

import { HistoricalReplayer } from './historical-replayer.js';
import { TradeSimulator } from './trade-simulator.js';
import { MetricsCalculator } from './metrics-calculator.js';

/**
 * Walk-forward backtesting engine.
 *
 * Iterates through historical data bar-by-bar, running the S&D algorithm
 * at each step with only the data that would have been available at that
 * point in time. Trade entries and exits are simulated realistically.
 */
export class BacktestEngine {
  constructor(
    private dataProvider: DataProvider,
    private sdAlgorithm: SDAlgorithmFull,
    private logger: Logger,
  ) {}

  async run(
    config: BacktestConfig,
    sdConfig: SDAlgorithmConfig,
  ): Promise<BacktestResult> {
    this.logger.info(
      {
        start: config.startDate.toISOString(),
        end: config.endDate.toISOString(),
        uics: config.uics.length,
        capital: config.initialCapital,
      },
      'Backtest started',
    );

    const replayer = new HistoricalReplayer(this.dataProvider);
    const simulator = new TradeSimulator();

    // Walk-forward approach:
    // For each UIC, iterate through daily timestamps and:
    //  1. Get historical candles up to that point
    //  2. Check exits on today's candle for any open positions
    //  3. Run S&D analysis with historical data
    //  4. Check if any new scenarios get triggered as entries

    for (const uic of config.uics) {
      const timestamps = await replayer.getTimestamps(
        uic,
        config.startDate,
        config.endDate,
      );

      // Pre-fetch instrument info for this UIC
      const instruments = await this.dataProvider.getInstruments();
      const instrument = instruments.find(i => i.uic === uic);
      const symbol = instrument?.symbol ?? String(uic);

      for (const timestamp of timestamps) {
        const date = new Date(timestamp);

        // Get historical candles up to this point on multiple timeframes
        const [daily, fourHour, oneHour] = await Promise.all([
          replayer.getCandlesUpTo(uic, 1440, 300, date),
          replayer.getCandlesUpTo(uic, 240, 500, date),
          replayer.getCandlesUpTo(uic, 60, 500, date),
        ]);

        // Skip if not enough data for meaningful analysis
        if (daily.candles.length < 50) continue;

        // Check exits on today's candle
        const todayCandle = daily.candles[daily.candles.length - 1]!;
        simulator.checkExits(todayCandle, symbol);

        // Run S&D analysis with only historical data visible up to this point
        const scenarios = this.sdAlgorithm.analyze(
          daily,
          fourHour,
          oneHour,
          sdConfig,
        );

        // Check if any new scenarios are triggered as entries
        for (const scenario of scenarios) {
          simulator.checkEntry(scenario, todayCandle);
        }
      }
    }

    // Calculate final metrics from all closed trades
    const trades = simulator.getClosedTrades();
    const metrics = MetricsCalculator.calculate(trades, config.initialCapital);
    const equityCurve = MetricsCalculator.buildEquityCurve(
      trades,
      config.initialCapital,
    );

    const result: BacktestResult = { config, metrics, trades, equityCurve };

    this.logger.info(
      {
        totalTrades: metrics.totalTrades,
        winRate: metrics.winRate,
        profitFactor: metrics.profitFactor,
        sharpeRatio: metrics.sharpeRatio,
        maxDrawdownPct: metrics.maxDrawdownPercent,
        totalReturnPct: metrics.totalReturnPercent,
      },
      'Backtest completed',
    );

    return result;
  }
}
