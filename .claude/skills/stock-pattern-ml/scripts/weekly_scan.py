#!/usr/bin/env python3
"""
Weekly portfolio scanner — v5 pipeline for live trading.

Scores all 91 GPW stocks using the proven v5 pipeline:
  k-NN regression + volume confirmation + ATR regime + SMA filter

Shows: top picks, position sizes, and buy/sell actions vs current portfolio.

Usage:
  # Using local cached data (fast, no API needed)
  python3 weekly_scan.py

  # Refresh OHLC from Saxo API first
  python3 weekly_scan.py --refresh

  # Specify current portfolio (ticker:shares pairs)
  python3 weekly_scan.py --portfolio "PKO:200,CDR:30,KGH:50"

  # Specify capital
  python3 weekly_scan.py --capital 50000
"""

import argparse
import json
import sys
import numpy as np
import pandas as pd
from pathlib import Path
from datetime import datetime

sys.path.insert(0, str(Path(__file__).parent))
from utils.normalizer import normalize_window, compute_context_features, N_CONTEXT_FEATURES
from utils.pattern_db import PatternDB
from utils.models import PatternKNN

# -- Config (v5 optimal) ---------------------------------------------------
CTX_WEIGHT = 5.0
TOP_N = 3
HYSTERESIS = 10
MIN_HOLD_WEEKS = 2
COMMISSION_PCT = 0.0029
MIN_COMMISSION = 5.0


def compute_sma(closes, idx, period):
    if idx < period - 1:
        return closes[idx]
    return np.mean(closes[idx - period + 1: idx + 1])


def volume_confirmation(ohlc, idx, lookback=20):
    if "Volume" not in ohlc.columns:
        return 1.0
    closes = ohlc["Close"].values
    volumes = ohlc["Volume"].values
    if idx < lookback + 1:
        return 1.0
    vol_avg = np.mean(volumes[idx - lookback:idx])
    if vol_avg <= 0:
        return 1.0
    rvol = volumes[idx] / vol_avg

    obv = np.zeros(lookback + 1)
    for j in range(1, lookback + 1):
        k = idx - lookback + j
        if k >= len(closes):
            break
        if closes[k] > closes[k - 1]:
            obv[j] = obv[j - 1] + volumes[k]
        elif closes[k] < closes[k - 1]:
            obv[j] = obv[j - 1] - volumes[k]
        else:
            obv[j] = obv[j - 1]

    x = np.arange(len(obv))
    obv_slope = np.polyfit(x, obv, 1)[0]
    obv_slope_norm = np.clip(obv_slope / (vol_avg + 1e-9), -1, 1)
    rvol_score = np.clip((rvol - 1.0) / 1.0, -0.5, 0.5)
    obv_score = np.clip(obv_slope_norm, -0.5, 0.5)
    return 1.0 + rvol_score * 0.3 + obv_score * 0.3


def atr_regime_score(ohlc, idx, atr_period=14, slow_period=50):
    if idx < slow_period + atr_period:
        return 1.0
    highs = ohlc["High"].values
    lows = ohlc["Low"].values
    closes = ohlc["Close"].values

    def atr_at(i):
        trs = []
        for j in range(max(1, i - atr_period + 1), i + 1):
            tr = max(highs[j] - lows[j],
                     abs(highs[j] - closes[j - 1]),
                     abs(lows[j] - closes[j - 1]))
            trs.append(tr)
        return np.mean(trs) if trs else 0

    current_atr = atr_at(idx)
    atr_samples = [atr_at(i) for i in range(idx - slow_period, idx, 5)]
    atr_avg = np.mean(atr_samples) if atr_samples else current_atr
    ratio = current_atr / atr_avg if atr_avg > 0 else 1.0

    if ratio < 1.0:
        return 1.0 + (1.0 - ratio) * 0.4
    elif ratio > 1.3:
        return max(0.6, 1.0 - (ratio - 1.3) * 0.4)
    return 1.0


