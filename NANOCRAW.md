# Nanocraw — Weekly Trading Automation

Automated weekly stock scanning and execution pipeline for GPW (Warsaw Stock Exchange).

## Jobs

### Job 1: Weekly Scan (Monday 17:30 CET)

```bash
cd .claude/skills/stock-pattern-ml/scripts
python3 run_weekly.py
```

**What it does:**
1. Dumps current portfolio state from SaxoBank API (positions, balance, orders)
2. Refreshes OHLC price data for 91 GPW stocks
3. Runs k-NN pattern matching model — scores all stocks
4. Outputs top 3 picks with BUY/SELL/HOLD recommendations
5. Saves results to `scripts/data/scans/scan_YYYYMMDD.json`

### Job 2: Execute Orders (Tuesday 9:05 CET)

```bash
cd .claude/skills/stock-pattern-ml/scripts
python3 run_weekly.py --execute
```

**What it does:**
1. Reads Monday's scan results
2. Compares recommendations vs current portfolio
3. Places Market orders on SaxoBank API:
   - SELL positions that dropped below rank threshold
   - BUY new top picks
4. Saves execution log to `scripts/data/executions/exec_YYYYMMDD_HHMM.json`

## Requirements

- Python 3.11+
- Packages: `pip install numpy pandas requests scikit-learn pyarrow`
- SaxoBank token in `data/tokens.json` (repo root) — renewed automatically
- Instrument mapping in `data/instruments.json` (repo root, already present)

## Exit Codes

- `0` — success
- `1` — error (expired token, API failure, missing data)

## Optional Environment Variables

| Variable | Purpose |
|----------|---------|
| `SAXO_TOKEN` | Override token (instead of reading from `data/tokens.json`) |
| `NOTIFY_WEBHOOK` | Slack/Discord webhook URL for scan result notifications |

## File Structure

```
.claude/skills/stock-pattern-ml/
  config.json                     — model config
  scripts/
    run_weekly.py                 — orchestrator (entry point for Nanocraw)
    saxo_dump.py                  — dump portfolio from SaxoBank API
    weekly_scan.py                — k-NN scan + recommendations
    saxo_execute.py               — place orders on SaxoBank
    requirements.txt              — Python dependencies
    utils/
      saxo_client.py              — SaxoBank API client
      models.py, normalizer.py    — ML model utilities
      pattern_db.py               — pattern database
    scripts/data/
      portfolio_state.json        — latest portfolio dump
      scans/scan_YYYYMMDD.json    — scan results
      executions/exec_*.json      — execution logs
```

## Strategy Summary

- **Model:** k-NN (k=50, cosine) distance-weighted return regression
- **Universe:** WIG20 + mWIG40 stocks (91 tickers)
- **Rebalance:** weekly (Monday signal, Tuesday open execution)
- **Positions:** top 3 picks with hysteresis (enter top 3, exit when rank > 13)
- **Sizing:** score x inverse-volatility, clamped [15%, 50%] of capital
- **Backtest:** +30.8%/yr, max DD 18.4% (6yr, 50k PLN start)
