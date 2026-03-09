#!/usr/bin/env python3
"""
Dump current SaxoBank portfolio state: positions, balance, orders.
Saves to data/portfolio_state.json for use by weekly_scan.py and saxo_execute.py.

Usage:
  python3 saxo_dump.py
  python3 saxo_dump.py --token-file ../../data/tokens.json
"""

import argparse
import json
import sys
from pathlib import Path
from datetime import datetime

sys.path.insert(0, str(Path(__file__).parent))
from utils.saxo_client import SaxoClient


def load_token(token_file: Path) -> str:
    if not token_file.exists():
        print(f"ERROR: Token file not found: {token_file}")
        print("Update data/tokens.json with a fresh 24h Saxo token.")
        sys.exit(1)
    data = json.load(open(token_file))
    token = data.get("accessToken", "")
    expires_at = data.get("expiresAt", 0)
    if expires_at and expires_at < datetime.now().timestamp() * 1000:
        print("WARNING: Token appears expired. Update data/tokens.json.")
    return token


def load_uic_map(instruments_file: Path) -> dict[int, str]:
    """Load UIC -> symbol mapping from instruments.json."""
    if not instruments_file.exists():
        return {}
    instruments = json.load(open(instruments_file))
    return {i["uic"]: i["symbol"] for i in instruments}


def main():
    parser = argparse.ArgumentParser(description="Dump SaxoBank portfolio state")
    parser.add_argument("--token-file", type=str,
                        default=str(Path(__file__).parent.parent.parent.parent.parent / "data" / "tokens.json"))
    parser.add_argument("--instruments-file", type=str,
                        default=str(Path(__file__).parent.parent.parent.parent.parent / "data" / "instruments.json"))
    args = parser.parse_args()

    token = load_token(Path(args.token_file))
    # Use SIM environment
    client = SaxoClient(token, base_url="https://gateway.saxobank.com/sim")

    uic_map = load_uic_map(Path(args.instruments_file))

    print("Fetching portfolio state from SaxoBank API...")

    # Balance
    balance = client.get_balance()
    print(f"  Cash: {balance['cash']:,.0f} {balance['currency']}")
    print(f"  Total value: {balance['total_value']:,.0f} {balance['currency']}")

    # Positions
    positions = client.get_positions()
    # Enrich with symbol from instruments.json if API didn't return it
    for p in positions:
        if not p["symbol"] and p["uic"] in uic_map:
            p["symbol"] = uic_map[p["uic"]]

    print(f"  Open positions: {len(positions)}")
    for p in positions:
        print(f"    {p['symbol']:>8} x{p['amount']:>5}  "
              f"@ {p['open_price']:.2f} -> {p['current_price']:.2f}  "
              f"P&L: {p['pnl']:+,.0f} ({p['pnl_pct']:+.1f}%)")

    # Orders
    orders = client.get_orders()
    print(f"  Open orders: {len(orders)}")

    # Build portfolio string for weekly_scan.py
    portfolio_str = ",".join(f"{p['symbol']}:{p['amount']}" for p in positions if p['symbol'])

    # Portfolio value
    portfolio_value = sum(p["market_value"] for p in positions)

    # Save state
    state = {
        "timestamp": datetime.now().isoformat(),
        "balance": balance,
        "positions": positions,
        "orders": orders,
        "portfolio_str": portfolio_str,
        "portfolio_value": round(portfolio_value, 2),
        "capital": round(balance["total_value"], 2),
    }

    config = json.load(open(Path(__file__).parent.parent / "config.json"))  # skill root config
    output_dir = Path(config["data_dir"])
    output_file = output_dir / "portfolio_state.json"
    output_file.parent.mkdir(parents=True, exist_ok=True)

    with open(output_file, "w") as f:
        json.dump(state, f, indent=2, default=str)

    print(f"\nSaved to {output_file}")
    print(f"Portfolio string: {portfolio_str or '(empty)'}")
    return state


if __name__ == "__main__":
    main()
