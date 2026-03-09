#!/usr/bin/env python3
"""
Faza 5: Backtest strategii pattern matching.
Użycie: python 05_backtest.py [--horizon 5] [--confidence 0.6]
"""

import argparse
import json
import logging
import sys
import numpy as np
import pandas as pd
from pathlib import Path
from sklearn.metrics import classification_report, accuracy_score

sys.path.insert(0, str(Path(__file__).parent))
from utils.pattern_db import PatternDB
from utils.models import load_models, encode_fingerprints

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger(__name__)


def load_config() -> dict:
    config_path = Path(__file__).parent.parent / "config.json"
    with open(config_path) as f:
        return json.load(f)


def backtest_strategy(
    knn, test_fps, test_labels, test_returns, test_dates, test_tickers,
    confidence_threshold: float = 0.5,
    horizon: int = 5,
    model_name: str = "k-NN",
) -> dict:
    """
    Simulate trading based on model predictions.
    
    Strategy: 
    - If P(UP) > confidence_threshold → "BUY" signal
    - If P(DOWN) > confidence_threshold → "SELL" signal  
    - Otherwise → HOLD (no trade)
    """
    predictions = []
    signals = []
    returns_captured = []

    for i in range(len(test_fps)):
        result = knn.predict_proba(test_fps[i])
        proba = result["proba"]
        pred = max(proba, key=proba.get)
        predictions.append(pred)

        # Trading signal
        if proba.get("UP", 0) > confidence_threshold:
            signals.append("BUY")
            returns_captured.append(test_returns[i] if test_returns[i] is not None else 0)
        elif proba.get("DOWN", 0) > confidence_threshold:
            signals.append("SELL")
            returns_captured.append(-test_returns[i] if test_returns[i] is not None else 0)
        else:
            signals.append("HOLD")
            returns_captured.append(0)

    predictions = np.array(predictions)
    signals = np.array(signals)
    returns_captured = np.array(returns_captured)

    # Classification metrics
    valid_mask = test_labels != None
    acc = accuracy_score(test_labels[valid_mask], predictions[valid_mask])

    # Trading metrics
    n_trades = np.sum(signals != "HOLD")
    n_buy = np.sum(signals == "BUY")
    n_sell = np.sum(signals == "SELL")

    trade_returns = returns_captured[signals != "HOLD"]
    if len(trade_returns) > 0:
        win_rate = np.mean(trade_returns > 0)
        avg_return = np.mean(trade_returns)
        cumulative = np.cumprod(1 + returns_captured) - 1
        total_return = cumulative[-1] if len(cumulative) > 0 else 0

        # Sharpe (annualized, assuming daily returns / horizon)
        periods_per_year = 252 / horizon
        if np.std(returns_captured) > 0:
            sharpe = np.mean(returns_captured) / np.std(returns_captured) * np.sqrt(periods_per_year)
        else:
            sharpe = 0

        # Max drawdown
        cumulative_values = np.cumprod(1 + returns_captured)
        running_max = np.maximum.accumulate(cumulative_values)
        drawdowns = (cumulative_values - running_max) / running_max
        max_drawdown = np.min(drawdowns) if len(drawdowns) > 0 else 0

        # Profit factor
        wins = trade_returns[trade_returns > 0]
        losses = trade_returns[trade_returns < 0]
        profit_factor = abs(np.sum(wins) / np.sum(losses)) if len(losses) > 0 and np.sum(losses) != 0 else float('inf')
    else:
        win_rate = avg_return = total_return = sharpe = max_drawdown = profit_factor = 0

    # Buy & Hold comparison
    bh_returns = test_returns[~np.isnan(test_returns.astype(float))]
    bh_total = np.mean(bh_returns) * len(bh_returns) if len(bh_returns) > 0 else 0

    results = {
        "model": model_name,
        "horizon": horizon,
        "confidence_threshold": confidence_threshold,
        "classification_accuracy": float(acc),
        "n_test_samples": len(test_fps),
        "n_trades": int(n_trades),
        "n_buy": int(n_buy),
        "n_sell": int(n_sell),
        "n_hold": int(np.sum(signals == "HOLD")),
        "win_rate": float(win_rate),
        "avg_return_per_trade": float(avg_return),
        "total_return": float(total_return),
        "sharpe_ratio": float(sharpe),
        "max_drawdown": float(max_drawdown),
        "profit_factor": float(profit_factor),
        "buy_hold_avg_return": float(np.mean(bh_returns)) if len(bh_returns) > 0 else 0,
    }

    return results


