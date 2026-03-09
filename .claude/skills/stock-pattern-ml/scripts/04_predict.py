#!/usr/bin/env python3
"""
Faza 4: Predykcja dla aktualnych danych spółki.
Użycie: python 04_predict.py --ticker KGHM [--token SAXO_TOKEN] [--top 10]

Może działać w dwóch trybach:
1. Z Saxo API (--token) — pobiera świeże dane
2. Z lokalnych danych (bez --token) — używa ostatniego okna z OHLC
"""

import argparse
import json
import logging
import sys
import numpy as np
import pandas as pd
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from utils.normalizer import fingerprint_from_recent
from utils.models import load_models, encode_fingerprints
from utils.pattern_db import PatternDB

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger(__name__)


def load_config() -> dict:
    config_path = Path(__file__).parent.parent / "config.json"
    with open(config_path) as f:
        return json.load(f)


def get_recent_ohlc(ticker: str, config: dict, token: str = None) -> pd.DataFrame:
    """Get recent OHLC — from API or local file."""
    if token:
        from utils.saxo_client import SaxoClient
        client = SaxoClient(token, config["saxo_base_url"], config["request_delay_ms"])

        # Load tickers to find UIC
        tickers_path = Path(__file__).parent / "data" / "tickers_gpw.json"
        with open(tickers_path) as f:
            tickers = json.load(f)

        uic = None
        for t in tickers:
            if t["symbol"].upper() == ticker.upper():
                uic = t.get("uic")
                break

        if not uic:
            uic = client.get_uic_for_symbol(ticker)

        if not uic:
            raise ValueError(f"Cannot find UIC for {ticker}")

        from datetime import datetime, timedelta
        from_date = (datetime.now() - timedelta(days=100)).strftime("%Y-%m-%d")
        candles = client.fetch_ohlc(uic, from_date, count=100)

        records = []
        for c in candles:
            records.append({
                "Date": c["Time"][:10],
                "Open": c.get("Open", c.get("OpenBid", 0)),
                "High": c.get("High", c.get("HighBid", 0)),
                "Low": c.get("Low", c.get("LowBid", 0)),
                "Close": c.get("Close", c.get("CloseBid", 0)),
            })
        df = pd.DataFrame(records)
        df["Date"] = pd.to_datetime(df["Date"])
        return df.sort_values("Date").reset_index(drop=True)
    else:
        # Use local data
        ohlc_path = Path(config["data_dir"]) / "ohlc" / f"{ticker.upper()}.parquet"
        if not ohlc_path.exists():
            raise FileNotFoundError(f"No local data for {ticker}. Use --token to fetch from Saxo.")
        df = pd.read_parquet(ohlc_path)
        df["Date"] = pd.to_datetime(df["Date"])
        return df.sort_values("Date").reset_index(drop=True)


