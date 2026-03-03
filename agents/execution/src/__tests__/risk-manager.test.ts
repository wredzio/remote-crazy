import { describe, it, expect, vi, beforeEach } from 'vitest';
import { RiskManager } from '../risk-manager.js';
import type { RiskConfig } from '../risk-manager.js';
import type { TradeScenario } from '@rc/types';
import type { Logger } from '@rc/logger';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createMockLogger(): Logger {
  return {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
    fatal: vi.fn(),
    child: vi.fn(),
    level: 'info',
  } as unknown as Logger;
}

function makeScenario(overrides: Partial<TradeScenario> = {}): TradeScenario {
  const now = Date.now();
  return {
    id: 'scenario-1',
    uic: 1,
    symbol: 'EURUSD',
    direction: 'long',
    entry: 1.1,
    stopLoss: 1.09,
    targets: [1.13],
    riskReward: 3.0,
    confidence: 80,
    status: 'pending',
    zones: ['zone-1'],
    analysis: {
      dailyBias: 'long',
      htfZoneAlignment: true,
      nestedZones: false,
      confluenceCount: 2,
      notes: 'DBR on 1H, 2 TF confluence.',
    },
    createdAt: now,
    expiresAt: now + 86_400_000,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('RiskManager', () => {
  let logger: Logger;
  let config: RiskConfig;

  beforeEach(() => {
    logger = createMockLogger();
    config = {
      maxRiskPercent: 1,
      maxPositions: 3,
      accountEquity: 10_000,
    };
  });

  describe('calculatePositionSize', () => {
    it('calculates position size with known values', () => {
      const rm = new RiskManager(config, logger);
      // equity=10000, risk=1% -> riskAmount=100
      // entry=100, stopLoss=99 -> distance=1
      // positionSize = floor(100 / 1) = 100
      const scenario = makeScenario({ entry: 100, stopLoss: 99 });
      expect(rm.calculatePositionSize(scenario)).toBe(100);
    });

    it('returns zero when distance to stop is zero', () => {
      const rm = new RiskManager(config, logger);
      const scenario = makeScenario({ entry: 1.1, stopLoss: 1.1 });
      expect(rm.calculatePositionSize(scenario)).toBe(0);
    });

    it('floors the result to a whole number', () => {
      const rm = new RiskManager(config, logger);
      // equity=10000, risk=1% -> riskAmount=100
      // entry=1.10, stopLoss=1.07 -> distance=0.03
      // positionSize = floor(100 / 0.03) = floor(3333.33) = 3333
      const scenario = makeScenario({ entry: 1.1, stopLoss: 1.07 });
      expect(rm.calculatePositionSize(scenario)).toBe(3333);
    });

    it('handles short direction (stopLoss above entry)', () => {
      const rm = new RiskManager(config, logger);
      // entry=100, stopLoss=102 -> distance=2
      // positionSize = floor(100 / 2) = 50
      const scenario = makeScenario({
        direction: 'short',
        entry: 100,
        stopLoss: 102,
      });
      expect(rm.calculatePositionSize(scenario)).toBe(50);
    });

    it('logs debug information', () => {
      const rm = new RiskManager(config, logger);
      // Use integer-friendly values to avoid floating-point issues
      const scenario = makeScenario({ entry: 100, stopLoss: 99 });
      rm.calculatePositionSize(scenario);
      expect(logger.debug).toHaveBeenCalledWith(
        {
          riskAmount: 100,
          distanceToStop: 1,
          positionSize: 100,
        },
        'Position size calculated',
      );
    });
  });

  describe('canOpenPosition', () => {
    it('returns true when below max positions', () => {
      const rm = new RiskManager(config, logger);
      expect(rm.canOpenPosition(0)).toBe(true);
      expect(rm.canOpenPosition(1)).toBe(true);
      expect(rm.canOpenPosition(2)).toBe(true);
    });

    it('returns false when at max positions', () => {
      const rm = new RiskManager(config, logger);
      expect(rm.canOpenPosition(3)).toBe(false);
    });

    it('returns false when above max positions', () => {
      const rm = new RiskManager(config, logger);
      expect(rm.canOpenPosition(5)).toBe(false);
    });
  });

  describe('validateScenario', () => {
    it('validates a good scenario', () => {
      const rm = new RiskManager(config, logger);
      const scenario = makeScenario({ riskReward: 3.0 });
      expect(rm.validateScenario(scenario)).toEqual({ valid: true });
    });

    it('rejects low R:R', () => {
      const rm = new RiskManager(config, logger);
      const scenario = makeScenario({ riskReward: 1.5 });
      const result = rm.validateScenario(scenario);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('R:R too low: 1.5');
    });

    it('rejects R:R exactly at boundary (< 2.0)', () => {
      const rm = new RiskManager(config, logger);
      const scenario = makeScenario({ riskReward: 1.99 });
      const result = rm.validateScenario(scenario);
      expect(result.valid).toBe(false);
    });

    it('accepts R:R exactly at 2.0', () => {
      const rm = new RiskManager(config, logger);
      const scenario = makeScenario({ riskReward: 2.0 });
      expect(rm.validateScenario(scenario)).toEqual({ valid: true });
    });

    it('rejects zero distance to stop (position size is zero)', () => {
      const rm = new RiskManager(config, logger);
      const scenario = makeScenario({
        riskReward: 3.0,
        entry: 1.1,
        stopLoss: 1.1,
      });
      const result = rm.validateScenario(scenario);
      expect(result.valid).toBe(false);
      expect(result.reason).toBe('Position size is zero');
    });
  });

  describe('updateEquity', () => {
    it('changes subsequent calculations', () => {
      const rm = new RiskManager(config, logger);
      // Use integer-friendly values to avoid floating-point issues
      const scenario = makeScenario({ entry: 100, stopLoss: 99 });

      // Before: equity=10000, risk=1% -> 100, size = floor(100/1) = 100
      expect(rm.calculatePositionSize(scenario)).toBe(100);

      // Update equity to 20000 -> risk=200, size = floor(200/1) = 200
      rm.updateEquity(20_000);
      expect(rm.calculatePositionSize(scenario)).toBe(200);
    });

    it('handles equity decrease', () => {
      const rm = new RiskManager(config, logger);
      // Use integer-friendly values to avoid floating-point issues
      const scenario = makeScenario({ entry: 100, stopLoss: 99 });

      rm.updateEquity(5_000);
      // risk=50, size = floor(50/1) = 50
      expect(rm.calculatePositionSize(scenario)).toBe(50);
    });
  });
});