def print_results(results: dict):
    """Pretty print backtest results."""
    r = results
    logger.info(f"\n{'='*60}")
    logger.info(f" BACKTEST: {r['model']} (horizon={r['horizon']}d, confidence>{r['confidence_threshold']:.0%})")
    logger.info(f"{'='*60}")
    logger.info(f"  Klasyfikacja accuracy: {r['classification_accuracy']:.3f}")
    logger.info(f"  Test samples:          {r['n_test_samples']}")
    logger.info(f"  Trades:                {r['n_trades']} (BUY: {r['n_buy']}, SELL: {r['n_sell']}, HOLD: {r['n_hold']})")
    logger.info(f"  Win rate:              {r['win_rate']:.1%}")
    logger.info(f"  Avg return/trade:      {r['avg_return_per_trade']:+.3%}")
    logger.info(f"  Total return:          {r['total_return']:+.2%}")
    logger.info(f"  Sharpe ratio:          {r['sharpe_ratio']:.2f}")
    logger.info(f"  Max drawdown:          {r['max_drawdown']:.2%}")
    logger.info(f"  Profit factor:         {r['profit_factor']:.2f}")
    logger.info(f"  Buy&Hold avg return:   {r['buy_hold_avg_return']:+.3%}")


def main():
    parser = argparse.ArgumentParser(description="Backtest pattern matching strategy")
    parser.add_argument("--horizon", type=int, default=None, help="Prediction horizon in days")
    parser.add_argument("--confidence", type=float, default=0.55, help="Min confidence to trade (default 0.55)")
    args = parser.parse_args()

    config = load_config()
    horizon = args.horizon or config["default_horizon"]
    latent_dim = config["autoencoder_latent_dim"]
    train_years = config["train_test_split_years"]["train"]

    db = PatternDB(config["data_dir"])
    patterns = db.load_patterns()
    if patterns is None:
        sys.exit(1)

    label_col = f"label_{horizon}d"
    return_col = f"return_{horizon}d"

    patterns = patterns.dropna(subset=[label_col, return_col]).reset_index(drop=True)

    # Split
    train_df, test_df = db.get_train_test_split(patterns, train_years)

    fp_cols = db.get_fingerprint_columns()
    test_fps = test_df[fp_cols].values
    test_labels = test_df[label_col].values
    test_returns = test_df[return_col].values.astype(float)
    test_dates = test_df["date"].values
    test_tickers = test_df["ticker"].values

    # Load models
    models_dir = Path(config["data_dir"]) / "models"
    models = load_models(models_dir, latent_dim)

    all_results = []

    # Backtest k-NN raw
    if "knn_raw" in models:
        logger.info("Backtesting k-NN raw...")
        results_raw = backtest_strategy(
            models["knn_raw"], test_fps, test_labels, test_returns,
            test_dates, test_tickers,
            confidence_threshold=args.confidence,
            horizon=horizon,
            model_name="k-NN Raw",
        )
        print_results(results_raw)
        all_results.append(results_raw)

    # Backtest autoencoder k-NN
    if "knn_ae" in models and "autoencoder" in models:
        logger.info("\nBacktesting Autoencoder k-NN...")
        test_latent = encode_fingerprints(models["autoencoder"], test_fps)
        results_ae = backtest_strategy(
            models["knn_ae"], test_latent, test_labels, test_returns,
            test_dates, test_tickers,
            confidence_threshold=args.confidence,
            horizon=horizon,
            model_name="Autoencoder k-NN",
        )
        print_results(results_ae)
        all_results.append(results_ae)

    # Test multiple confidence thresholds
    logger.info(f"\n{'='*60}")
    logger.info(f" SENSITIVITY: confidence threshold sweep")
    logger.info(f"{'='*60}")

    knn = models.get("knn_raw")
    if knn:
        for ct in [0.45, 0.50, 0.55, 0.60, 0.65, 0.70]:
            r = backtest_strategy(
                knn, test_fps, test_labels, test_returns,
                test_dates, test_tickers,
                confidence_threshold=ct, horizon=horizon,
                model_name=f"k-NN (conf>{ct:.0%})",
            )
            logger.info(f"  conf>{ct:.0%}: trades={r['n_trades']:>5}, "
                        f"win={r['win_rate']:.1%}, "
                        f"avg_ret={r['avg_return_per_trade']:+.3%}, "
                        f"sharpe={r['sharpe_ratio']:.2f}")

    # Save results
    output_path = Path(config["data_dir"]) / "backtest_results.json"
    with open(output_path, "w") as f:
        json.dump(all_results, f, indent=2)
    logger.info(f"\nResults saved to {output_path}")


if __name__ == "__main__":
    main()
