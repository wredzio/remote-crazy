#!/usr/bin/env python3
"""
Faza 3: Trening modeli ML (k-NN baseline + Autoencoder k-NN).
Użycie: python 03_train_model.py [--horizon 5] [--ae-epochs 150]
"""

import argparse
import json
import logging
import sys
import numpy as np
import pandas as pd
from pathlib import Path
from sklearn.metrics import classification_report, confusion_matrix, accuracy_score

sys.path.insert(0, str(Path(__file__).parent))
from utils.pattern_db import PatternDB
from utils.models import (
    PatternKNN, PatternAutoencoder,
    train_autoencoder, encode_fingerprints,
    save_models,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger(__name__)


def load_config() -> dict:
    config_path = Path(__file__).parent.parent / "config.json"
    with open(config_path) as f:
        return json.load(f)


def evaluate_knn(knn: PatternKNN, test_fps: np.ndarray, test_labels: np.ndarray, label: str):
    """Evaluate k-NN model on test set."""
    predictions = []
    for i in range(len(test_fps)):
        result = knn.predict_proba(test_fps[i])
        pred = max(result["proba"], key=result["proba"].get)
        predictions.append(pred)

    predictions = np.array(predictions)
    acc = accuracy_score(test_labels, predictions)

    logger.info(f"\n=== {label} ===")
    logger.info(f"Accuracy: {acc:.3f}")
    logger.info(f"\n{classification_report(test_labels, predictions, zero_division=0)}")

    cm = confusion_matrix(test_labels, predictions, labels=["UP", "FLAT", "DOWN"])
    logger.info(f"Confusion Matrix:\n{cm}")

    return acc


def main():
    parser = argparse.ArgumentParser(description="Train ML models on pattern data")
    parser.add_argument("--horizon", type=int, default=None, help="Prediction horizon in days")
    parser.add_argument("--ae-epochs", type=int, default=None, help="Autoencoder epochs")
    parser.add_argument("--skip-ae", action="store_true", help="Skip autoencoder training")
    args = parser.parse_args()

    config = load_config()
    horizon = args.horizon or config["default_horizon"]
    ae_epochs = args.ae_epochs or config["autoencoder_epochs"]
    latent_dim = config["autoencoder_latent_dim"]
    n_neighbors = config["knn_neighbors"]
    train_years = config["train_test_split_years"]["train"]

    db = PatternDB(config["data_dir"])
    patterns = db.load_patterns()
    if patterns is None:
        sys.exit(1)

    label_col = f"label_{horizon}d"
    return_col = f"return_{horizon}d"

    # Drop rows without labels (last days of each ticker)
    patterns = patterns.dropna(subset=[label_col, return_col]).reset_index(drop=True)
    logger.info(f"Total patterns with labels: {len(patterns)}")

    # Chronological split
    train_df, test_df = db.get_train_test_split(patterns, train_years)

    # Extract features
    fp_cols = db.get_fingerprint_columns()
    train_fps = train_df[fp_cols].values
    test_fps = test_df[fp_cols].values

    train_labels = train_df[label_col].values
    test_labels = test_df[label_col].values

    train_returns = train_df[return_col].values
    train_metadata = list(zip(train_df["ticker"], train_df["date"].astype(str)))

    models_dir = Path(config["data_dir"]) / "models"

    # ===========================
    # Model 1: k-NN raw
    # ===========================
    logger.info(f"\n{'='*60}")
    logger.info(f"Training k-NN (raw, k={n_neighbors}, cosine)")
    logger.info(f"{'='*60}")

    knn_raw = PatternKNN(n_neighbors=n_neighbors, metric="cosine")
    knn_raw.fit(train_fps, train_labels, train_returns, train_metadata)

    acc_raw = evaluate_knn(knn_raw, test_fps, test_labels, "k-NN Raw Results")

    if args.skip_ae:
        save_models(models_dir, knn_raw)
        logger.info("\nSkipped autoencoder. Done.")
        return

    # ===========================
    # Model 2: Autoencoder + k-NN
    # ===========================
    logger.info(f"\n{'='*60}")
    logger.info(f"Training Autoencoder (latent={latent_dim}, epochs={ae_epochs})")
    logger.info(f"{'='*60}")

    autoencoder, losses = train_autoencoder(
        train_fps,
        latent_dim=latent_dim,
        epochs=ae_epochs,
        batch_size=256,
    )

    logger.info(f"Final reconstruction loss: {losses[-1]:.6f}")

    # Encode to latent space
    logger.info("Encoding fingerprints to latent space...")
    train_latent = encode_fingerprints(autoencoder, train_fps)
    test_latent = encode_fingerprints(autoencoder, test_fps)

    logger.info(f"Latent space: {train_latent.shape[1]}-dim")

    # k-NN in latent space
    knn_ae = PatternKNN(n_neighbors=n_neighbors, metric="cosine")
    knn_ae.fit(train_latent, train_labels, train_returns, train_metadata)

    acc_ae = evaluate_knn(knn_ae, test_latent, test_labels, "Autoencoder k-NN Results")

    # ===========================
    # Summary
    # ===========================
    logger.info(f"\n{'='*60}")
    logger.info(f"SUMMARY (horizon={horizon}d)")
    logger.info(f"{'='*60}")
    logger.info(f"k-NN raw accuracy:     {acc_raw:.3f}")
    logger.info(f"Autoencoder k-NN acc:  {acc_ae:.3f}")
    logger.info(f"Improvement:           {acc_ae - acc_raw:+.3f}")

    # Save
    save_models(models_dir, knn_raw, knn_ae, autoencoder)

    # Save training metadata
    meta = {
        "trained_at": pd.Timestamp.now().isoformat(),
        "horizon": horizon,
        "n_train": len(train_df),
        "n_test": len(test_df),
        "acc_knn_raw": float(acc_raw),
        "acc_knn_ae": float(acc_ae),
        "ae_latent_dim": latent_dim,
        "ae_epochs": ae_epochs,
        "n_neighbors": n_neighbors,
    }
    with open(models_dir / "training_meta.json", "w") as f:
        json.dump(meta, f, indent=2)

    logger.info(f"\nModels and metadata saved to {models_dir}")


if __name__ == "__main__":
    main()
