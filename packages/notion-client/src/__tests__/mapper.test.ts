import { describe, it, expect } from 'vitest';
import type { TradeScenario, ScenarioStatus } from '@rc/types';
import {
  scenarioToNotionProperties,
  notionPageToScenario,
} from '../mapper.js';

// ── Fixtures ────────────────────────────────────────────────────────────────

function makeScenario(
  overrides: Partial<TradeScenario> = {},
): TradeScenario {
  return {
    id: 'sc-001',
    uic: 12345,
    symbol: 'PKN',
    direction: 'long',
    entry: 52.3,
    stopLoss: 50.0,
    targets: [56.0, 58.0],
    riskReward: 1.61,
    confidence: 75,
    status: 'pending',
    zones: ['zone-a', 'zone-b'],
    analysis: {
      dailyBias: 'long',
      htfZoneAlignment: true,
      nestedZones: false,
      confluenceCount: 3,
      notes: 'Strong demand zone with volume confirmation',
    },
    createdAt: 1709500000000,
    expiresAt: 1709586400000,
    ...overrides,
  };
}

function makeNotionPage(
  overrides: Record<string, unknown> = {},
): Record<string, any> {
  return {
    id: 'notion-page-abc',
    properties: {
      Ticker: { title: [{ text: { content: 'PKN' } }] },
      Direction: { select: { name: 'long' } },
      Entry: { number: 52.3 },
      'Stop Loss': { number: 50.0 },
      Target: { number: 56.0 },
      'R:R': { number: 1.61 },
      Confidence: { number: 75 },
      Status: { select: { name: 'pending' } },
      UIC: { number: 12345 },
      'Scenario ID': {
        rich_text: [{ text: { content: 'sc-001' } }],
      },
      Created: { date: { start: '2024-03-03T22:26:40.000Z' } },
      Expires: { date: { start: '2024-03-04T22:26:40.000Z' } },
      ...overrides,
    },
  };
}

// ── scenarioToNotionProperties ──────────────────────────────────────────────

describe('scenarioToNotionProperties', () => {
  it('maps all fields correctly', () => {
    const scenario = makeScenario();
    const props = scenarioToNotionProperties(scenario);

    expect(props['Ticker']).toEqual({
      title: [{ text: { content: 'PKN' } }],
    });
    expect(props['Direction']).toEqual({ select: { name: 'long' } });
    expect(props['Entry']).toEqual({ number: 52.3 });
    expect(props['Stop Loss']).toEqual({ number: 50.0 });
    expect(props['Target']).toEqual({ number: 56.0 });
    expect(props['R:R']).toEqual({ number: 1.61 });
    expect(props['Confidence']).toEqual({ number: 75 });
    expect(props['Status']).toEqual({ select: { name: 'pending' } });
    expect(props['UIC']).toEqual({ number: 12345 });
    expect(props['Scenario ID']).toEqual({
      rich_text: [{ text: { content: 'sc-001' } }],
    });
    expect(props['Created']).toEqual({
      date: { start: new Date(1709500000000).toISOString() },
    });
    expect(props['Expires']).toEqual({
      date: { start: new Date(1709586400000).toISOString() },
    });
  });

  it('uses the first target from the targets array', () => {
    const scenario = makeScenario({ targets: [60.0, 65.0, 70.0] });
    const props = scenarioToNotionProperties(scenario);
    expect(props['Target']).toEqual({ number: 60.0 });
  });

  it('uses 0 when targets array is empty', () => {
    const scenario = makeScenario({ targets: [] });
    const props = scenarioToNotionProperties(scenario);
    expect(props['Target']).toEqual({ number: 0 });
  });

  it('rounds riskReward to two decimal places', () => {
    const scenario = makeScenario({ riskReward: 2.33333 });
    const props = scenarioToNotionProperties(scenario);
    expect(props['R:R']).toEqual({ number: 2.33 });
  });

  it('maps all scenario statuses', () => {
    const statuses: ScenarioStatus[] = [
      'pending',
      'approved',
      'active',
      'closed-win',
      'closed-loss',
      'expired',
      'cancelled',
    ];

    for (const status of statuses) {
      const scenario = makeScenario({ status });
      const props = scenarioToNotionProperties(scenario);
      expect(props['Status']).toEqual({ select: { name: status } });
    }
  });
});

