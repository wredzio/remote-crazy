"""ML models for pattern matching: k-NN, Autoencoder, CNN."""

import numpy as np
import pickle
from pathlib import Path
from typing import Optional

import torch
import torch.nn as nn
from torch.utils.data import DataLoader, TensorDataset
from sklearn.neighbors import NearestNeighbors
from sklearn.preprocessing import StandardScaler


# ============================================================
# Autoencoder
# ============================================================

class PatternAutoencoder(nn.Module):
    """Autoencoder to compress 250-dim fingerprints to latent space."""

    def __init__(self, input_dim: int = 250, latent_dim: int = 32):
        super().__init__()
        self.encoder = nn.Sequential(
            nn.Linear(input_dim, 128),
            nn.ReLU(),
            nn.Dropout(0.2),
            nn.Linear(128, 64),
            nn.ReLU(),
            nn.Dropout(0.2),
            nn.Linear(64, latent_dim),
            nn.ReLU(),
        )
        self.decoder = nn.Sequential(
            nn.Linear(latent_dim, 64),
            nn.ReLU(),
            nn.Dropout(0.2),
            nn.Linear(64, 128),
            nn.ReLU(),
            nn.Dropout(0.2),
            nn.Linear(128, input_dim),
            nn.Sigmoid(),
        )

    def forward(self, x):
        z = self.encoder(x)
        reconstructed = self.decoder(z)
        return reconstructed

    def encode(self, x):
        with torch.no_grad():
            return self.encoder(x)


class PatternCNN(nn.Module):
    """1D CNN classifier on (batch, channels, 50) candle patterns + context."""

    def __init__(self, n_channels: int = 5, seq_len: int = 50, n_context: int = 10, n_classes: int = 3):
        super().__init__()
        self.n_channels = n_channels
        self.seq_len = seq_len
        self.n_context = n_context

        self.conv = nn.Sequential(
            nn.Conv1d(n_channels, 32, kernel_size=5, padding=2),
            nn.BatchNorm1d(32),
            nn.ReLU(),
            nn.Conv1d(32, 64, kernel_size=5, padding=2),
            nn.BatchNorm1d(64),
            nn.ReLU(),
            nn.Conv1d(64, 128, kernel_size=3, padding=1),
            nn.BatchNorm1d(128),
            nn.ReLU(),
            nn.AdaptiveAvgPool1d(1),
        )
        # Merge CNN features (128) + context features (10) -> classifier
        self.classifier = nn.Sequential(
            nn.Linear(128 + n_context, 64),
            nn.ReLU(),
            nn.Dropout(0.3),
            nn.Linear(64, n_classes),
        )

    def forward(self, x_candle, x_context=None):
        # x_candle: (batch, 5, 50)
        features = self.conv(x_candle).squeeze(-1)  # (batch, 128)
        if x_context is not None:
            features = torch.cat([features, x_context], dim=1)  # (batch, 138)
        return self.classifier(features)

    def predict_proba_np(self, fp_flat: np.ndarray) -> dict:
        """Predict from a single 260-dim fingerprint (250 candle + 10 ctx)."""
        self.eval()
        with torch.no_grad():
            candle = fp_flat[:250].reshape(self.seq_len, self.n_channels).T  # (5, 50)
            candle_t = torch.FloatTensor(candle).unsqueeze(0)
            ctx_t = None
            if len(fp_flat) > 250:
                ctx_t = torch.FloatTensor(fp_flat[250:]).unsqueeze(0)
            logits = self(candle_t, ctx_t)
            probs = torch.softmax(logits, dim=1).numpy()[0]
        # Order: DOWN=0, FLAT=1, UP=2
        return {"DOWN": float(probs[0]), "FLAT": float(probs[1]), "UP": float(probs[2])}


# ============================================================
# Training functions
# ============================================================

