"""Normalization logic for generating pattern fingerprints with trend context."""

import numpy as np
import pandas as pd
from typing import Optional


# Number of extra context features appended after the 250 candle dims
N_CONTEXT_FEATURES = 10


def normalize_window(window_df: pd.DataFrame, window_size: int = 50) -> Optional[np.ndarray]:
    """
    Generate normalized 50x5 fingerprint from OHLC window.

    Returns:
        np.ndarray of shape (window_size, 5) with values in [0, 1]
        Columns: [norm_open, norm_close, norm_top, norm_bottom, norm_avg]
        Returns None if window has zero range (no price movement)
    """
    if len(window_df) != window_size:
        return None

    opens = window_df["Open"].values
    highs = window_df["High"].values
    lows = window_df["Low"].values
    closes = window_df["Close"].values

    all_vals = np.concatenate([opens, highs, lows, closes])
    w_min = np.min(all_vals)
    w_max = np.max(all_vals)
    w_range = w_max - w_min

    if w_range < 1e-10:
        return None

    def norm(arr):
        return (arr - w_min) / w_range

    norm_open = norm(opens)
    norm_close = norm(closes)
    norm_top = np.maximum(norm_open, norm_close)
    norm_bottom = np.minimum(norm_open, norm_close)
    norm_avg = (norm_open + norm_close) / 2

    fingerprint = np.column_stack([
        norm_open, norm_close, norm_top, norm_bottom, norm_avg,
    ])

    return fingerprint


def compute_context_features(ohlc_df: pd.DataFrame, end_idx: int, window_size: int = 50) -> Optional[np.ndarray]:
    """
    Compute trend/momentum/volatility context features for the window ending at end_idx.

    These features tell the model WHERE the pattern sits in the bigger picture:
    - Is it in an uptrend or downtrend?
    - Is momentum accelerating or decelerating?
    - How volatile is it relative to its own history?
    - Is volume confirming the move?

    Returns:
        np.ndarray of shape (N_CONTEXT_FEATURES,) with values roughly in [-1, 1] or [0, 1]
        Returns None if not enough data
    """
    # Need extra lookback for SMA50 and longer indicators
    lookback_needed = end_idx + 1  # all data up to and including end_idx
    if lookback_needed < window_size:
        return None

    closes = ohlc_df["Close"].values[:end_idx + 1]
    volumes = ohlc_df["Volume"].values[:end_idx + 1] if "Volume" in ohlc_df.columns else None
    highs = ohlc_df["High"].values[:end_idx + 1]
    lows = ohlc_df["Low"].values[:end_idx + 1]

    current_close = closes[-1]
    if current_close <= 0:
        return None

    # ── 1. Rate of Change (momentum) ──────────────────────────
    # ROC_5: 1-week momentum
    roc_5 = (current_close / closes[-6] - 1) if len(closes) >= 6 else 0
    # ROC_20: 1-month momentum
    roc_20 = (current_close / closes[-21] - 1) if len(closes) >= 21 else 0
    # ROC_50: ~2.5 month momentum (full window trend direction!)
    roc_50 = (current_close / closes[-51] - 1) if len(closes) >= 51 else 0

    # Clip to [-0.5, 0.5] and scale to [-1, 1]
    roc_5 = np.clip(roc_5 * 5, -1, 1)    # ±20% -> ±1
    roc_20 = np.clip(roc_20 * 3, -1, 1)   # ±33% -> ±1
    roc_50 = np.clip(roc_50 * 2, -1, 1)   # ±50% -> ±1

    # ── 2. Trend position (where is price vs moving averages) ──
    # SMA20 position: >0 means above SMA (bullish)
    sma20 = np.mean(closes[-20:]) if len(closes) >= 20 else current_close
    sma20_pos = np.clip((current_close / sma20 - 1) * 10, -1, 1)

    # SMA50 position
    sma50 = np.mean(closes[-50:]) if len(closes) >= 50 else current_close
    sma50_pos = np.clip((current_close / sma50 - 1) * 5, -1, 1)

    # Trend slope: linear regression slope of last 20 closes, normalized
    if len(closes) >= 20:
        x = np.arange(20)
        y = closes[-20:]
        slope = np.polyfit(x, y, 1)[0]
        slope_norm = np.clip(slope / current_close * 100, -1, 1)
    else:
        slope_norm = 0

    # ── 3. Volatility ─────────────────────────────────────────
    # ATR normalized: current ATR vs its own 50-day average
    if len(closes) >= 15:
        trs = []
        for j in range(1, min(15, len(closes))):
            tr = max(
                highs[-j] - lows[-j],
                abs(highs[-j] - closes[-j - 1]),
                abs(lows[-j] - closes[-j - 1]),
            )
            trs.append(tr)
        atr = np.mean(trs)
        atr_pct = atr / current_close  # ATR as % of price
        # Normalize: 1% ATR -> 0, 5% -> 1
        atr_norm = np.clip((atr_pct - 0.01) / 0.04, 0, 1)
    else:
        atr_norm = 0.5

    # Bollinger Band position: where is close within BB(20,2)?
    if len(closes) >= 20:
        sma = np.mean(closes[-20:])
        std = np.std(closes[-20:])
        if std > 0:
            bb_pos = np.clip((current_close - sma) / (2 * std), -1, 1)
        else:
            bb_pos = 0
    else:
        bb_pos = 0

    # ── 4. Volume context ─────────────────────────────────────
    if volumes is not None and len(volumes) >= 20:
        vol_sma20 = np.mean(volumes[-20:])
        vol_sma5 = np.mean(volumes[-5:]) if len(volumes) >= 5 else vol_sma20
        # Volume trend: recent volume vs average (>1 = increasing)
        vol_ratio = np.clip(vol_sma5 / vol_sma20 - 1, -1, 1) if vol_sma20 > 0 else 0
        # Volume on up vs down days (last 20)
        last20_ret = np.diff(closes[-21:])
        last20_vol = volumes[-20:]
        up_vol = np.mean(last20_vol[last20_ret > 0]) if np.any(last20_ret > 0) else 0
        dn_vol = np.mean(last20_vol[last20_ret <= 0]) if np.any(last20_ret <= 0) else 0
        vol_bias = np.clip((up_vol / dn_vol - 1), -1, 1) if dn_vol > 0 else 0
    else:
        vol_ratio = 0
        vol_bias = 0

    features = np.array([
        roc_5,       # 0: short-term momentum
        roc_20,      # 1: medium-term momentum
        roc_50,      # 2: long-term momentum (trend direction!)
        sma20_pos,   # 3: price vs SMA20
        sma50_pos,   # 4: price vs SMA50
        slope_norm,  # 5: trend slope
        atr_norm,    # 6: volatility level
        bb_pos,      # 7: Bollinger Band position
        vol_ratio,   # 8: volume trend
        vol_bias,    # 9: volume up/down bias
    ], dtype=np.float64)

    return features


