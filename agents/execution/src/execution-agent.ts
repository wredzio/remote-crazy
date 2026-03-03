import type { TradeScenario, TradeAnalysis, TypedEventBus } from '@rc/types';
import type { Logger } from '@rc/logger';
import type { OrderService } from './auto-executor.js';
import { AutoExecutor } from './auto-executor.js';
import { ManualExecutor } from './manual-executor.js';
import type { RiskManager } from './risk-manager.js';
import type { OrderBuilder } from './order-builder.js';

/** Main execution agent that composes auto/manual modes. */
export class ExecutionAgent {
  private autoExecutor: AutoExecutor | null = null;
  private manualExecutor: ManualExecutor | null = null;

  constructor(
    private mode: 'auto' | 'manual',
    private dependencies: {
      orderService: OrderService;
      notionDb?: {
        createScenario(s: TradeScenario): Promise<string>;
        addAnalysisContent(
          pageId: string,
          analysis: TradeAnalysis,
        ): Promise<void>;
      };
      notionPoller?: {
        start(callback: (scenarios: TradeScenario[]) => void): void;
        stop(): void;
      };
      riskManager: RiskManager;
      orderBuilder: OrderBuilder;
      eventBus: TypedEventBus;
      logger: Logger;
    },
  ) {
    if (mode === 'auto') {
      this.autoExecutor = new AutoExecutor(
        dependencies.orderService,
        dependencies.riskManager,
        dependencies.orderBuilder,
        dependencies.eventBus,
        dependencies.logger,
      );
    } else {
      if (!dependencies.notionDb || !dependencies.notionPoller) {
        throw new Error('Manual mode requires notionDb and notionPoller');
      }
      this.manualExecutor = new ManualExecutor(
        dependencies.notionDb,
        dependencies.notionPoller,
        dependencies.orderService,
        dependencies.riskManager,
        dependencies.orderBuilder,
        dependencies.eventBus,
        dependencies.logger,
      );
    }
  }

  start(): void {
    if (this.autoExecutor) {
      this.autoExecutor.listen();
    }
    if (this.manualExecutor) {
      this.manualExecutor.listen();
      this.manualExecutor.startPolling();
    }
  }

  stop(): void {
    this.manualExecutor?.stopPolling();
  }
}
