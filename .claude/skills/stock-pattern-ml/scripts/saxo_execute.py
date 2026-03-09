#!/usr/bin/env python3
"""
Execute trades based on weekly scan results.
Reads scan results + portfolio state, places market orders on SaxoBank.

Usage:
  # Dry run (default) - shows what would be done
  python3 saxo_execute.py

  # Actually place orders
  python3 saxo_execute.py --confirm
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
        sys.exit(1)
    data = json.load(open(token_file))
    return data.get("accessToken", "")


def load_instruments(instruments_file: Path) -> dict[str, int]:
    """symbol -> UIC mapping."""
    if not instruments_file.exists():
        return {}
    instruments = json.load(open(instruments_file))
    return {i["symbol"]: i["uic"] for i in instruments}


def main():
    parser = argparse.ArgumentParser(description="Execute trades from weekly scan")
    parser.add_argument("--confirm", action="store_true", help="Actually place orders (default: dry run)")
    parser.add_argument("--token-file", type=str,
                        default=str(Path(__file__).parent.parent.parent.parent.parent / "data" / "tokens.json"))
    parser.add_argument("--instruments-file", type=str,
                        default=str(Path(__file__).parent.parent.parent.parent.parent / "data" / "instruments.json"))
    args = parser.parse_args()

    config = json.load(open(Path(__file__).parent.parent / "config.json"))
    data_dir = Path(config["data_dir"])

    # Load portfolio state
    state_file = data_dir / "portfolio_state.json"
    if not state_file.exists():
        print("ERROR: No portfolio_state.json. Run saxo_dump.py first.")
        sys.exit(1)
    state = json.load(open(state_file))

    # Load latest scan
    scans_dir = data_dir / "scans"
    scan_files = sorted(scans_dir.glob("scan_*.json"))
    if not scan_files:
        print("ERROR: No scan results. Run weekly_scan.py first.")
        sys.exit(1)
    scan = json.load(open(scan_files[-1]))
    print(f"Using scan: {scan_files[-1].name}")

    # Build current positions map: symbol -> {amount, position_id, uic}
    held = {}
    for p in state.get("positions", []):
        if p["symbol"]:
            held[p["symbol"]] = p

    # Determine actions from scan
    top_picks = scan.get("top_picks", [])
    top_tickers = {p["ticker"] for p in top_picks}
    full_ranking = scan.get("full_ranking", [])
    rank_map = {s["ticker"]: i for i, s in enumerate(full_ranking)}

    HYSTERESIS = 10
    TOP_N = 3

    sells = []
    buys = []

    # Sells: held stocks below hysteresis threshold
    for symbol, pos in held.items():
        rank = rank_map.get(symbol, 999)
        if rank >= TOP_N + HYSTERESIS:
            sells.append({
                "symbol": symbol,
                "amount": pos["amount"],
                "uic": pos["uic"],
                "reason": f"rank #{rank+1}, below threshold {TOP_N + HYSTERESIS}",
            })

    # Buys: top picks not held
    for pick in top_picks:
        if pick["ticker"] not in held:
            buys.append({
                "symbol": pick["ticker"],
                "shares": pick["shares"],
                "price": pick["close"],
                "cost": pick["cost_pln"],
                "reason": f"top {TOP_N} pick, score {pick['score']}",
            })

    # Display plan
    mode = "LIVE" if args.confirm else "DRY RUN"
    print(f"\n{'='*70}")
    print(f"  EXECUTION PLAN ({mode})")
    print(f"  Scan date: {scan.get('scan_date', '?')}")
    print(f"  Positions held: {len(held)} | Sells: {len(sells)} | Buys: {len(buys)}")
    print(f"{'='*70}")

    if sells:
        print(f"\n  SELL ORDERS:")
        for s in sells:
            print(f"    SELL {s['symbol']:>8} x{s['amount']}  ({s['reason']})")

    if buys:
        print(f"\n  BUY ORDERS:")
        for b in buys:
            print(f"    BUY  {b['symbol']:>8} x{b['shares']} @ ~{b['price']:.1f}  "
                  f"(~{b['cost']:,.0f} PLN, {b['reason']})")

    if not sells and not buys:
        print("\n  No trades needed. Portfolio is up to date.")
        return

    if not args.confirm:
        print(f"\n  Dry run. Use --confirm to execute.")
        print(f"{'='*70}\n")
        return

    # Execute
    token = load_token(Path(args.token_file))
    client = SaxoClient(token, base_url="https://gateway.saxobank.com/sim")
    sym_to_uic = load_instruments(Path(args.instruments_file))

    print(f"\n  EXECUTING...")
    results = []

    for s in sells:
        uic = s["uic"] or sym_to_uic.get(s["symbol"])
        if not uic:
            print(f"    SKIP {s['symbol']}: UIC not found")
            continue
        try:
            resp = client.place_market_order(uic, "Sell", s["amount"])
            order_id = resp.get("OrderId", "?")
            print(f"    SOLD {s['symbol']} x{s['amount']} -> OrderId: {order_id}")
            results.append({"action": "SELL", "symbol": s["symbol"], "amount": s["amount"],
                            "order_id": order_id, "status": "OK"})
        except Exception as e:
            print(f"    FAIL {s['symbol']}: {e}")
            results.append({"action": "SELL", "symbol": s["symbol"], "error": str(e), "status": "FAIL"})

    for b in buys:
        uic = sym_to_uic.get(b["symbol"])
        if not uic:
            print(f"    SKIP {b['symbol']}: UIC not found")
            continue
        try:
            resp = client.place_market_order(uic, "Buy", b["shares"])
            order_id = resp.get("OrderId", "?")
            print(f"    BOUGHT {b['symbol']} x{b['shares']} -> OrderId: {order_id}")
            results.append({"action": "BUY", "symbol": b["symbol"], "amount": b["shares"],
                            "order_id": order_id, "status": "OK"})
        except Exception as e:
            print(f"    FAIL {b['symbol']}: {e}")
            results.append({"action": "BUY", "symbol": b["symbol"], "error": str(e), "status": "FAIL"})

    # Save execution log
    log = {
        "timestamp": datetime.now().isoformat(),
        "scan_file": scan_files[-1].name,
        "sells": sells,
        "buys": buys,
        "results": results,
    }
    log_file = data_dir / "executions" / f"exec_{datetime.now().strftime('%Y%m%d_%H%M')}.json"
    log_file.parent.mkdir(parents=True, exist_ok=True)
    with open(log_file, "w") as f:
        json.dump(log, f, indent=2, default=str)

    print(f"\n  Execution log: {log_file}")
    print(f"{'='*70}\n")


if __name__ == "__main__":
    main()