// ── notionPageToScenario ────────────────────────────────────────────────────

describe('notionPageToScenario', () => {
  it('extracts all fields from a Notion page', () => {
    const page = makeNotionPage();
    const scenario = notionPageToScenario(page);

    expect(scenario.id).toBe('sc-001');
    expect(scenario.uic).toBe(12345);
    expect(scenario.symbol).toBe('PKN');
    expect(scenario.direction).toBe('long');
    expect(scenario.entry).toBe(52.3);
    expect(scenario.stopLoss).toBe(50.0);
    expect(scenario.targets).toEqual([56.0]);
    expect(scenario.riskReward).toBe(1.61);
    expect(scenario.confidence).toBe(75);
    expect(scenario.status).toBe('pending');
  });

  it('parses date properties into timestamps', () => {
    const page = makeNotionPage();
    const scenario = notionPageToScenario(page);

    expect(scenario.createdAt).toBe(
      new Date('2024-03-03T22:26:40.000Z').getTime(),
    );
    expect(scenario.expiresAt).toBe(
      new Date('2024-03-04T22:26:40.000Z').getTime(),
    );
  });

  it('handles all scenario statuses correctly', () => {
    const statuses: ScenarioStatus[] = [
      'pending',
      'approved',
      'active',
      'closed-win',
      'closed-loss',
      'expired',
      'cancelled',
    ];

    for (const status of statuses) {
      const page = makeNotionPage({
        Status: { select: { name: status } },
      });
      const scenario = notionPageToScenario(page);
      expect(scenario.status).toBe(status);
    }
  });

  it('defaults to "pending" for unknown statuses', () => {
    const page = makeNotionPage({
      Status: { select: { name: 'unknown-status' } },
    });
    const scenario = notionPageToScenario(page);
    expect(scenario.status).toBe('pending');
  });

  it('returns empty targets when Target is 0', () => {
    const page = makeNotionPage({ Target: { number: 0 } });
    const scenario = notionPageToScenario(page);
    expect(scenario.targets).toEqual([]);
  });

  it('provides default analysis when not in page properties', () => {
    const page = makeNotionPage();
    const scenario = notionPageToScenario(page);

    expect(scenario.analysis).toEqual({
      dailyBias: 'neutral',
      htfZoneAlignment: false,
      nestedZones: false,
      confluenceCount: 0,
      notes: '',
    });
  });

  it('handles missing optional properties gracefully', () => {
    const page = {
      id: 'notion-page-missing',
      properties: {
        Ticker: { title: [] },
        Direction: { select: null },
        Entry: { number: null },
        'Stop Loss': { number: null },
        Target: { number: null },
        'R:R': { number: null },
        Confidence: { number: null },
        Status: { select: null },
        UIC: { number: null },
        'Scenario ID': { rich_text: [] },
        Created: { date: null },
        Expires: { date: null },
      },
    };

    const scenario = notionPageToScenario(page);

    expect(scenario.symbol).toBe('');
    expect(scenario.direction).toBe('');
    expect(scenario.entry).toBe(0);
    expect(scenario.stopLoss).toBe(0);
    expect(scenario.targets).toEqual([]);
    expect(scenario.riskReward).toBe(0);
    expect(scenario.confidence).toBe(0);
    expect(scenario.status).toBe('pending');
    expect(scenario.uic).toBe(0);
    expect(scenario.id).toBe('');
    expect(scenario.createdAt).toBe(0);
    expect(scenario.expiresAt).toBe(0);
  });
});
