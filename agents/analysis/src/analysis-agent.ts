import type { DataProvider, SDAlgorithmConfig, TypedEventBus, WatchlistItem, TradeScenario } from '@rc/types';
import type { SDAlgorithmFull } from '@rc/sd-algorithm';
import type { Logger } from '@rc/logger';

export class AnalysisAgent {
  constructor(
    private dataProvider: DataProvider,
    private sdAlgorithm: SDAlgorithmFull,
    private sdConfig: SDAlgorithmConfig,
    private eventBus: TypedEventBus,
    private logger: Logger,
  ) {}

  /** Analyze a list of watchlist items (typically called after watchlist:ready event). */
  async analyzeWatchlist(items: readonly WatchlistItem[]): Promise<TradeScenario[]> {
    this.logger.info({ count: items.length }, 'Analysis agent started');
    const startTime = Date.now();

    const allScenarios: TradeScenario[] = [];

    for (const item of items) {
      try {
        const scenarios = await this.analyzeInstrument(item);
        allScenarios.push(...scenarios);
        this.logger.info({
          symbol: item.symbol,
          scenarios: scenarios.length,
        }, 'Instrument analyzed');
      } catch (err) {
        this.logger.error({ symbol: item.symbol, err }, 'Failed to analyze instrument');
      }
    }

    // Sort all scenarios by confidence descending
    allScenarios.sort((a, b) => b.confidence - a.confidence);

    const duration = Date.now() - startTime;
    this.logger.info({
      analyzed: items.length,
      scenarios: allScenarios.length,
      durationMs: duration,
    }, 'Analysis completed');

    // Emit scenarios:ready event
    this.eventBus.emit('scenarios:ready', {
      scenarios: allScenarios,
      timestamp: Date.now(),
    });

    return allScenarios;
  }

  private async analyzeInstrument(item: WatchlistItem): Promise<TradeScenario[]> {
    // Fetch candles for all three timeframes
    const [daily, fourHour, oneHour] = await Promise.all([
      this.dataProvider.getCandles(item.uic, 1440, 300),  // ~1 year of daily
      this.dataProvider.getCandles(item.uic, 240, 500),   // ~3 months of 4H
      this.dataProvider.getCandles(item.uic, 60, 500),    // ~3 weeks of 1H
    ]);

    // Run full multi-TF S&D analysis
    return this.sdAlgorithm.analyze(daily, fourHour, oneHour, this.sdConfig);
  }

  /** Set up event-driven analysis (listen for watchlist:ready). */
  listen(): void {
    this.eventBus.on('watchlist:ready', async (payload) => {
      await this.analyzeWatchlist(payload.items);
    });
    this.logger.info('Analysis agent listening for watchlist:ready events');
  }
}