def compute_future_returns(close_prices: np.ndarray, current_idx: int, horizons: list[int] = [1, 5, 10, 20]) -> dict:
    """Compute future returns for multiple horizons."""
    base_price = close_prices[current_idx]
    returns = {}

    for h in horizons:
        future_idx = current_idx + h
        if future_idx < len(close_prices) and base_price > 0:
            returns[f"return_{h}d"] = (close_prices[future_idx] / base_price) - 1
        else:
            returns[f"return_{h}d"] = None

    return returns


def classify_return(ret: Optional[float], threshold: float = 0.01) -> Optional[str]:
    """Classify return into UP / FLAT / DOWN."""
    if ret is None:
        return None
    if ret > threshold:
        return "UP"
    elif ret < -threshold:
        return "DOWN"
    else:
        return "FLAT"


def generate_all_patterns(
    ohlc_df: pd.DataFrame,
    ticker: str,
    window_size: int = 50,
    horizons: list[int] = [1, 5, 10, 20],
    threshold: float = 0.01,
) -> pd.DataFrame:
    """
    Generate all pattern fingerprints for a single ticker.
    Now includes trend context features appended to the candle fingerprint.

    Returns:
        DataFrame with columns:
        - ticker, date
        - fp_000 ... fp_249 (candle shape)
        - ctx_00 ... ctx_09 (trend/momentum/vol context)
        - return_Xd, label_Xd
    """
    close_prices = ohlc_df["Close"].values
    records = []
    n_days = len(ohlc_df)

    for i in range(window_size, n_days):
        window = ohlc_df.iloc[i - window_size: i]
        fingerprint = normalize_window(window, window_size)

        if fingerprint is None:
            continue

        fp_flat = fingerprint.flatten()

        # Context features (trend, momentum, volatility, volume)
        ctx = compute_context_features(ohlc_df, i - 1, window_size)
        if ctx is None:
            continue

        # Future returns
        returns = compute_future_returns(close_prices, i - 1, horizons)

        record = {
            "ticker": ticker,
            "date": ohlc_df.iloc[i - 1]["Date"],
            "close_price": close_prices[i - 1],
        }

        # Candle fingerprint columns
        for j, val in enumerate(fp_flat):
            record[f"fp_{j:03d}"] = val

        # Context feature columns
        for j, val in enumerate(ctx):
            record[f"ctx_{j:02d}"] = val

        # Returns and labels
        for h in horizons:
            key = f"return_{h}d"
            record[key] = returns[key]
            record[f"label_{h}d"] = classify_return(returns[key], threshold)

        records.append(record)

    if not records:
        return pd.DataFrame()

    return pd.DataFrame(records)


def fingerprint_from_recent(ohlc_df: pd.DataFrame, window_size: int = 50) -> Optional[np.ndarray]:
    """
    Generate fingerprint + context from most recent window_size days.
    Used for prediction on current data.

    Returns:
        Flattened numpy array (250 candle + 10 context = 260 dims), or None
    """
    if len(ohlc_df) < window_size:
        return None

    end_idx = len(ohlc_df) - 1
    window = ohlc_df.iloc[end_idx - window_size + 1: end_idx + 1]
    fp = normalize_window(window, window_size)

    if fp is None:
        return None

    ctx = compute_context_features(ohlc_df, end_idx, window_size)
    if ctx is None:
        return fp.flatten()

    return np.concatenate([fp.flatten(), ctx])
