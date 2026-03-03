import type { TradeScenario, Order, Position } from './trade.js';

export interface WatchlistItem {
  readonly uic: number;
  readonly symbol: string;
  readonly score: number;
  readonly zoneCount: number;
  readonly closestZoneDistance: number;
}

export interface EventMap {
  'watchlist:ready': { items: readonly WatchlistItem[]; timestamp: number };
  'scenarios:ready': {
    scenarios: readonly TradeScenario[];
    timestamp: number;
  };
  'order:placed': { order: Order; timestamp: number };
  'position:closed': { position: Position; timestamp: number };
}

export type EventName = keyof EventMap;
export type EventPayload<E extends EventName> = EventMap[E];

export interface TypedEventBus {
  emit<E extends EventName>(event: E, payload: EventPayload<E>): void;
  on<E extends EventName>(
    event: E,
    handler: (payload: EventPayload<E>) => void | Promise<void>,
  ): void;
  off<E extends EventName>(
    event: E,
    handler: (payload: EventPayload<E>) => void | Promise<void>,
  ): void;
}
