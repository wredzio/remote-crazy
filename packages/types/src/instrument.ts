export interface Instrument {
  readonly uic: number;
  readonly symbol: string;
  readonly description: string;
  readonly exchangeId: string;
  readonly assetType: 'Stock';
  readonly currency: string;
  readonly lotSize: number;
}