def build_knn(patterns_df, config, horizon=5):
    label_col = f"label_{horizon}d"
    return_col = f"return_{horizon}d"
    train = patterns_df.dropna(subset=[label_col, return_col]).copy()
    if len(train) < 200:
        return None
    fp_cols = [f"fp_{i:03d}" for i in range(250)]
    ctx_cols = [f"ctx_{i:02d}" for i in range(N_CONTEXT_FEATURES)]
    has_ctx = all(c in train.columns for c in ctx_cols)
    all_cols = fp_cols + (ctx_cols if has_ctx else [])
    fps = train[all_cols].values.copy()
    if has_ctx:
        fps[:, 250:] *= CTX_WEIGHT
    knn = PatternKNN(n_neighbors=config["knn_neighbors"], metric="cosine")
    knn.fit(fps, train[label_col].values, train[return_col].values)
    return knn


def score_all_tickers(ohlc_cache, tickers, knn_5d, knn_10d, config):
    """Score all tickers using v5 pipeline. Returns sorted list of scores."""
    window_size = config["window_size"]
    results = []
    n_sma_blocked = 0
    n_signal_blocked = 0

    for tk in tickers:
        if tk not in ohlc_cache:
            continue
        ohlc = ohlc_cache[tk]
        full_idx = len(ohlc) - 1  # last available day
        if full_idx < window_size + 50:
            continue

        close = ohlc.iloc[full_idx]["Close"]
        closes_arr = ohlc["Close"].values
        last_date = ohlc.iloc[full_idx]["Date"]

        # SMA filter
        sma50 = compute_sma(closes_arr, full_idx, 50)
        sma20 = compute_sma(closes_arr, full_idx, 20)
        if not (close > sma50 and sma20 > sma50):
            n_sma_blocked += 1
            continue

        # Fingerprint
        window = ohlc.iloc[full_idx - window_size + 1: full_idx + 1]
        fp = normalize_window(window, window_size)
        if fp is None:
            continue
        fp_flat = fp.flatten()
        ctx = compute_context_features(ohlc, full_idx, window_size)
        if ctx is not None:
            fp_flat = np.concatenate([fp_flat, ctx * CTX_WEIGHT])

        # k-NN regression (multi-horizon consensus)
        res_5d = knn_5d.predict_proba(fp_flat)
        res_10d = knn_10d.predict_proba(fp_flat) if knn_10d else res_5d

        w_ret_5d = res_5d.get("weighted_return", res_5d.get("mean_return", 0))
        w_ret_10d = res_10d.get("weighted_return", res_10d.get("mean_return", 0))
        predicted_return = (w_ret_5d + w_ret_10d) / 2

        p_pos_5d = res_5d.get("p_positive_weighted", res_5d["proba"]["UP"])
        p_pos_10d = res_10d.get("p_positive_weighted", res_10d["proba"]["UP"])
        p_positive = (p_pos_5d + p_pos_10d) / 2

        confidence = (res_5d.get("confidence", 0.5) + res_10d.get("confidence", 0.5)) / 2
        w_std = (res_5d.get("weighted_std", 0.1) + res_10d.get("weighted_std", 0.1)) / 2

        if predicted_return <= 0 or p_positive <= 0.5:
            n_signal_blocked += 1
            continue

        # Confirmation: volume + ATR
        vol_mult = volume_confirmation(ohlc, full_idx)
        atr_mult = atr_regime_score(ohlc, full_idx)

        # ATR% for sizing
        highs = ohlc["High"].values
        lows = ohlc["Low"].values
        atr_14 = np.mean([max(highs[j] - lows[j], abs(highs[j] - closes_arr[j-1]), abs(lows[j] - closes_arr[j-1]))
                          for j in range(max(1, full_idx - 13), full_idx + 1)])
        atr_pct = atr_14 / close if close > 0 else 0.05

        final_score = predicted_return * vol_mult * atr_mult

        results.append({
            "ticker": tk,
            "close": round(close, 2),
            "date": str(last_date)[:10],
            "predicted_return": round(predicted_return * 100, 2),
            "p_positive": round(p_positive * 100, 1),
            "confidence": round(confidence, 3),
            "weighted_std": round(w_std * 100, 2),
            "vol_mult": round(vol_mult, 3),
            "atr_mult": round(atr_mult, 3),
            "atr_pct": round(atr_pct * 100, 2),
            "score": round(final_score * 10000, 1),
        })

    results.sort(key=lambda x: x["score"], reverse=True)
    return results, n_sma_blocked, n_signal_blocked


