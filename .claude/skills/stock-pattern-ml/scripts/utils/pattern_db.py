"""Pattern database management — load, save, query patterns in Parquet."""

import pandas as pd
import numpy as np
from pathlib import Path
from typing import Optional


class PatternDB:
    """Manages the pattern fingerprint database."""

    def __init__(self, data_dir: str = "./scripts/data"):
        self.data_dir = Path(data_dir)
        self.patterns_dir = self.data_dir / "patterns"
        self.patterns_dir.mkdir(parents=True, exist_ok=True)
        self.patterns_file = self.patterns_dir / "all_patterns.parquet"

    def save_patterns(self, df: pd.DataFrame, append: bool = True):
        """Save patterns, optionally appending to existing."""
        if append and self.patterns_file.exists():
            existing = pd.read_parquet(self.patterns_file)
            # Remove duplicates (same ticker + date)
            existing_keys = set(zip(existing["ticker"], existing["date"]))
            new_rows = df[~df.apply(lambda r: (r["ticker"], r["date"]) in existing_keys, axis=1)]
            combined = pd.concat([existing, new_rows], ignore_index=True)
            combined.to_parquet(self.patterns_file, index=False)
            print(f"Appended {len(new_rows)} new patterns (total: {len(combined)})")
        else:
            df.to_parquet(self.patterns_file, index=False)
            print(f"Saved {len(df)} patterns")

    def load_patterns(self) -> Optional[pd.DataFrame]:
        """Load all patterns from database."""
        if not self.patterns_file.exists():
            print("No pattern database found. Run pattern generation first.")
            return None
        return pd.read_parquet(self.patterns_file)

    def get_fingerprint_columns(self) -> list[str]:
        """Get list of fingerprint + context column names."""
        fp_cols = [f"fp_{i:03d}" for i in range(250)]
        ctx_cols = [f"ctx_{i:02d}" for i in range(10)]
        # Return ctx cols only if they exist in the saved data
        if self.patterns_file.exists():
            import pyarrow.parquet as pq
            schema = pq.read_schema(self.patterns_file)
            if "ctx_00" in schema.names:
                return fp_cols + ctx_cols
        return fp_cols

    def get_fingerprints_matrix(self, df: pd.DataFrame) -> np.ndarray:
        """Extract fingerprint matrix from DataFrame."""
        fp_cols = self.get_fingerprint_columns()
        return df[fp_cols].values

    def get_train_test_split(self, df: pd.DataFrame, train_years: int = 4) -> tuple[pd.DataFrame, pd.DataFrame]:
        """
        Chronological train/test split.
        Train = first N years, Test = rest.
        """
        df = df.sort_values("date").reset_index(drop=True)
        dates = pd.to_datetime(df["date"])
        min_date = dates.min()
        cutoff = min_date + pd.DateOffset(years=train_years)

        train = df[dates < cutoff]
        test = df[dates >= cutoff]

        print(f"Train: {len(train)} patterns ({dates[dates < cutoff].min().date()} to {dates[dates < cutoff].max().date()})")
        print(f"Test:  {len(test)} patterns ({dates[dates >= cutoff].min().date()} to {dates[dates >= cutoff].max().date()})")

        return train, test

    def get_stats(self) -> dict:
        """Get database statistics."""
        if not self.patterns_file.exists():
            return {"status": "empty", "count": 0}

        df = pd.read_parquet(self.patterns_file)
        dates = pd.to_datetime(df["date"])

        return {
            "status": "ready",
            "total_patterns": len(df),
            "tickers": df["ticker"].nunique(),
            "ticker_list": sorted(df["ticker"].unique().tolist()),
            "date_range": f"{dates.min().date()} to {dates.max().date()}",
            "size_mb": round(self.patterns_file.stat().st_size / 1024 / 1024, 1),
        }
