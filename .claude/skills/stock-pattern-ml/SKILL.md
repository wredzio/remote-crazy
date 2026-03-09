---
name: stock-pattern-ml
description: >
  System do analizy wzorców giełdowych oparty na ML. Pobiera dane OHLC z Saxo API
  dla spółek WIG20/mWIG40/sWIG80, generuje znormalizowane "odciski palców" świecowe
  (50-dniowe okna × 5 wartości), trenuje modele ML (k-NN + Autoencoder) i wyszukuje
  podobne wzorce historyczne aby przewidywać ruchy cen z prawdopodobieństwem.
  
  Użyj tego skilla gdy użytkownik pyta o:
  - pobieranie danych giełdowych z Saxo API
  - generowanie wzorców / fingerprints dla spółek GPW
  - trenowanie modelu na danych giełdowych
  - predykcję / prognozę dla konkretnej spółki
  - status bazy wzorców, retraining, backtest
---

# Stock Pattern ML — Skill

## Przegląd systemu

System składa się z 5 modułów (faz), uruchamianych sekwencyjnie lub niezależnie:

```
[Saxo API] → [OHLC DB] → [Pattern Generator] → [ML Training] → [Predictor]
   Faza 1       Faza 2        Faza 3              Faza 4          Faza 5
```

## Struktura plików projektu

```
stock-pattern-ml/
├── config.json              # Saxo token, parametry, ścieżki
├── scripts/
│   ├── 01_fetch_ohlc.py     # Pobieranie OHLC z Saxo API
│   ├── 02_generate_patterns.py  # Generowanie znormalizowanych okien 50×5
│   ├── 03_train_model.py    # Trening k-NN + Autoencoder
│   ├── 04_predict.py        # Predykcja dla aktualnych danych
│   ├── 05_backtest.py       # Backtest strategii
│   ├── utils/
│   │   ├── saxo_client.py   # Wrapper na Saxo API
│   │   ├── normalizer.py    # Logika normalizacji okien
│   │   ├── pattern_db.py    # Zarządzanie bazą wzorców (SQLite/Parquet)
│   │   └── models.py        # Definicje modeli ML
│   └── data/
│       ├── tickers_gpw.json # Lista tickerów WIG20/mWIG40/sWIG80 z Saxo UIC
│       ├── ohlc/            # Surowe dane OHLC (parquet per ticker)
│       ├── patterns/        # Wygenerowane wzorce (parquet)
│       └── models/          # Wytrenowane modele (.pkl, .pt)
├── SKILL.md
└── references/
    ├── saxo_api.md          # Dokumentacja Saxo API endpoints
    └── architecture.md      # Szczegóły architektury ML
```

## Fazy pracy

### Faza 1: Konfiguracja i pobieranie danych OHLC

**Komenda użytkownika:** "pobierz dane giełdowe" / "ustaw token saxo" / "fetch ohlc"

**Co robi Claude:**
1. Pyta o Saxo API token (24h) jeśli nie ma w config.json
2. Uruchamia `01_fetch_ohlc.py` który:
   - Ładuje listę tickerów z `tickers_gpw.json` (UIC codes dla Saxo)
   - Dla każdego tickera pobiera OHLC dzienny z ostatnich 5 lat
   - Zapisuje do `data/ohlc/{ticker}.parquet`
   - Loguje postęp: "Pobrano 45/140 spółek..."
3. Raportuje: ile spółek, zakres dat, braki danych

**Saxo API endpoint:**
```
GET /openapi/chart/v1/charts/
Params: AssetType=Stock, Uic={id}, Horizon=1440 (daily), Count=1260 (5y×252 trading days)
Headers: Authorization: Bearer {token}
```

**Ważne:**
- Token 24h — skrypt musi obsłużyć 429 (rate limit) z retry
- ~140 spółek × 1 request = ok, ale dodaj 200ms delay między requestami
- Saxo może nie mieć wszystkich spółek sWIG80 — loguj braki

---

### Faza 2: Generowanie wzorców (Pattern Fingerprints)

**Komenda użytkownika:** "generuj wzorce" / "generate patterns"

**Co robi Claude:**
1. Uruchamia `02_generate_patterns.py`
2. Dla każdego tickera i każdego dnia (przesuwa okno dzień po dniu):
   
   ```python
   window_size = 50  # dni
   
   for each day i where i >= window_size:
       window = ohlc[i-window_size : i]
       
       # Normalizacja przez min-max z okna
       all_values = concat(window.open, window.close, window.high, window.low)
       w_min = min(all_values)
       w_max = max(all_values)
       w_range = w_max - w_min
       
       if w_range == 0:  # brak ruchu — skip
           continue
       
       for each day j in window:
           norm_open[j]   = (open[j] - w_min) / w_range
           norm_close[j]  = (close[j] - w_min) / w_range
           norm_top[j]    = (max(open[j], close[j]) - w_min) / w_range
           norm_bottom[j] = (min(open[j], close[j]) - w_min) / w_range
           norm_avg[j]    = ((open[j] + close[j]) / 2 - w_min) / w_range
       
       # Fingerprint: macierz 50×5, flatten do 250-dim vector
       fingerprint = [norm_open, norm_close, norm_top, norm_bottom, norm_avg]
       
       # Label: zmiana ceny po oknie
       future_returns = {
           '1d': (close[i+1] / close[i]) - 1,
           '5d': (close[i+5] / close[i]) - 1,
           '10d': (close[i+10] / close[i]) - 1,
           '20d': (close[i+20] / close[i]) - 1,
       }
       
       save(fingerprint, future_returns, ticker, date)
   ```

3. Zapisuje do `data/patterns/all_patterns.parquet`
4. Raportuje: ile wzorców wygenerowano, rozkład labelów