def compute_position_sizes(picks, available_capital):
    """Score x inverse-vol sizing, clamped [15%, 50%]."""
    if not picks:
        return []
    raw_weights = []
    for s in picks:
        w = max(s["predicted_return"], 0.01) / max(s["atr_pct"], 1.0)
        raw_weights.append(w)
    total_w = sum(raw_weights)
    weights = [w / total_w for w in raw_weights]
    weights = [max(0.15, min(0.50, w)) for w in weights]
    total_w = sum(weights)
    weights = [w / total_w for w in weights]

    sized = []
    for s, weight in zip(picks, weights):
        alloc = available_capital * weight
        shares = int(alloc // s["close"])
        cost = shares * s["close"]
        comm = max(cost * COMMISSION_PCT, MIN_COMMISSION)
        sized.append({
            **s,
            "weight_pct": round(weight * 100, 1),
            "alloc_pln": round(alloc, 0),
            "shares": shares,
            "cost_pln": round(cost, 0),
            "commission": round(comm, 0),
        })
    return sized


def main():
    parser = argparse.ArgumentParser(description="Weekly Portfolio Scanner — v5 pipeline")
    parser.add_argument("--capital", type=float, default=50000, help="Total capital (PLN)")
    parser.add_argument("--portfolio", type=str, default="", help="Current holdings: 'PKO:200,CDR:30'")
    parser.add_argument("--refresh", action="store_true", help="Refresh OHLC from Saxo API first")
    parser.add_argument("--top", type=int, default=20, help="Show top N scored stocks")
    args = parser.parse_args()

    config = json.load(open(Path(__file__).parent.parent / "config.json"))
    data_dir = Path(config["data_dir"])
    today = datetime.now().strftime("%Y-%m-%d (%A)")

    if args.refresh:
        import subprocess
        print("Refreshing OHLC data from Saxo API...")
        subprocess.run([sys.executable, str(Path(__file__).parent / "01_fetch_ohlc.py")], check=True)
        print("Regenerating patterns...")
        subprocess.run([sys.executable, str(Path(__file__).parent / "02_generate_patterns.py")], check=True)

    # Load data
    print("Loading data...")
    ohlc_cache = {}
    tickers = []
    for f in sorted((data_dir / "ohlc").glob("*.parquet")):
        ticker = f.stem
        df = pd.read_parquet(f)
        df["Date"] = pd.to_datetime(df["Date"])
        df = df.sort_values("Date").reset_index(drop=True)
        ohlc_cache[ticker] = df
        tickers.append(ticker)

    db = PatternDB(config["data_dir"])
    all_patterns = db.load_patterns()
    if all_patterns is None:
        print("ERROR: No patterns found. Run 02_generate_patterns.py first.")
        sys.exit(1)

    # Build k-NN models (using ALL available data for live prediction)
    print("Building k-NN models...")
    knn_5d = build_knn(all_patterns, config, horizon=5)
    knn_10d = build_knn(all_patterns, config, horizon=10)
    if knn_5d is None:
        print("ERROR: Not enough training data.")
        sys.exit(1)

    # Score all tickers
    print("Scoring all tickers...")
    scores, n_sma, n_signal = score_all_tickers(ohlc_cache, tickers, knn_5d, knn_10d, config)

    # Parse current portfolio
    current = {}
    if args.portfolio:
        for item in args.portfolio.split(","):
            parts = item.strip().split(":")
            if len(parts) == 2:
                current[parts[0].upper()] = int(parts[1])

    # Calculate portfolio value
    portfolio_value = 0
    for tk, shares in current.items():
        if tk in ohlc_cache:
            price = ohlc_cache[tk]["Close"].values[-1]
            portfolio_value += shares * price

    available = args.capital - portfolio_value

    # Top picks
    top_picks = scores[:TOP_N]
    sized_picks = compute_position_sizes(top_picks, max(available, args.capital))

    # -- Output ---------------------------------------------------------------
    ref_date = scores[0]["date"] if scores else "?"
    print(f"\n{'='*90}")
    print(f"  WEEKLY SCAN — {today}")
    print(f"  Data as of: {ref_date} | {len(tickers)} stocks | {len(scores)} passed filters")
    print(f"  SMA blocked: {n_sma} | Signal blocked: {n_signal}")
    print(f"{'='*90}")

    # Top N picks
    print(f"\n  TOP {TOP_N} PICKS (v5 pipeline: k-NN regression + vol + ATR + SMA)")
    print(f"  {'-'*85}")
    print(f"  {'#':>2} {'Ticker':>8} {'Close':>8} {'Pred%':>7} {'P(+)%':>6} {'Conf':>6} "
          f"{'Vol':>5} {'ATR':>5} {'Score':>7} {'Alloc':>8} {'Shares':>7}")
    print(f"  {'-'*85}")

    for i, s in enumerate(sized_picks):
        print(f"  {i+1:>2} {s['ticker']:>8} {s['close']:>7.1f} {s['predicted_return']:>+6.2f}% "
              f"{s['p_positive']:>5.1f}% {s['confidence']:>5.3f} "
              f"{s['vol_mult']:>5.2f} {s['atr_mult']:>5.2f} {s['score']:>7.1f} "
              f"{s['alloc_pln']:>7,.0f} {s['shares']:>7}")

    # Full ranking
    print(f"\n  FULL RANKING (top {min(args.top, len(scores))} of {len(scores)} passing)")
    print(f"  {'-'*85}")
    print(f"  {'#':>2} {'Ticker':>8} {'Close':>8} {'Pred%':>7} {'P(+)%':>6} {'Conf':>6} "
          f"{'Vol':>5} {'ATR':>5} {'ATR%':>5} {'Score':>7}")
    print(f"  {'-'*85}")

    for i, s in enumerate(scores[:args.top]):
        marker = " *" if s["ticker"] in [p["ticker"] for p in top_picks] else "  "
        held = " H" if s["ticker"] in current else "  "
        print(f"  {i+1:>2} {s['ticker']:>8} {s['close']:>7.1f} {s['predicted_return']:>+6.2f}% "
              f"{s['p_positive']:>5.1f}% {s['confidence']:>5.3f} "
              f"{s['vol_mult']:>5.2f} {s['atr_mult']:>5.2f} {s['atr_pct']:>4.1f}% "
              f"{s['score']:>7.1f}{marker}{held}")

    # Actions
    if current:
        print(f"\n  ACTIONS")
        print(f"  {'-'*85}")
        print(f"  Portfolio value: {portfolio_value:,.0f} PLN | Available: {available:,.0f} PLN")

        top_tickers = {s["ticker"] for s in top_picks}
        # Rank of current holdings
        rank_map = {s["ticker"]: i for i, s in enumerate(scores)}

        # Sells: held stocks that dropped below hysteresis threshold
        for tk, shares in current.items():
            rank = rank_map.get(tk, 999)
            if rank >= TOP_N + HYSTERESIS:
                price = ohlc_cache[tk]["Close"].values[-1] if tk in ohlc_cache else 0
                print(f"  SELL  {tk:>8}  {shares} shares @ {price:.1f}  (rank #{rank+1}, below threshold)")
            elif tk in top_tickers:
                print(f"  HOLD  {tk:>8}  {shares} shares  (rank #{rank+1}, still top {TOP_N})")
            else:
                print(f"  HOLD  {tk:>8}  {shares} shares  (rank #{rank+1}, within hysteresis)")

        # Buys: top picks not yet held
        for s in sized_picks:
            if s["ticker"] not in current:
                print(f"  BUY   {s['ticker']:>8}  {s['shares']} shares @ {s['close']:.1f}  "
                      f"({s['weight_pct']:.0f}% alloc, ~{s['cost_pln']:,.0f} PLN)")
    else:
        print(f"\n  Tip: use --portfolio 'PKO:200,CDR:30' to see buy/sell actions")

    print(f"\n{'='*90}")
    print(f"  Config: top_n={TOP_N}, hysteresis={HYSTERESIS}, min_hold={MIN_HOLD_WEEKS}w, sizing=score_vol")
    print(f"  This is NOT investment advice. Past patterns do not guarantee future results.")
    print(f"{'='*90}\n")

    # Save results
    output = {
        "scan_date": today,
        "data_date": ref_date,
        "capital": args.capital,
        "n_tickers": len(tickers),
        "n_passing": len(scores),
        "top_picks": sized_picks,
        "full_ranking": scores[:args.top],
    }
    output_dir = data_dir / "scans"
    output_dir.mkdir(parents=True, exist_ok=True)
    scan_file = output_dir / f"scan_{datetime.now().strftime('%Y%m%d')}.json"
    with open(scan_file, "w") as f:
        json.dump(output, f, indent=2, default=str)
    print(f"Saved to {scan_file}")


if __name__ == "__main__":
    main()