def format_prediction(ticker: str, result_raw: dict, result_ae: dict = None, date: str = "", top_n: int = 5) -> str:
    """Format prediction output."""
    lines = []
    lines.append(f"\n{'='*60}")
    lines.append(f" PROGNOZA: {ticker.upper()} ({date})")
    lines.append(f"{'='*60}")

    # Raw k-NN
    p = result_raw["proba"]
    lines.append(f"\n📊 Metoda k-NN (raw fingerprints):")
    lines.append(f"   Wzrost (>+1%):   {p.get('UP', 0):6.1%}")
    lines.append(f"   Flat (-1%~+1%):  {p.get('FLAT', 0):6.1%}")
    lines.append(f"   Spadek (<-1%):   {p.get('DOWN', 0):6.1%}")
    lines.append(f"   Średni zwrot:    {result_raw.get('mean_return', 0):+.2%}")
    lines.append(f"   Mediana zwrot:   {result_raw.get('median_return', 0):+.2%}")
    lines.append(f"   Odch. std:       {result_raw.get('std_return', 0):.2%}")

    # Autoencoder k-NN
    if result_ae:
        p2 = result_ae["proba"]
        lines.append(f"\n📊 Metoda Autoencoder k-NN (compressed):")
        lines.append(f"   Wzrost (>+1%):   {p2.get('UP', 0):6.1%}")
        lines.append(f"   Flat (-1%~+1%):  {p2.get('FLAT', 0):6.1%}")
        lines.append(f"   Spadek (<-1%):   {p2.get('DOWN', 0):6.1%}")
        lines.append(f"   Średni zwrot:    {result_ae.get('mean_return', 0):+.2%}")
        lines.append(f"   Mediana zwrot:   {result_ae.get('median_return', 0):+.2%}")

    # Top neighbors
    neighbors = result_raw.get("neighbors", [])
    if neighbors:
        lines.append(f"\n🔍 Top {min(top_n, len(neighbors))} najbardziej podobnych wzorców:")
        for i, n in enumerate(neighbors[:top_n]):
            ret_str = f"{n['future_return']:+.2%}" if n['future_return'] is not None else "N/A"
            lines.append(f"   {i+1}. {n['ticker']:>8} {n['date'][:10]}  "
                        f"(sim: {n['similarity']:.3f})  → {ret_str}  [{n['label']}]")

    lines.append(f"\n{'='*60}")
    lines.append("⚠️  To NIE jest rekomendacja inwestycyjna.")
    lines.append("    Wyniki oparte na historycznych wzorcach — przeszłość nie gwarantuje przyszłości.")
    lines.append(f"{'='*60}\n")

    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description="Predict future movement for a ticker")
    parser.add_argument("--ticker", type=str, required=True, help="Ticker symbol (e.g., KGHM)")
    parser.add_argument("--token", type=str, default=None, help="Saxo API token for fresh data")
    parser.add_argument("--top", type=int, default=5, help="Number of top neighbors to show")
    parser.add_argument("--horizon", type=int, default=None, help="Prediction horizon override")
    args = parser.parse_args()

    config = load_config()
    window_size = config["window_size"]
    latent_dim = config["autoencoder_latent_dim"]

    # Load models
    models_dir = Path(config["data_dir"]) / "models"
    models = load_models(models_dir, latent_dim)

    if "knn_raw" not in models:
        logger.error("No trained models found. Run 03_train_model.py first.")
        sys.exit(1)

    # Get recent OHLC
    logger.info(f"Getting data for {args.ticker}...")
    ohlc = get_recent_ohlc(args.ticker, config, args.token)
    last_date = ohlc["Date"].iloc[-1].strftime("%Y-%m-%d")
    last_close = ohlc["Close"].iloc[-1]
    logger.info(f"Last date: {last_date}, Close: {last_close:.2f}")

    # Generate fingerprint
    fp = fingerprint_from_recent(ohlc, window_size)
    if fp is None:
        logger.error(f"Cannot generate fingerprint. Need at least {window_size} days of data.")
        sys.exit(1)

    # Predict with raw k-NN
    knn_raw = models["knn_raw"]
    result_raw = knn_raw.predict_proba(fp, return_neighbors=True)

    # Predict with autoencoder k-NN (if available)
    result_ae = None
    if "knn_ae" in models and "autoencoder" in models:
        latent = encode_fingerprints(models["autoencoder"], fp.reshape(1, -1))
        knn_ae = models["knn_ae"]
        result_ae = knn_ae.predict_proba(latent[0], return_neighbors=True)

    # Output
    output = format_prediction(args.ticker, result_raw, result_ae, last_date, args.top)
    print(output)

    # Also save to JSON for programmatic access
    prediction = {
        "ticker": args.ticker.upper(),
        "date": last_date,
        "close": float(last_close),
        "knn_raw": {
            "proba": result_raw["proba"],
            "mean_return": result_raw.get("mean_return"),
            "median_return": result_raw.get("median_return"),
        },
    }
    if result_ae:
        prediction["knn_ae"] = {
            "proba": result_ae["proba"],
            "mean_return": result_ae.get("mean_return"),
            "median_return": result_ae.get("median_return"),
        }

    output_path = Path(config["data_dir"]) / "predictions" / f"{args.ticker.upper()}_{last_date}.json"
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with open(output_path, "w") as f:
        json.dump(prediction, f, indent=2)
    logger.info(f"Prediction saved to {output_path}")


if __name__ == "__main__":
    main()
