import type { SaxoHttpClient } from '../http-client.js';

export interface SaxoPosition {
  positionId: string;
  uic: number;
  assetType: string;
  buySell: 'Buy' | 'Sell';
  amount: number;
  openPrice: number;
  currentPrice: number;
  profitLoss: number;
  profitLossOnTrade: number;
  status: string;
  executionTimeOpen: string;
  executionTimeClose?: string;
}

interface SaxoPositionData {
  PositionId: string;
  PositionBase: {
    Uic: number;
    AssetType: string;
    Amount: number;
    OpenPrice: number;
    Status: string;
    ExecutionTimeOpen: string;
    ExecutionTimeClose?: string;
  };
  PositionView: {
    CurrentPrice: number;
    ProfitLossOnTrade: number;
  };
  NetPositionView?: {
    BuySell: 'Buy' | 'Sell';
  };
}

interface SaxoPositionsResponse {
  Data: SaxoPositionData[];
}

function mapPosition(raw: SaxoPositionData): SaxoPosition {
  return {
    positionId: raw.PositionId,
    uic: raw.PositionBase.Uic,
    assetType: raw.PositionBase.AssetType,
    buySell: raw.NetPositionView?.BuySell ?? 'Buy',
    amount: raw.PositionBase.Amount,
    openPrice: raw.PositionBase.OpenPrice,
    currentPrice: raw.PositionView.CurrentPrice,
    profitLoss: raw.PositionView.ProfitLossOnTrade,
    profitLossOnTrade: raw.PositionView.ProfitLossOnTrade,
    status: raw.PositionBase.Status,
    executionTimeOpen: raw.PositionBase.ExecutionTimeOpen,
    executionTimeClose: raw.PositionBase.ExecutionTimeClose,
  };
}

export class PositionsEndpoint {
  constructor(private readonly http: SaxoHttpClient) {}

  /** Get all open positions. */
  async getOpen(): Promise<SaxoPosition[]> {
    const response = await this.http.get<SaxoPositionsResponse>('/port/v1/positions/me');
    return response.Data.map(mapPosition);
  }

  /** Get closed positions within a date range. */
  async getClosed(from: Date, to: Date): Promise<SaxoPosition[]> {
    const response = await this.http.get<SaxoPositionsResponse>(
      '/port/v1/closedpositions/me',
      {
        FromDate: from.toISOString().split('T')[0]!,
        ToDate: to.toISOString().split('T')[0]!,
      },
    );
    return response.Data.map(mapPosition);
  }
}
