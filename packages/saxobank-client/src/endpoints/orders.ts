import type { OrderType, TradeDirection } from '@rc/types';
import type { SaxoHttpClient } from '../http-client.js';

// ── Request / Response types ────────────────────────────────────────────────

export interface PlaceOrderRequest {
  uic: number;
  assetType: 'Stock';
  direction: TradeDirection;
  orderType: OrderType;
  amount: number;
  price?: number;       // Required for Limit, StopLimit
  stopPrice?: number;   // Required for Stop, StopLimit
  stopLoss?: number;
  takeProfit?: number;
  durationType?: 'DayOrder' | 'GoodTillCancel' | 'GoodTillDate';
  expiryDate?: string;  // ISO date, for GoodTillDate
}

export interface PlaceOrderResponse {
  orderId: string;
  externalReference?: string;
}

export interface ModifyOrderRequest {
  amount?: number;
  price?: number;
  stopPrice?: number;
  stopLoss?: number;
  takeProfit?: number;
  durationType?: 'DayOrder' | 'GoodTillCancel' | 'GoodTillDate';
}

export interface SaxoOrder {
  orderId: string;
  uic: number;
  assetType: string;
  buySell: 'Buy' | 'Sell';
  orderType: string;
  amount: number;
  price?: number;
  status: string;
  duration: { durationType: string };
  openDateTime: string;
}

// ── SaxoBank API response shapes ────────────────────────────────────────────

interface SaxoPlaceOrderResponse {
  OrderId: string;
  ExternalReference?: string;
}

interface SaxoOrderData {
  OrderId: string;
  Uic: number;
  AssetType: string;
  BuySell: 'Buy' | 'Sell';
  OrderType: string;
  Amount: number;
  Price?: number;
  Status: string;
  Duration: { DurationType: string };
  OpenDateTime: string;
}

interface SaxoOrdersResponse {
  Data: SaxoOrderData[];
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function directionToBuySell(direction: TradeDirection): 'Buy' | 'Sell' {
  return direction === 'long' ? 'Buy' : 'Sell';
}

function orderTypeToSaxo(orderType: OrderType): string {
  // SaxoBank uses the same names
  return orderType;
}

function mapSaxoOrder(raw: SaxoOrderData): SaxoOrder {
  return {
    orderId: raw.OrderId,
    uic: raw.Uic,
    assetType: raw.AssetType,
    buySell: raw.BuySell,
    orderType: raw.OrderType,
    amount: raw.Amount,
    price: raw.Price,
    status: raw.Status,
    duration: { durationType: raw.Duration.DurationType },
    openDateTime: raw.OpenDateTime,
  };
}

// ── Endpoint ────────────────────────────────────────────────────────────────

export class OrdersEndpoint {
  constructor(private readonly http: SaxoHttpClient) {}

  /** Place a new order. Uses the 'order' rate limiter. */
  async place(order: PlaceOrderRequest): Promise<PlaceOrderResponse> {
    const body: Record<string, unknown> = {
      Uic: order.uic,
      AssetType: order.assetType,
      BuySell: directionToBuySell(order.direction),
      OrderType: orderTypeToSaxo(order.orderType),
      Amount: order.amount,
      OrderDuration: {
        DurationType: order.durationType ?? 'DayOrder',
        ...(order.expiryDate ? { ExpirationDate: order.expiryDate } : {}),
      },
      ManualOrder: false,
    };

    if (order.price !== undefined) body['OrderPrice'] = order.price;
    if (order.stopPrice !== undefined) body['StopLimitPrice'] = order.stopPrice;

    if (order.stopLoss !== undefined) {
      body['Orders'] = [
        ...(body['Orders'] as unknown[] ?? []),
        {
          OrderType: 'Stop',
          BuySell: directionToBuySell(order.direction === 'long' ? 'short' : 'long'),
          OrderPrice: order.stopLoss,
          OrderDuration: { DurationType: 'GoodTillCancel' },
        },
      ];
    }

    if (order.takeProfit !== undefined) {
      body['Orders'] = [
        ...(body['Orders'] as unknown[] ?? []),
        {
          OrderType: 'Limit',
          BuySell: directionToBuySell(order.direction === 'long' ? 'short' : 'long'),
          OrderPrice: order.takeProfit,
          OrderDuration: { DurationType: 'GoodTillCancel' },
        },
      ];
    }

    const response = await this.http.post<SaxoPlaceOrderResponse>(
      '/trade/v2/orders',
      body,
      'order',
    );

    return {
      orderId: response.OrderId,
      externalReference: response.ExternalReference,
    };
  }

  /** Modify an existing order. */
  async modify(orderId: string, changes: ModifyOrderRequest): Promise<void> {
    const body: Record<string, unknown> = {};

    if (changes.amount !== undefined) body['Amount'] = changes.amount;
    if (changes.price !== undefined) body['OrderPrice'] = changes.price;
    if (changes.stopPrice !== undefined) body['StopLimitPrice'] = changes.stopPrice;
    if (changes.durationType !== undefined) {
      body['OrderDuration'] = { DurationType: changes.durationType };
    }

    await this.http.put<void>(`/trade/v2/orders/${orderId}`, body);
  }

  /** Cancel an open order. */
  async cancel(orderId: string): Promise<void> {
    await this.http.delete<void>(`/trade/v2/orders/${orderId}`);
  }

  /** Get all open orders. */
  async getOpenOrders(): Promise<SaxoOrder[]> {
    const response = await this.http.get<SaxoOrdersResponse>('/port/v1/orders/me');
    return response.Data.map(mapSaxoOrder);
  }
}
