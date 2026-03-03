// Downloads historical OHLCV data for all GPW instruments
//
// Usage: npx tsx scripts/download-historical.ts

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

interface CandleRaw {
  Time: string;
  OpenBid?: number;
  Open?: number;
  HighBid?: number;
  High?: number;
  LowBid?: number;
  Low?: number;
  CloseBid?: number;
  Close?: number;
  Volume?: number;
}

interface ChartResponse {
  Data?: CandleRaw[];
}

interface InstrumentRecord {
  uic: number;
  symbol: string;
}

interface CandleRecord {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface CandleSeries {
  uic: number;
  horizon: number;
  candles: CandleRecord[];
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const baseUrl =
    process.env['SAXO_BASE_URL'] ??
    'https://gateway.saxobank.com/sim/openapi';
  const tokenPath = join(process.cwd(), 'data', 'tokens.json');
  const instrumentsPath = join(process.cwd(), 'data', 'instruments.json');
  const dataDir = join(process.cwd(), 'data');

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

  let instruments: InstrumentRecord[];
  try {
    instruments = JSON.parse(
      await readFile(instrumentsPath, 'utf-8'),
    ) as InstrumentRecord[];
  } catch {
    console.error('No instruments found. Run fetch-instruments.ts first.');
    process.exit(1);
  }

  const horizons = [1440, 240, 60] as const;
  const horizonCounts: Record<(typeof horizons)[number], number> = {
    1440: 1200,
    240: 1200,
    60: 1200,
  };

  let downloaded = 0;
  let errors = 0;

  for (const instrument of instruments) {
    const uicDir = join(dataDir, String(instrument.uic));
    await mkdir(uicDir, { recursive: true });

    for (const horizon of horizons) {
      try {
        const url = `${baseUrl}/chart/v3/charts?Uic=${instrument.uic}&AssetType=Stock&Horizon=${horizon}&Count=${horizonCounts[horizon]}`;

        const response = await fetch(url, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });

        if (response.status === 429) {
          console.log('Rate limited, waiting 60s...');
          await delay(60_000);
          continue;
        }

        if (!response.ok) {
          errors++;
          continue;
        }

        const data = (await response.json()) as ChartResponse;
        const candles: CandleRecord[] = (data.Data ?? []).map(
          (d: CandleRaw) => ({
            time: new Date(d.Time).getTime(),
            open: d.OpenBid ?? d.Open ?? 0,
            high: d.HighBid ?? d.High ?? 0,
            low: d.LowBid ?? d.Low ?? 0,
            close: d.CloseBid ?? d.Close ?? 0,
            volume: d.Volume ?? 0,
          }),
        );

        const series: CandleSeries = { uic: instrument.uic, horizon, candles };
        const filePath = join(uicDir, `${horizon}.json`);
        await writeFile(filePath, JSON.stringify(series));

        downloaded++;

        // Rate limit: ~2 requests per second
        await delay(500);
      } catch (err) {
        errors++;
        console.error(
          `Error for ${instrument.symbol} H${horizon}:`,
          err,
        );
      }
    }

    if (downloaded % 30 === 0 && downloaded > 0) {
      console.log(
        `Progress: ${downloaded} files downloaded, ${errors} errors`,
      );
    }
  }

  console.log(`\nDone! Downloaded: ${downloaded}, Errors: ${errors}`);
}

main().catch(console.error);
