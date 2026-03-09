#!/usr/bin/env python3
"""
Weekly trading pipeline orchestrator.

Runs the full Monday scan pipeline:
  1. Dump portfolio state from SaxoBank API
  2. Refresh OHLC data + regenerate patterns
  3. Run weekly scan with auto-detected portfolio
  4. (Optional) Execute trades with --execute flag

Usage:
  # Monday 17:30 — scan only (default)
  python3 run_weekly.py

  # Tuesday 9:00 — scan + execute
  python3 run_weekly.py --execute

  # Override token file location
  python3 run_weekly.py --token-file /path/to/tokens.json

Environment:
  SAXO_TOKEN — override token (for GitHub Actions, instead of file)
  NOTIFY_WEBHOOK — webhook URL for notifications (Slack/Discord)
"""

import argparse
import json
import os
import subprocess
import sys
from datetime import datetime
from pathlib import Path

SCRIPTS_DIR = Path(__file__).parent
SKILL_DIR = SCRIPTS_DIR.parent  # .claude/skills/stock-pattern-ml/
ROOT_DIR = SKILL_DIR.parent.parent.parent.parent  # repo root (remote-crazy/)


def run_step(name: str, cmd: list[str]) -> bool:
    """Run a pipeline step, return True on success."""
    print(f"\n{'─'*60}")
    print(f"  STEP: {name}")
    print(f"{'─'*60}")
    try:
        result = subprocess.run(cmd, cwd=str(SCRIPTS_DIR), capture_output=False, text=True)
        if result.returncode != 0:
            print(f"  FAILED (exit code {result.returncode})")
            return False
        return True
    except Exception as e:
        print(f"  ERROR: {e}")
        return False


def setup_token(token_file: str):
    """Ensure token is available — from env var or file."""
    env_token = os.environ.get("SAXO_TOKEN")
    if env_token:
        # Write env token to tokens.json for scripts to use
        tf = Path(token_file)
        tf.parent.mkdir(parents=True, exist_ok=True)
        token_data = {
            "accessToken": env_token,
            "refreshToken": "",
            "expiresAt": int(datetime.now().timestamp() * 1000) + 24 * 3600 * 1000,
        }
        with open(tf, "w") as f:
            json.dump(token_data, f, indent=2)
        print(f"  Token loaded from SAXO_TOKEN env var")
        return True

    tf = Path(token_file)
    if not tf.exists():
        print(f"  ERROR: No token. Set SAXO_TOKEN env var or create {token_file}")
        return False

    data = json.load(open(tf))
    expires_at = data.get("expiresAt", 0)
    if expires_at and expires_at < datetime.now().timestamp() * 1000:
        print(f"  WARNING: Token appears expired!")
        return False

    print(f"  Token loaded from {token_file}")
    return True


def send_notification(webhook_url: str, message: str):
    """Send notification via webhook (Slack/Discord compatible)."""
    if not webhook_url:
        return
    try:
        import requests
        requests.post(webhook_url, json={"text": message, "content": message}, timeout=10)
        print(f"  Notification sent")
    except Exception as e:
        print(f"  Notification failed: {e}")


def main():
    parser = argparse.ArgumentParser(description="Weekly trading pipeline")
    parser.add_argument("--execute", action="store_true", help="Execute trades (default: scan only)")
    parser.add_argument("--token-file", type=str,
                        default=str(ROOT_DIR / "data" / "tokens.json"))
    parser.add_argument("--instruments-file", type=str,
                        default=str(ROOT_DIR / "data" / "instruments.json"))
    args = parser.parse_args()

    py = sys.executable
    start = datetime.now()
    mode = "SCAN + EXECUTE" if args.execute else "SCAN ONLY"

    print(f"\n{'='*60}")
    print(f"  WEEKLY PIPELINE — {start.strftime('%Y-%m-%d %H:%M')} ({mode})")
    print(f"{'='*60}")

    # 0. Check token
    if not setup_token(args.token_file):
        sys.exit(1)

    # 1. Dump portfolio
    ok = run_step("Dump portfolio from SaxoBank",
                  [py, "saxo_dump.py", "--token-file", args.token_file,
                   "--instruments-file", args.instruments_file])
    if not ok:
        print("Pipeline aborted: failed to dump portfolio.")
        sys.exit(1)

    # Read portfolio state for scan
    config = json.load(open(SKILL_DIR / "config.json"))
    state_file = Path(config["data_dir"]) / "portfolio_state.json"
    portfolio_str = ""
    capital = 50000
    if state_file.exists():
        state = json.load(open(state_file))
        portfolio_str = state.get("portfolio_str", "")
        capital = state.get("capital", 50000)

    # 2. Weekly scan (with refresh)
    scan_cmd = [py, "weekly_scan.py", "--refresh", "--capital", str(capital)]
    if portfolio_str:
        scan_cmd += ["--portfolio", portfolio_str]

    ok = run_step("Weekly scan (refresh OHLC + score)", scan_cmd)
    if not ok:
        print("Pipeline aborted: scan failed.")
        sys.exit(1)

    # 3. Execute (optional)
    if args.execute:
        ok = run_step("Execute trades",
                      [py, "saxo_execute.py", "--confirm",
                       "--token-file", args.token_file,
                       "--instruments-file", args.instruments_file])
        if not ok:
            print("WARNING: Execution had errors. Check logs.")

    # Summary
    elapsed = (datetime.now() - start).total_seconds()
    print(f"\n{'='*60}")
    print(f"  DONE in {elapsed:.0f}s")
    print(f"{'='*60}\n")

    # Notification
    webhook = os.environ.get("NOTIFY_WEBHOOK")
    if webhook:
        # Load scan results for notification
        scans_dir = Path(config["data_dir"]) / "scans"
        scan_files = sorted(scans_dir.glob("scan_*.json"))
        if scan_files:
            scan = json.load(open(scan_files[-1]))
            picks = scan.get("top_picks", [])
            picks_str = ", ".join(f"{p['ticker']} ({p['predicted_return']:+.1f}%)" for p in picks)
            msg = f"Weekly scan done: {picks_str or 'no picks'}"
            if args.execute:
                msg += " | Orders placed"
            send_notification(webhook, msg)


if __name__ == "__main__":
    main()
