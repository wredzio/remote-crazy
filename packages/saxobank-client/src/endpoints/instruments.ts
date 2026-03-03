import type { Instrument } from '@rc/types';
import type { SaxoHttpClient } from '../http-client.js';

/** Shape of a single instrument from SaxoBank API. */
interface SaxoInstrumentData {
  Uic: number;
  Symbol: string;
  Description: string;
  ExchangeId: string;
  AssetType: string;
  CurrencyCode: string;
  LotSize?: number;
}

/** Paginated response wrapper. */
interface SaxoInstrumentsResponse {
  Data: SaxoInstrumentData[];
  __next?: string;
}

function mapInstrument(raw: SaxoInstrumentData): Instrument {
  return {
    uic: raw.Uic,
    symbol: raw.Symbol,
    description: raw.Description,
    exchangeId: raw.ExchangeId,
    assetType: 'Stock',
    currency: raw.CurrencyCode,
    lotSize: raw.LotSize ?? 1,
  };
}

export class InstrumentsEndpoint {
  constructor(private readonly http: SaxoHttpClient) {}

  /** Get all GPW stocks (ExchangeId=XWAR). Handles pagination. */
  async getGPWStocks(): Promise<Instrument[]> {
    const instruments: Instrument[] = [];
    let nextUrl: string | undefined;

    // First request
    const first = await this.http.get<SaxoInstrumentsResponse>(
      '/ref/v1/instruments',
      { ExchangeId: 'XWAR', AssetTypes: 'Stock' },
    );

    instruments.push(...first.Data.map(mapInstrument));
    nextUrl = first.__next;

    // Follow pagination
    while (nextUrl) {
      const page = await this.http.get<SaxoInstrumentsResponse>(nextUrl);
      instruments.push(...page.Data.map(mapInstrument));
      nextUrl = page.__next;
    }

    return instruments;
  }

  /** Get a single instrument by UIC. */
  async getByUic(uic: number): Promise<Instrument> {
    const raw = await this.http.get<SaxoInstrumentData>(
      `/ref/v1/instruments/details`,
      { Uics: uic },
    );
    return mapInstrument(raw);
  }
}
