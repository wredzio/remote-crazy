// Fetches all GPW stocks from SaxoBank and saves to data/instruments.json
//
// Usage: npx tsx scripts/fetch-instruments.ts

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

interface SaxoInstrument {
  Identifier: number;
  Symbol: string;
  Description: string;
  ExchangeId: string;
  CurrencyCode: string;
  MinimumLotSize?: number;
}

interface SaxoInstrumentsResponse {
  Data?: SaxoInstrument[];
  __next?: string;
}

interface InstrumentRecord {
  uic: number;
  symbol: string;
  description: string;
  exchangeId: string;
  assetType: 'Stock';
  currency: string;
  lotSize: number;
}

async function main() {
  const baseUrl =
    process.env['SAXO_BASE_URL'] ??
    'https://gateway.saxobank.com/sim/openapi';
  const tokenPath = join(process.cwd(), 'data', 'tokens.json');

  let accessToken: string;
  try {
    const tokenData = JSON.parse(await readFile(tokenPath, 'utf-8')) as {
      accessToken: string;
    };
    accessToken = tokenData.accessToken;
  } catch {
    console.error('No tokens found. Run initial-auth.ts first.');
    process.exit(1);
  }

  console.log('Fetching GPW instruments...');

  // Fetch all instruments with pagination
  const instruments: InstrumentRecord[] = [];
  let url: string | null = `${baseUrl}/ref/v1/instruments?ExchangeId=XWAR&AssetTypes=Stock&$top=1000`;

  while (url) {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (!response.ok) {
      console.error('Failed:', response.status, await response.text());
      process.exit(1);
    }

    const data = (await response.json()) as SaxoInstrumentsResponse;

    for (const inst of data.Data ?? []) {
      instruments.push({
        uic: inst.Identifier,
        symbol: inst.Symbol,
        description: inst.Description,
        exchangeId: inst.ExchangeId,
        assetType: 'Stock',
        currency: inst.CurrencyCode,
        lotSize: inst.MinimumLotSize ?? 1,
      });
    }

    url = data.__next ?? null;
  }

  const dataDir = join(process.cwd(), 'data');
  await mkdir(dataDir, { recursive: true });

  const outputPath = join(dataDir, 'instruments.json');
  await writeFile(outputPath, JSON.stringify(instruments, null, 2));

  console.log(`Saved ${instruments.length} instruments to ${outputPath}`);
}

main().catch(console.error);
