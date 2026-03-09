#!/usr/bin/env python3
"""
Faza 1: Pobieranie danych OHLC z Saxo API dla spółek GPW.
Użycie: python 01_fetch_ohlc.py --token YOUR_TOKEN [--tickers tickers_gpw.json]
"""

import argparse
import json
import logging
import sys
import pandas as pd
from pathlib import Path
from datetime import datetime

sys.path.insert(0, str(Path(__file__).parent))
from utils.saxo_client import SaxoClient

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger(__name__)


def load_config() -> dict:
    config_path = Path(__file__).parent.parent / "config.json"
    with open(config_path) as f:
        return json.load(f)


def load_tickers(path: str) -> list[dict]:
    with open(path) as f:
        return json.load(f)


def save_ohlc(candles: list[dict], ticker: str, output_dir: Path):
    """Parse Saxo candle data and save as parquet."""
    records = []
    for c in candles:
        records.append({
            "Date": c["Time"][:10],
            "Open": c.get("Open", c.get("OpenBid", 0)),
            "High": c.get("High", c.get("HighBid", 0)),
            "Low": c.get("Low", c.get("LowBid", 0)),
            "Close": c.get("Close", c.get("CloseBid", 0)),
            "Volume": c.get("Volume", 0),
        })

    if not records:
        return 0

    df = pd.DataFrame(records)
    df["Date"] = pd.to_datetime(df["Date"])
    df = df.sort_values("Date").drop_duplicates(subset="Date")

    output_dir.mkdir(parents=True, exist_ok=True)
    output_path = output_dir / f"{ticker}.parquet"
    df.to_parquet(output_path, index=False)
    return len(df)


def main():
    parser = argparse.ArgumentParser(description="Fetch OHLC from Saxo API")
    parser.add_argument("--token", type=str, help="Saxo API 24h token")
    parser.add_argument("--tickers", type=str, default=None, help="Path to tickers JSON")
    parser.add_argument("--resolve-only", action="store_true", help="Only resolve UICs, don't fetch data")
    args = parser.parse_args()

    config = load_config()
    token = args.token or config.get("saxo_token")
    if not token:
        logger.error("No Saxo token provided. Use --token or set in config.json")
        sys.exit(1)

    # Load tickers
    tickers_path = args.tickers or str(Path(__file__).parent / "data" / "tickers_gpw.json")
    if not Path(tickers_path).exists():
        logger.error(f"Tickers file not found: {tickers_path}")
        logger.info("Create tickers_gpw.json with format: [{\"symbol\": \"KGH\", \"name\": \"KGHM\", \"index\": \"WIG20\"}, ...]")
        sys.exit(1)

    tickers = load_tickers(tickers_path)
    logger.info(f"Loaded {len(tickers)} tickers")

    client = SaxoClient(token, config["saxo_base_url"], config["request_delay_ms"])

    # Step 1: Resolve UICs (skip if already resolved)
    already_resolved = [t for t in tickers if t.get("uic")]
    if len(already_resolved) > 0:
        logger.info(f"=== UICs already resolved: {len(already_resolved)}/{len(tickers)} — skipping resolve ===")
        resolved = already_resolved
        missing = [t for t in tickers if not t.get("uic")]
    else:
        logger.info("=== Resolving Saxo UICs ===")
        tickers = client.resolve_tickers(tickers, config["exchange_id"])
        resolved = [t for t in tickers if t.get("uic")]
        missing = [t for t in tickers if not t.get("uic")]
        logger.info(f"Resolved: {len(resolved)}/{len(tickers)}")
        with open(tickers_path, "w") as f:
            json.dump(tickers, f, indent=2, ensure_ascii=False)

    if missing:
        logger.warning(f"Missing UICs for: {[t['symbol'] for t in missing]}")

    if args.resolve_only:
        logger.info("Resolve-only mode. Done.")
        return

    # Step 2: Fetch OHLC for each ticker
    ohlc_dir = Path(config["data_dir"]) / "ohlc"
    total = len(resolved)
    success = 0
    errors = []

    logger.info(f"\n=== Fetching 5-year OHLC for {total} tickers ===")

    for i, t in enumerate(resolved):
        symbol = t["symbol"]
        uic = t["uic"]
        logger.info(f"[{i+1}/{total}] {symbol} (Uic={uic})...")

        try:
            candles = client.fetch_ohlc_5years(uic)
            n_saved = save_ohlc(candles, symbol, ohlc_dir)
            logger.info(f"  → {n_saved} candles saved")
            success += 1
        except PermissionError as e:
            logger.error(f"  TOKEN EXPIRED: {e}")
            logger.error("Please provide a fresh token and restart.")
            sys.exit(1)
        except Exception as e:
            logger.error(f"  Error: {e}")
            errors.append(symbol)

    # Summary
    logger.info(f"\n=== DONE ===")
    logger.info(f"Success: {success}/{total}")
    if errors:
        logger.info(f"Errors: {errors}")
    logger.info(f"Data saved to: {ohlc_dir}")


if __name__ == "__main__":
    main()