**Szacowana skala:**
- 140 spółek × ~1000 okien (5 lat - 50 dni) = ~140,000 wzorców
- Każdy wzorzec: 250 floats + 4 labele + metadata = ~1.2KB
- Łącznie: ~170MB w parquet (skompresowane ~40MB)

---

### Faza 3: Trening modelu ML

**Komenda użytkownika:** "trenuj model" / "train" / "ucz się"

**Co robi Claude:**
1. Uruchamia `03_train_model.py`
2. Pipeline treningu:

   **Krok A — Przygotowanie danych:**
   - Load all_patterns.parquet
   - Split: 80% train (pierwsze 4 lata), 20% test (ostatni rok) — CHRONOLOGICZNIE
   - Feature: fingerprint (250-dim), Target: future_return_5d (lub configurable)
   - Klasyfikacja: UP (>+1%), DOWN (<-1%), FLAT (reszta) — progi konfigurowalne
   
   **Krok B — k-NN Baseline:**
   - StandardScaler na fingerprintach
   - k-NN z k=50, metryka cosine
   - Dla każdego query: zbierz labele 50 sąsiadów → rozkład prawdopodobieństw
   - Eval: accuracy, precision/recall per class, confusion matrix
   
   **Krok C — Autoencoder + k-NN:**
   - Architektura autoencoder (PyTorch):
     ```
     Encoder: 250 → 128 → 64 → 32 (latent)
     Decoder: 32 → 64 → 128 → 250
     ```
   - Trening: MSE loss, Adam, 100 epochs, batch 256
   - Po treningu: encode wszystkie fingerprints do 32-dim
   - k-NN w 32-dim latent space
   - Eval: porównanie z baseline
   
   **Krok D — Opcjonalnie CNN Classifier:**
   - Reshape fingerprint do (50, 5) — jak "obrazek"
   - Conv1D → Conv1D → GlobalPool → Dense → 3 classes
   - Trening supervised
   - Eval

3. Zapisuje modele do `data/models/`
4. Raportuje metryki, confusion matrix, porównanie podejść

---

### Faza 4: Predykcja

**Komenda użytkownika:** "co z [TICKER]?" / "predict [TICKER]" / "jaka prognoza dla KGHM?"

**Co robi Claude:**
1. Uruchamia `04_predict.py --ticker KGHM`
2. Pipeline:
   - Pobierz ostatnie 50 dni OHLC z Saxo API (fresh data)
   - Wygeneruj fingerprint (normalizacja jak w Fazie 2)
   - Znajdź N=50 najbliższych sąsiadów w bazie (k-NN i autoencoder)
   - Zbierz ich future returns
3. Raportuje:

   ```
   === Prognoza dla KGHM (2026-03-05) ===
   
   Metoda k-NN (raw):
     Wzrost (>+1%):  62% (31/50 podobnych wzorców)
     Flat (-1%~+1%): 22% (11/50)
     Spadek (<-1%):  16% (8/50)
     Średni zwrot 5d: +1.8%
     Mediana zwrot 5d: +1.2%
   
   Metoda Autoencoder k-NN:
     Wzrost: 58%, Flat: 24%, Spadek: 18%
     Średni zwrot 5d: +1.5%
   
   Top 5 najbardziej podobnych wzorców:
     1. PKO BP 2024-03-15 (similarity: 0.94) → potem +3.2% w 5d
     2. KGHM  2023-08-22 (similarity: 0.91) → potem +2.1% w 5d
     3. CDR   2024-11-03 (similarity: 0.89) → potem -0.5% w 5d
     ...
   
   ⚠️  To NIE jest rekomendacja inwestycyjna.
   ```

---

### Faza 5: Backtest

**Komenda użytkownika:** "backtest" / "sprawdź skuteczność" / "jak model działa?"

**Co robi Claude:**
1. Uruchamia `05_backtest.py`
2. Symuluje predykcje na danych testowych (ostatni rok):
   - Dla każdego dnia: generuj fingerprint, znajdź sąsiadów, porównaj z actual
3. Metryki: accuracy, Sharpe ratio (gdyby grać wg modelu), max drawdown
4. Wizualizacja equity curve

---

## Komendy użytkownika → Akcje Claude

| Komenda | Akcja |
|---------|-------|
| "ustaw token [TOKEN]" | Zapisz do config.json |
| "pobierz dane" / "fetch" | Faza 1 |
| "generuj wzorce" | Faza 2 |
| "trenuj" / "train" | Faza 3 |
| "co z KGHM?" / "predict CDR" | Faza 4 |
| "backtest" | Faza 5 |
| "full pipeline" | Fazy 1→2→3→5 po kolei |
| "status" | Pokaż: ile danych, ile wzorców, kiedy ostatni trening |
| "retrain" | Fazy 1→2→3 (odśwież dane + przetrenuj) |

---

## Wymagania techniczne

```
Python 3.10+
pandas, numpy, scikit-learn, pyarrow
torch (PyTorch) — dla autoencodera
requests — dla Saxo API
matplotlib — dla wizualizacji
```

Instalacja:
```bash
pip install pandas numpy scikit-learn pyarrow torch requests matplotlib --break-system-packages
```

---

## Uwagi i disclaimery

- **To nie jest porada inwestycyjna.** System pokazuje prawdopodobieństwa na podstawie historycznych wzorców. Przeszłość nie gwarantuje przyszłości.
- Token Saxo wygasa po 24h — trzeba go odświeżać
- Model wymaga retreningu gdy dochodzą nowe dane (minimum raz w miesiącu)
- Pattern matching działa lepiej na płynnych spółkach (WIG20 > sWIG80)
- Backtest z lookahead bias jest bezwartościowy — zawsze split chronologicznie
