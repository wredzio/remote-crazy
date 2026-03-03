export type TradeDirection = 'long' | 'short';
export type ScenarioStatus =
  | 'pending'
  | 'approved'
  | 'active'
  | 'closed-win'
  | 'closed-loss'
  | 'expired'
  | 'cancelled';

export interface TradeScenario {
  readonly id: string;
  readonly uic: number;
  readonly symbol: string;
  readonly direction: TradeDirection;
  readonly entry: number;
  readonly stopLoss: number;
  readonly targets: readonly number[]; // multiple take-profit levels
  readonly riskReward: number;
  readonly confidence: number; // 0-100
  readonly status: ScenarioStatus;
  readonly zones: readonly string[]; // zone IDs that confluence
  readonly analysis: TradeAnalysis;
  readonly createdAt: number;
  readonly expiresAt: number;
}

export interface TradeAnalysis {
  readonly dailyBias: TradeDirection | 'neutral';
  readonly htfZoneAlignment: boolean;
  readonly nestedZones: boolean;
  readonly confluenceCount: number;
  readonly notes: string;
}

export type OrderType = 'Market' | 'Limit' | 'Stop' | 'StopLimit';
export type OrderStatus =
  | 'pending'
  | 'filled'
  | 'partially-filled'
  | 'cancelled'
  | 'rejected';

export interface Order {
  readonly id: string;
  readonly scenarioId: string;
  readonly uic: number;
  readonly direction: TradeDirection;
  readonly type: OrderType;
  readonly price: number;
  readonly quantity: number;
  readonly stopLoss: number;
  readonly takeProfit: number;
  readonly status: OrderStatus;
  readonly saxoOrderId?: string;
  readonly filledAt?: number;
  readonly filledPrice?: number;
}

export interface Position {
  readonly id: string;
  readonly orderId: string;
  readonly scenarioId: string;
  readonly uic: number;
  readonly symbol: string;
  readonly direction: TradeDirection;
  readonly entryPrice: number;
  readonly quantity: number;
  readonly stopLoss: number;
  readonly takeProfit: number;
  readonly currentPrice: number;
  readonly unrealizedPnl: number;
  readonly openedAt: number;
  readonly closedAt?: number;
  readonly closedPrice?: number;
  readonly realizedPnl?: number;
}