def train_autoencoder(
    fingerprints: np.ndarray,
    latent_dim: int = 32,
    epochs: int = 150,
    batch_size: int = 256,
    lr: float = 1e-3,
    device: str = "cpu",
) -> tuple[PatternAutoencoder, list[float]]:
    """
    Train autoencoder on fingerprints.
    
    Returns:
        (trained model, list of epoch losses)
    """
    model = PatternAutoencoder(input_dim=fingerprints.shape[1], latent_dim=latent_dim).to(device)
    optimizer = torch.optim.Adam(model.parameters(), lr=lr)
    scheduler = torch.optim.lr_scheduler.ReduceLROnPlateau(optimizer, patience=10, factor=0.5)

    tensor_data = torch.FloatTensor(fingerprints).to(device)
    dataset = TensorDataset(tensor_data, tensor_data)
    loader = DataLoader(dataset, batch_size=batch_size, shuffle=True)

    losses = []
    model.train()

    for epoch in range(epochs):
        epoch_loss = 0
        for batch_x, batch_y in loader:
            optimizer.zero_grad()
            output = model(batch_x)
            loss = nn.MSELoss()(output, batch_y)
            loss.backward()
            optimizer.step()
            epoch_loss += loss.item() * len(batch_x)

        avg_loss = epoch_loss / len(fingerprints)
        losses.append(avg_loss)
        scheduler.step(avg_loss)

        if (epoch + 1) % 25 == 0:
            print(f"  Epoch {epoch+1}/{epochs}, Loss: {avg_loss:.6f}")

    model.eval()
    return model, losses


def train_cnn(
    fingerprints: np.ndarray,
    labels: np.ndarray,
    n_context: int = 10,
    epochs: int = 30,
    batch_size: int = 512,
    lr: float = 2e-3,
    device: str = "cpu",
    val_split: float = 0.15,
    max_samples: int = 25000,
) -> tuple[PatternCNN, dict]:
    """
    Train CNN classifier on fingerprints (250 candle + 10 context).
    Subsamples to max_samples for CPU speed.
    """
    label_map = {"DOWN": 0, "FLAT": 1, "UP": 2}
    y = np.array([label_map[l] for l in labels])

    # Subsample if too large (keep last N for recency bias)
    if len(fingerprints) > max_samples:
        fingerprints = fingerprints[-max_samples:].copy()
        y = y[-max_samples:]

    # Reshape candles: (N, 250) -> (N, 5, 50) — .copy() to make writable
    candle_data = fingerprints[:, :250].copy().reshape(-1, 50, 5).transpose(0, 2, 1)
    ctx_data = fingerprints[:, 250:].copy() if fingerprints.shape[1] > 250 else None

    from collections import Counter
    counts = Counter(y)
    total = len(y)
    weights = torch.FloatTensor([total / (3 * counts[i]) for i in range(3)]).to(device)

    n = len(fingerprints)
    split_idx = int(n * (1 - val_split))

    candle_train = torch.FloatTensor(candle_data[:split_idx]).to(device)
    candle_val = torch.FloatTensor(candle_data[split_idx:]).to(device)
    y_train = torch.LongTensor(y[:split_idx]).to(device)
    y_val = torch.LongTensor(y[split_idx:]).to(device)

    ctx_train = torch.FloatTensor(ctx_data[:split_idx]).to(device) if ctx_data is not None else None
    ctx_val = torch.FloatTensor(ctx_data[split_idx:]).to(device) if ctx_data is not None else None

    n_ctx = n_context if ctx_data is not None else 0
    model = PatternCNN(n_channels=5, seq_len=50, n_context=n_ctx, n_classes=3).to(device)
    optimizer = torch.optim.Adam(model.parameters(), lr=lr, weight_decay=1e-4)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, T_max=epochs)
    criterion = nn.CrossEntropyLoss(weight=weights)

    best_val_acc = 0
    best_state = None

    for epoch in range(epochs):
        model.train()
        # Mini-batch training
        perm = torch.randperm(len(candle_train))
        epoch_loss = 0
        for i in range(0, len(candle_train), batch_size):
            idx = perm[i:i + batch_size]
            batch_candle = candle_train[idx]
            batch_ctx = ctx_train[idx] if ctx_train is not None else None
            batch_y = y_train[idx]

            optimizer.zero_grad()
            logits = model(batch_candle, batch_ctx)
            loss = criterion(logits, batch_y)
            loss.backward()
            optimizer.step()
            epoch_loss += loss.item() * len(idx)

        scheduler.step()

        # Validation
        model.eval()
        with torch.no_grad():
            val_logits = model(candle_val, ctx_val)
            val_preds = val_logits.argmax(dim=1)
            val_acc = (val_preds == y_val).float().mean().item()

        if val_acc > best_val_acc:
            best_val_acc = val_acc
            best_state = {k: v.clone() for k, v in model.state_dict().items()}

        if (epoch + 1) % 20 == 0:
            avg_loss = epoch_loss / split_idx
            print(f"  Epoch {epoch+1}/{epochs}, Loss: {avg_loss:.4f}, Val Acc: {val_acc:.3f}")

    # Load best model
    if best_state:
        model.load_state_dict(best_state)
    model.eval()

    # Final val metrics
    with torch.no_grad():
        val_logits = model(candle_val, ctx_val)
        val_probs = torch.softmax(val_logits, dim=1)
        val_preds = val_logits.argmax(dim=1)
        val_acc = (val_preds == y_val).float().mean().item()

    inv_map = {0: "DOWN", 1: "FLAT", 2: "UP"}
    metrics = {
        "val_accuracy": round(val_acc, 4),
        "best_val_accuracy": round(best_val_acc, 4),
        "train_size": split_idx,
        "val_size": n - split_idx,
    }
    # Per-class accuracy
    for cls_idx, cls_name in inv_map.items():
        mask = y_val == cls_idx
        if mask.sum() > 0:
            cls_acc = (val_preds[mask] == y_val[mask]).float().mean().item()
            metrics[f"val_acc_{cls_name}"] = round(cls_acc, 4)

    print(f"  Best val accuracy: {best_val_acc:.4f}")
    return model, metrics


