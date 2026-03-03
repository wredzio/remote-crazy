import type { Logger } from '@rc/logger';

export interface HealthStatus {
  status: 'healthy' | 'degraded' | 'unhealthy';
  uptime: number;
  lastScanTime: number | null;
  lastAnalysisTime: number | null;
  circuitBreakerState: string;
  openPositions: number;
  errors: number;
}

export class HealthChecker {
  private startTime = Date.now();
  private lastScanTime: number | null = null;
  private lastAnalysisTime: number | null = null;
  private openPositions = 0;
  private errorCount = 0;

  constructor(private logger: Logger) {}

  recordScan(): void { this.lastScanTime = Date.now(); }
  recordAnalysis(): void { this.lastAnalysisTime = Date.now(); }
  recordError(): void { this.errorCount++; }
  setOpenPositions(count: number): void { this.openPositions = count; }

  getStatus(circuitBreakerState: string): HealthStatus {
    const uptime = Date.now() - this.startTime;
    let status: HealthStatus['status'] = 'healthy';

    if (circuitBreakerState === 'open') {
      status = 'unhealthy';
    } else if (this.errorCount > 10) {
      status = 'degraded';
    }

    return {
      status,
      uptime,
      lastScanTime: this.lastScanTime,
      lastAnalysisTime: this.lastAnalysisTime,
      circuitBreakerState,
      openPositions: this.openPositions,
      errors: this.errorCount,
    };
  }
}
