import type {
  TradeScenario,
  TradeAnalysis,
  TradeDirection,
  ScenarioStatus,
} from '@rc/types';

/**
 * Map a TradeScenario to Notion page properties for create/update operations.
 */
export function scenarioToNotionProperties(
  scenario: TradeScenario,
): Record<string, unknown> {
  return {
    Ticker: { title: [{ text: { content: scenario.symbol } }] },
    Direction: { select: { name: scenario.direction } },
    Entry: { number: scenario.entry },
    'Stop Loss': { number: scenario.stopLoss },
    Target: { number: scenario.targets[0] ?? 0 },
    'R:R': { number: Math.round(scenario.riskReward * 100) / 100 },
    Confidence: { number: scenario.confidence },
    Status: { select: { name: scenario.status } },
    UIC: { number: scenario.uic },
    'Scenario ID': {
      rich_text: [{ text: { content: scenario.id } }],
    },
    Created: {
      date: { start: new Date(scenario.createdAt).toISOString() },
    },
    Expires: {
      date: { start: new Date(scenario.expiresAt).toISOString() },
    },
  };
}

/**
 * Map a Notion page response to a TradeScenario domain object.
 */
export function notionPageToScenario(page: any): TradeScenario {
  const props = page.properties;

  const symbol = extractTitle(props['Ticker']);
  const direction = extractSelect(props['Direction']) as TradeDirection;
  const entry = extractNumber(props['Entry']);
  const stopLoss = extractNumber(props['Stop Loss']);
  const target = extractNumber(props['Target']);
  const riskReward = extractNumber(props['R:R']);
  const confidence = extractNumber(props['Confidence']);
  const status = mapStatus(extractSelect(props['Status']));
  const uic = extractNumber(props['UIC']);
  const scenarioId = extractRichText(props['Scenario ID']);
  const createdAt = extractDate(props['Created']);
  const expiresAt = extractDate(props['Expires']);

  // Analysis and zones are stored in page body blocks, so we provide
  // defaults here — they can be populated separately if needed.
  const analysis: TradeAnalysis = {
    dailyBias: 'neutral',
    htfZoneAlignment: false,
    nestedZones: false,
    confluenceCount: 0,
    notes: '',
  };

  return {
    id: scenarioId,
    uic,
    symbol,
    direction,
    entry,
    stopLoss,
    targets: target !== 0 ? [target] : [],
    riskReward,
    confidence,
    status,
    zones: [],
    analysis,
    createdAt,
    expiresAt,
  };
}

// ── Notion status → domain ScenarioStatus ─────────────────────────────────

function mapStatus(notionStatus: string): ScenarioStatus {
  const mapping: Record<string, ScenarioStatus> = {
    pending: 'pending',
    approved: 'approved',
    active: 'active',
    'closed-win': 'closed-win',
    'closed-loss': 'closed-loss',
    expired: 'expired',
    cancelled: 'cancelled',
  };
  return mapping[notionStatus] ?? 'pending';
}

// ── Property extractors ───────────────────────────────────────────────────

function extractTitle(prop: any): string {
  return prop?.title?.[0]?.text?.content ?? '';
}

function extractRichText(prop: any): string {
  return prop?.rich_text?.[0]?.text?.content ?? '';
}

function extractNumber(prop: any): number {
  return prop?.number ?? 0;
}

function extractSelect(prop: any): string {
  return prop?.select?.name ?? '';
}

function extractDate(prop: any): number {
  const iso = prop?.date?.start;
  if (!iso) return 0;
  return new Date(iso).getTime();
}