def encode_fingerprints(model: PatternAutoencoder, fingerprints: np.ndarray, device: str = "cpu") -> np.ndarray:
    """Encode fingerprints to latent space using trained autoencoder."""
    model.eval()
    tensor = torch.FloatTensor(fingerprints).to(device)
    with torch.no_grad():
        latent = model.encode(tensor)
    return latent.cpu().numpy()


# ============================================================
# k-NN Search
# ============================================================

class PatternKNN:
    """k-NN pattern matcher with probability output."""

    def __init__(self, n_neighbors: int = 50, metric: str = "cosine"):
        self.n_neighbors = n_neighbors
        self.metric = metric
        self.scaler = StandardScaler()
        self.nn_model = NearestNeighbors(n_neighbors=n_neighbors, metric=metric)
        self.labels = None
        self.returns_data = None
        self.metadata = None  # ticker, date info

    def fit(self, fingerprints: np.ndarray, labels: np.ndarray, returns_data: np.ndarray = None, metadata: list = None):
        """
        Fit k-NN on fingerprints.
        
        Args:
            fingerprints: (N, D) feature matrix
            labels: (N,) string labels (UP/FLAT/DOWN)
            returns_data: (N,) numeric returns for statistics
            metadata: list of (ticker, date) tuples
        """
        scaled = self.scaler.fit_transform(fingerprints)
        self.nn_model.fit(scaled)
        self.labels = labels
        self.returns_data = returns_data
        self.metadata = metadata

    def predict_proba(self, query: np.ndarray, return_neighbors: bool = False) -> dict:
        """
        Find nearest neighbors and compute probability distribution.
        
        Args:
            query: (D,) or (1, D) fingerprint
            return_neighbors: Whether to return neighbor details
        
        Returns:
            dict with:
            - proba: {UP: float, FLAT: float, DOWN: float}
            - mean_return, median_return
            - neighbors (optional): list of (ticker, date, similarity, label, return)
        """
        if query.ndim == 1:
            query = query.reshape(1, -1)

        scaled_query = self.scaler.transform(query)
        distances, indices = self.nn_model.kneighbors(scaled_query)

        distances = distances[0]
        indices = indices[0]

        # Compute probabilities
        neighbor_labels = self.labels[indices]
        total = len(neighbor_labels)

        proba = {}
        for cls in ["UP", "FLAT", "DOWN"]:
            proba[cls] = np.sum(neighbor_labels == cls) / total

        result = {"proba": proba}

        # Return statistics
        if self.returns_data is not None:
            neighbor_returns = self.returns_data[indices]
            valid = neighbor_returns[~np.isnan(neighbor_returns)]
            result["mean_return"] = float(np.mean(valid)) if len(valid) > 0 else 0.0
            result["median_return"] = float(np.median(valid)) if len(valid) > 0 else 0.0
            result["std_return"] = float(np.std(valid)) if len(valid) > 0 else 0.0

        # Distance-weighted return prediction (regression)
        if self.returns_data is not None:
            neighbor_returns = self.returns_data[indices]
            similarities = np.clip(1 - distances, 1e-6, None) if self.metric == "cosine" else np.clip(-distances, 1e-6, None)
            weights = similarities / similarities.sum()
            valid_mask = ~np.isnan(neighbor_returns)
            if valid_mask.sum() > 0:
                w = weights[valid_mask]
                r = neighbor_returns[valid_mask]
                w = w / w.sum()
                result["weighted_return"] = float(np.average(r, weights=w))
                result["weighted_std"] = float(np.sqrt(np.average((r - result["weighted_return"])**2, weights=w)))
                result["p_positive_weighted"] = float(np.sum(w[r > 0]))
            else:
                result["weighted_return"] = 0.0
                result["weighted_std"] = 1.0
                result["p_positive_weighted"] = 0.0

            # Neighborhood confidence
            result["avg_similarity"] = float(similarities.mean())
            result["best_similarity"] = float(similarities[0])
            n_close = int((similarities > 0.85).sum())
            result["n_close_neighbors"] = n_close
            result["confidence"] = float(np.clip(
                0.5 * similarities.mean() + 0.3 * (n_close / len(similarities)) + 0.2 * similarities[0],
                0, 1
            ))

        # Neighbor details
        if return_neighbors and self.metadata is not None:
            neighbors = []
            for idx, dist in zip(indices, distances):
                similarity = 1 - dist if self.metric == "cosine" else -dist
                meta = self.metadata[idx] if idx < len(self.metadata) else ("?", "?")
                ret = self.returns_data[idx] if self.returns_data is not None else None
                neighbors.append({
                    "ticker": meta[0],
                    "date": meta[1],
                    "similarity": float(similarity),
                    "label": self.labels[idx],
                    "future_return": float(ret) if ret is not None else None,
                })
            result["neighbors"] = sorted(neighbors, key=lambda x: x["similarity"], reverse=True)

        return result


