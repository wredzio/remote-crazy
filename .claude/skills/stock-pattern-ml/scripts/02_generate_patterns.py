#!/usr/bin/env python3
"""
Faza 2: Generowanie znormalizowanych wzorców (fingerprints) z danych OHLC.
Użycie: python 02_generate_patterns.py [--window 50] [--ticker KGHM]
"""

import argparse
import json
import logging
import sys
import pandas as pd
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from utils.normalizer import generate_all_patterns
from utils.pattern_db import PatternDB

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger(__name__)


def load_config() -> dict:
    config_path = Path(__file__).parent.parent / "config.json"
    with open(config_path) as f:
        return json.load(f)


def main():
    parser = argparse.ArgumentParser(description="Generate pattern fingerprints from OHLC data")
    parser.add_argument("--window", type=int, default=None, help="Window size (default from config)")
    parser.add_argument("--ticker", type=str, default=None, help="Process single ticker only")
    args = parser.parse_args()

    config = load_config()
    window_size = args.window or config["window_size"]
    horizons = config["prediction_horizons"]
    threshold = config["classification_threshold"]
    data_dir = Path(config["data_dir"])
    ohlc_dir = data_dir / "ohlc"

    if not ohlc_dir.exists():
        logger.error(f"OHLC directory not found: {ohlc_dir}")
        logger.info("Run 01_fetch_ohlc.py first.")
        sys.exit(1)

    db = PatternDB(config["data_dir"])

    # Find parquet files
    if args.ticker:
        files = list(ohlc_dir.glob(f"{args.ticker}.parquet"))
    else:
        files = sorted(ohlc_dir.glob("*.parquet"))

    if not files:
        logger.error("No OHLC parquet files found.")
        sys.exit(1)

    logger.info(f"=== Generating patterns (window={window_size}) for {len(files)} tickers ===")

    all_patterns = []
    total_count = 0

    for i, f in enumerate(files):
        ticker = f.stem
        logger.info(f"[{i+1}/{len(files)}] {ticker}...")

        try:
            ohlc = pd.read_parquet(f)
            ohlc["Date"] = pd.to_datetime(ohlc["Date"])
            ohlc = ohlc.sort_values("Date").reset_index(drop=True)

            if len(ohlc) < window_size + max(horizons):
                logger.warning(f"  Skipping {ticker}: only {len(ohlc)} days (need {window_size + max(horizons)})")
                continue

            patterns = generate_all_patterns(ohlc, ticker, window_size, horizons, threshold)

            if patterns.empty:
                logger.warning(f"  No patterns generated for {ticker}")
                continue

            all_patterns.append(patterns)
            total_count += len(patterns)
            logger.info(f"  → {len(patterns)} patterns")

        except Exception as e:
            logger.error(f"  Error processing {ticker}: {e}")

    if not all_patterns:
        logger.error("No patterns generated!")
        sys.exit(1)

    # Combine and save
    combined = pd.concat(all_patterns, ignore_index=True)
    db.save_patterns(combined, append=(args.ticker is not None))

    # Stats
    logger.info(f"\n=== DONE ===")
    logger.info(f"Total patterns: {total_count}")
    logger.info(f"Tickers: {combined['ticker'].nunique()}")
    logger.info(f"Date range: {combined['date'].min()} to {combined['date'].max()}")

    # Label distribution
    horizon = config["default_horizon"]
    label_col = f"label_{horizon}d"
    if label_col in combined.columns:
        dist = combined[label_col].value_counts(normalize=True)
        logger.info(f"\nLabel distribution ({horizon}d, threshold={threshold}):")
        for label, pct in dist.items():
            logger.info(f"  {label}: {pct:.1%}")


if __name__ == "__main__":
    main()
