import type {
  DataProvider,
  SDAlgorithmConfig,
  TypedEventBus,
  WatchlistItem,
  SDZone,
} from '@rc/types';
import type { SDAlgorithmLight } from '@rc/sd-algorithm';
import type { Logger } from '@rc/logger';

export interface ScannerConfig {
  topN: number;
  minDailyVolume: number;
  proximityATR: number;
}

export class ScannerAgent {
  constructor(
    private dataProvider: DataProvider,
    private sdAlgorithm: SDAlgorithmLight,
    private sdConfig: SDAlgorithmConfig,
    private scannerConfig: ScannerConfig,
    private eventBus: TypedEventBus,
    private logger: Logger,
  ) {}

  async run(): Promise<WatchlistItem[]> {
    this.logger.info('Scanner agent started');
    const startTime = Date.now();

    // 1. Get all GPW instruments
    const instruments = await this.dataProvider.getInstruments();
    this.logger.info({ count: instruments.length }, 'Loaded instruments');

    // 2. Filter by minimum daily volume (if data available)
    // For now, scan all instruments

    // 3. For each instrument, get daily candles and run light S&D
    const watchlist: WatchlistItem[] = [];
    let scanned = 0;
    let errors = 0;

    for (const instrument of instruments) {
      try {
        const candles = await this.dataProvider.getCandles(instrument.uic, 1440, 300);

        if (candles.candles.length < 50) {
          continue; // Not enough data
        }

        const zones = this.sdAlgorithm.scan(candles, this.sdConfig);

        if (zones.length === 0) continue;

        // Find closest zone to current price
        const currentPrice = candles.candles[candles.candles.length - 1]!.close;
        const closestZone = this.findClosestZone(zones, currentPrice);

        if (!closestZone) continue;

        // Calculate distance to closest zone in percentage terms
        const distance = this.zoneDistance(closestZone, currentPrice);

        // Best zone score
        const bestScore = Math.max(...zones.map((z) => z.score));

        watchlist.push({
          uic: instrument.uic,
          symbol: instrument.symbol,
          score: bestScore,
          zoneCount: zones.length,
          closestZoneDistance: distance,
        });

        scanned++;
      } catch (err) {
        errors++;
        this.logger.warn({ uic: instrument.uic, err }, 'Failed to scan instrument');
      }
    }

    // 4. Sort by score descending, take top N
    watchlist.sort((a, b) => b.score - a.score);
    const topN = watchlist.slice(0, this.scannerConfig.topN);

    const duration = Date.now() - startTime;
    this.logger.info(
      {
        scanned,
        errors,
        candidates: watchlist.length,
        topN: topN.length,
        durationMs: duration,
      },
      'Scanner completed',
    );

    // 5. Emit watchlist:ready event
    this.eventBus.emit('watchlist:ready', {
      items: topN,
      timestamp: Date.now(),
    });

    return topN;
  }

  private findClosestZone(zones: readonly SDZone[], price: number): SDZone | null {
    let closest: SDZone | null = null;
    let minDistance = Infinity;

    for (const zone of zones) {
      const dist = Math.abs(price - zone.proximalLine);
      if (dist < minDistance) {
        minDistance = dist;
        closest = zone;
      }
    }

    return closest;
  }

  private zoneDistance(zone: SDZone, price: number): number {
    // Distance from price to proximal line as a percentage
    return Math.abs(price - zone.proximalLine) / price;
  }
}