# ============================================================
# Model persistence
# ============================================================

def save_models(models_dir: Path, knn_raw: PatternKNN, knn_ae: PatternKNN = None,
                autoencoder: PatternAutoencoder = None, scaler_ae: StandardScaler = None,
                cnn: PatternCNN = None):
    """Save all trained models to disk."""
    models_dir.mkdir(parents=True, exist_ok=True)

    with open(models_dir / "knn_raw.pkl", "wb") as f:
        pickle.dump(knn_raw, f)

    if knn_ae:
        with open(models_dir / "knn_ae.pkl", "wb") as f:
            pickle.dump(knn_ae, f)

    if autoencoder:
        torch.save(autoencoder.state_dict(), models_dir / "autoencoder.pt")

    if scaler_ae:
        with open(models_dir / "scaler_ae.pkl", "wb") as f:
            pickle.dump(scaler_ae, f)

    if cnn:
        torch.save(cnn.state_dict(), models_dir / "cnn.pt")
        # Save CNN config for loading
        cnn_config = {
            "n_channels": cnn.n_channels,
            "seq_len": cnn.seq_len,
            "n_context": cnn.n_context,
        }
        with open(models_dir / "cnn_config.json", "w") as f:
            import json
            json.dump(cnn_config, f)

    print(f"Models saved to {models_dir}")


def load_models(models_dir: Path, latent_dim: int = 32) -> dict:
    """Load all trained models from disk."""
    result = {}

    knn_path = models_dir / "knn_raw.pkl"
    if knn_path.exists():
        with open(knn_path, "rb") as f:
            result["knn_raw"] = pickle.load(f)

    knn_ae_path = models_dir / "knn_ae.pkl"
    if knn_ae_path.exists():
        with open(knn_ae_path, "rb") as f:
            result["knn_ae"] = pickle.load(f)

    ae_path = models_dir / "autoencoder.pt"
    if ae_path.exists():
        # Detect input dim from state dict
        state = torch.load(ae_path, weights_only=True)
        input_dim = state["encoder.0.weight"].shape[1]
        model = PatternAutoencoder(input_dim=input_dim, latent_dim=latent_dim)
        model.load_state_dict(torch.load(ae_path, weights_only=True))
        model.eval()
        result["autoencoder"] = model

    scaler_path = models_dir / "scaler_ae.pkl"
    if scaler_path.exists():
        with open(scaler_path, "rb") as f:
            result["scaler_ae"] = pickle.load(f)

    cnn_path = models_dir / "cnn.pt"
    cnn_config_path = models_dir / "cnn_config.json"
    if cnn_path.exists() and cnn_config_path.exists():
        import json
        with open(cnn_config_path) as f:
            cnn_config = json.load(f)
        cnn = PatternCNN(**cnn_config)
        cnn.load_state_dict(torch.load(cnn_path, weights_only=True))
        cnn.eval()
        result["cnn"] = cnn

    return result
