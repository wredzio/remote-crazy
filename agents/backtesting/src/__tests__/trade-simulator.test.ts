import { describe, it, expect, beforeEach } from 'vitest';
import { TradeSimulator } from '../trade-simulator.js';
import type { TradeScenario, Candle } from '@rc/types';

function makeCandle(overrides: Partial<Candle> = {}): Candle {
  return {
    time: 1000,
    open: 100,
    high: 105,
    low: 95,
    close: 102,
    volume: 10_000,
    ...overrides,
  };
}

function makeScenario(overrides: Partial<TradeScenario> = {}): TradeScenario {
  return {
    id: 'test-scenario-1',
    uic: 42,
    symbol: 'TEST',
    direction: 'long',
    entry: 98,
    stopLoss: 95,
    targets: [106],
    riskReward: 2.67,
    confidence: 80,
    status: 'pending',
    zones: ['zone-1'],
    analysis: {
      dailyBias: 'long',
      htfZoneAlignment: true,
      nestedZones: false,
      confluenceCount: 2,
      notes: 'Test scenario',
    },
    createdAt: 500,
    expiresAt: 100_000,
    ...overrides,
  };
}

describe('TradeSimulator', () => {
  let simulator: TradeSimulator;

  beforeEach(() => {
    simulator = new TradeSimulator();
  });

  describe('checkEntry', () => {
    it('triggers long entry when candle low <= entry price', () => {
      const scenario = makeScenario({ direction: 'long', entry: 98 });
      // Candle low is 95, which is <= 98
      const candle = makeCandle({ low: 95 });

      const result = simulator.checkEntry(scenario, candle);

      expect(result).not.toBeNull();
      expect(result!.direction).toBe('long');
      expect(result!.entryPrice).toBe(98);
      expect(result!.entryTime).toBe(candle.time);
      expect(result!.stopLoss).toBe(95);
      expect(result!.takeProfit).toBe(106);
    });

    it('triggers short entry when candle high >= entry price', () => {
      const scenario = makeScenario({
        direction: 'short',
        entry: 104,
        stopLoss: 107,
        targets: [98],
      });
      // Candle high is 105, which is >= 104
      const candle = makeCandle({ high: 105 });

      const result = simulator.checkEntry(scenario, candle);

      expect(result).not.toBeNull();
      expect(result!.direction).toBe('short');
      expect(result!.entryPrice).toBe(104);
      expect(result!.stopLoss).toBe(107);
      expect(result!.takeProfit).toBe(98);
    });

    it('does not trigger long entry when price stays above entry', () => {
      const scenario = makeScenario({ direction: 'long', entry: 90 });
      // Candle low is 95, which is > 90
      const candle = makeCandle({ low: 95 });

      const result = simulator.checkEntry(scenario, candle);

      expect(result).toBeNull();
      expect(simulator.getOpenTrades()).toHaveLength(0);
    });

    it('does not trigger short entry when price stays below entry', () => {
      const scenario = makeScenario({
        direction: 'short',
        entry: 110,
        stopLoss: 115,
        targets: [100],
      });
      // Candle high is 105, which is < 110
      const candle = makeCandle({ high: 105 });

      const result = simulator.checkEntry(scenario, candle);

      expect(result).toBeNull();
      expect(simulator.getOpenTrades()).toHaveLength(0);
    });

    it('returns null when scenario has no targets', () => {
      const scenario = makeScenario({ targets: [] });
      const candle = makeCandle();

      const result = simulator.checkEntry(scenario, candle);
      expect(result).toBeNull();
    });
  });

  describe('checkExits', () => {
    it('closes long trade on stop loss hit', () => {
      // Open a long trade at 100, stop at 95, target at 110
      const scenario = makeScenario({
        direction: 'long',
        entry: 100,
        stopLoss: 95,
        targets: [110],
      });
      const entryCandle = makeCandle({ low: 99, time: 1000 });
      simulator.checkEntry(scenario, entryCandle);

      expect(simulator.getOpenTrades()).toHaveLength(1);

      // Candle that hits stop loss (low goes to 94)
      const exitCandle = makeCandle({
        time: 2000,
        high: 103,
        low: 94,
        close: 96,
      });
      const closed = simulator.checkExits(exitCandle, 'TEST');

      expect(closed).toHaveLength(1);
      expect(closed[0]!.exitPrice).toBe(95); // stop loss price
      expect(closed[0]!.pnl).toBe(-5); // 95 - 100
      expect(closed[0]!.direction).toBe('long');
      expect(simulator.getOpenTrades()).toHaveLength(0);
    });

    it('closes long trade on take profit hit', () => {
      const scenario = makeScenario({
        direction: 'long',
        entry: 100,
        stopLoss: 95,
        targets: [110],
      });
      const entryCandle = makeCandle({ low: 99, time: 1000 });
      simulator.checkEntry(scenario, entryCandle);

      // Candle that hits take profit (high goes to 112) but does NOT hit stop
      const exitCandle = makeCandle({
        time: 2000,
        high: 112,
        low: 99,
        close: 111,
      });
      const closed = simulator.checkExits(exitCandle, 'TEST');

      expect(closed).toHaveLength(1);
      expect(closed[0]!.exitPrice).toBe(110); // take profit price
      expect(closed[0]!.pnl).toBe(10); // 110 - 100
    });

    it('closes short trade on stop loss hit', () => {
      const scenario = makeScenario({
        direction: 'short',
        entry: 104,
        stopLoss: 107,
        targets: [98],
      });
      const entryCandle = makeCandle({ high: 105, time: 1000 });
      simulator.checkEntry(scenario, entryCandle);

      // Candle high goes to 108, hitting the stop at 107
      const exitCandle = makeCandle({
        time: 2000,
        high: 108,
        low: 101,
        close: 106,
      });
      const closed = simulator.checkExits(exitCandle, 'TEST');

      expect(closed).toHaveLength(1);
      expect(closed[0]!.exitPrice).toBe(107);
      expect(closed[0]!.pnl).toBe(-3); // entry 104 - exit 107 = -3
      expect(closed[0]!.direction).toBe('short');
    });

    it('closes short trade on take profit hit', () => {
      const scenario = makeScenario({
        direction: 'short',
        entry: 104,
        stopLoss: 107,
        targets: [98],
      });
      const entryCandle = makeCandle({ high: 105, time: 1000 });
      simulator.checkEntry(scenario, entryCandle);

      // Candle low goes to 97, hitting take profit at 98, but high stays below stop
      const exitCandle = makeCandle({
        time: 2000,
        high: 103,
        low: 97,
        close: 99,
      });
      const closed = simulator.checkExits(exitCandle, 'TEST');

      expect(closed).toHaveLength(1);
      expect(closed[0]!.exitPrice).toBe(98);
      expect(closed[0]!.pnl).toBe(6); // entry 104 - exit 98 = 6
    });

    it('stop loss is checked before take profit (conservative)', () => {
      // Long trade where candle hits BOTH stop and target
      const scenario = makeScenario({
        direction: 'long',
        entry: 100,
        stopLoss: 95,
        targets: [110],
      });
      const entryCandle = makeCandle({ low: 99, time: 1000 });
      simulator.checkEntry(scenario, entryCandle);

      // Candle has wide range: hits both stop (low=93) and target (high=112)
      const exitCandle = makeCandle({
        time: 2000,
        high: 112,
        low: 93,
        close: 105,
      });
      const closed = simulator.checkExits(exitCandle, 'TEST');

      expect(closed).toHaveLength(1);
      // Should be closed at stop loss, not take profit
      expect(closed[0]!.exitPrice).toBe(95);
      expect(closed[0]!.pnl).toBe(-5);
    });

    it('keeps trade open when neither stop nor target is hit', () => {
      const scenario = makeScenario({
        direction: 'long',
        entry: 100,
        stopLoss: 90,
        targets: [120],
      });
      const entryCandle = makeCandle({ low: 99, time: 1000 });
      simulator.checkEntry(scenario, entryCandle);

      // Candle stays within range (not hitting stop at 90 or target at 120)
      const candle = makeCandle({
        time: 2000,
        high: 105,
        low: 95,
        close: 103,
      });
      const closed = simulator.checkExits(candle, 'TEST');

      expect(closed).toHaveLength(0);
      expect(simulator.getOpenTrades()).toHaveLength(1);
    });

    it('calculates correct rMultiple', () => {
      const scenario = makeScenario({
        direction: 'long',
        entry: 100,
        stopLoss: 95,
        targets: [110],
      });
      const entryCandle = makeCandle({ low: 99, time: 1000 });
      simulator.checkEntry(scenario, entryCandle);

      // Hit take profit
      const exitCandle = makeCandle({
        time: 2000,
        high: 111,
        low: 99,
        close: 110,
      });
      const closed = simulator.checkExits(exitCandle, 'TEST');

      // risk = |100 - 95| = 5, reward = 110 - 100 = 10, rMultiple = 10/5 = 2
      expect(closed[0]!.rMultiple).toBeCloseTo(2, 5);
    });
  });

  describe('reset', () => {
    it('clears all open and closed trades', () => {
      const scenario = makeScenario({
        direction: 'long',
        entry: 100,
        stopLoss: 95,
        targets: [110],
      });
      const entryCandle = makeCandle({ low: 99, time: 1000 });
      simulator.checkEntry(scenario, entryCandle);

      // Close one trade
      const exitCandle = makeCandle({
        time: 2000,
        high: 111,
        low: 99,
        close: 110,
      });
      simulator.checkExits(exitCandle, 'TEST');

      // Open another
      const entryCandle2 = makeCandle({ low: 99, time: 3000 });
      simulator.checkEntry(scenario, entryCandle2);

      expect(simulator.getClosedTrades()).toHaveLength(1);
      expect(simulator.getOpenTrades()).toHaveLength(1);

      simulator.reset();

      expect(simulator.getClosedTrades()).toHaveLength(0);
      expect(simulator.getOpenTrades()).toHaveLength(0);
    });
  });
});
