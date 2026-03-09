"""Saxo OpenAPI client for fetching OHLC data."""

import time
import requests
import json
import logging
from datetime import datetime, timedelta
from pathlib import Path
from typing import Optional

logger = logging.getLogger(__name__)


class SaxoClient:
    """Wrapper for Saxo OpenAPI chart/instrument endpoints."""

    def __init__(self, token: str, base_url: str = "https://gateway.saxobank.com", delay_ms: int = 250):
        self.token = token
        self.base_url = base_url.rstrip("/")
        self.delay_ms = delay_ms
        self.session = requests.Session()
        self.session.headers.update({
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        })

    def _request(self, method: str, path: str, params: dict = None, max_retries: int = 5) -> dict:
        """Make API request with retry logic for rate limits."""
        url = f"{self.base_url}{path}"
        for attempt in range(max_retries):
            time.sleep(self.delay_ms / 1000)
            resp = self.session.request(method, url, params=params)

            if resp.status_code == 200:
                return resp.json()
            elif resp.status_code == 429:
                retry_after = int(resp.headers.get("Retry-After", 5))
                logger.warning(f"Rate limited. Waiting {retry_after}s (attempt {attempt+1}/{max_retries})")
                time.sleep(retry_after)
            elif resp.status_code == 401:
                raise PermissionError("Saxo token expired or invalid. Please refresh your 24h token.")
            else:
                logger.error(f"API error {resp.status_code}: {resp.text[:200]}")
                if attempt == max_retries - 1:
                    raise RuntimeError(f"API request failed after {max_retries} attempts: {resp.status_code}")
                time.sleep(2 ** attempt)

        raise RuntimeError("Max retries exceeded")

    def search_instrument(self, keyword: str, exchange_id: str = "XWAR", asset_type: str = "Stock") -> list[dict]:
        """Search for instruments by keyword."""
        params = {
            "Keywords": keyword,
            "ExchangeId": exchange_id,
            "AssetTypes": asset_type,
        }
        data = self._request("GET", "/openapi/ref/v1/instruments", params=params)
        return data.get("Data", [])

    def get_uic_for_symbol(self, symbol: str, exchange_id: str = "XWAR") -> Optional[int]:
        """Find Uic for a given symbol on GPW."""
        results = self.search_instrument(symbol, exchange_id)
        for r in results:
            sym = r.get("Symbol", "").split(":")[0].upper()
            if sym == symbol.upper():
                return r.get("Uic") or r.get("Identifier")
        # Fallback: return first match
        if results:
            return results[0].get("Uic") or results[0].get("Identifier")
        return None

    def fetch_ohlc(self, uic: int, from_date: str, count: int = 1200, horizon: int = 1440) -> list[dict]:
        """
        Fetch OHLC candles for instrument.
        
        Args:
            uic: Saxo Universal Instrument Code
            from_date: ISO date string (YYYY-MM-DD)
            count: Number of candles (max 1200)
            horizon: Timeframe in minutes (1440 = daily)
        
        Returns:
            List of candle dicts with keys: Time, Open, High, Low, Close, Volume
        """
        params = {
            "AssetType": "Stock",
            "Uic": uic,
            "Horizon": horizon,
            "Mode": "From",
            "Time": f"{from_date}T00:00:00.000000Z",
            "Count": min(count, 1200),
        }
        data = self._request("GET", "/openapi/chart/v3/charts", params=params)
        return data.get("Data", [])

    def fetch_ohlc_5years(self, uic: int) -> list[dict]:
        """Fetch ~5 years of daily OHLC (handles pagination)."""
        from_date = (datetime.now() - timedelta(days=5 * 365 + 30)).strftime("%Y-%m-%d")
        
        # First batch
        candles = self.fetch_ohlc(uic, from_date, count=1200)
        
        if len(candles) >= 1200:
            # Need second batch
            last_time = candles[-1]["Time"][:10]  # Extract date part
            next_date = (datetime.strptime(last_time, "%Y-%m-%d") + timedelta(days=1)).strftime("%Y-%m-%d")
            more = self.fetch_ohlc(uic, next_date, count=500)
            candles.extend(more)
        
        logger.info(f"Fetched {len(candles)} candles for Uic {uic}")
        return candles

    # -- Portfolio / Account endpoints -----------------------------------------

    def get_balance(self) -> dict:
        """Get account balance (cash, total value, margin, P&L)."""
        data = self._request("GET", "/openapi/port/v1/balances/me")
        return {
            "cash": data.get("CashBalance", 0),
            "total_value": data.get("TotalValue", 0),
            "unrealized_pnl": data.get("UnrealizedPositionsValue", 0),
            "margin_available": data.get("MarginAvailableForTrading", 0),
            "currency": data.get("Currency", "PLN"),
        }

    def get_positions(self) -> list[dict]:
        """Get all open positions with instrument details."""
        data = self._request("GET", "/openapi/port/v1/positions/me",
                             params={"FieldGroups": "PositionBase,PositionView,DisplayAndFormat"})
        positions = []
        for p in data.get("Data", []):
            base = p.get("PositionBase", {})
            view = p.get("PositionView", {})
            fmt = p.get("DisplayAndFormat", {})
            positions.append({
                "position_id": p.get("PositionId"),
                "uic": base.get("Uic"),
                "symbol": fmt.get("Symbol", "").split(":")[0],
                "description": fmt.get("Description", ""),
                "amount": base.get("Amount", 0),
                "open_price": base.get("OpenPrice", 0),
                "current_price": view.get("CurrentPrice", 0),
                "pnl": view.get("ProfitLossOnTrade", 0),
                "pnl_pct": view.get("ProfitLossOnTradeInPercentage", 0),
                "market_value": view.get("MarketValue", 0),
                "status": base.get("Status", ""),
                "open_date": base.get("ExecutionTimeOpen", ""),
            })
        return positions

    def get_orders(self) -> list[dict]:
        """Get all open/pending orders."""
        data = self._request("GET", "/openapi/port/v1/orders/me")
        orders = []
        for o in data.get("Data", []):
            orders.append({
                "order_id": o.get("OrderId"),
                "uic": o.get("Uic"),
                "buy_sell": o.get("BuySell"),
                "order_type": o.get("OrderType"),
                "amount": o.get("Amount"),
                "price": o.get("Price"),
                "status": o.get("Status"),
            })
        return orders

    def place_market_order(self, uic: int, buy_sell: str, amount: int) -> dict:
        """Place a market order. buy_sell: 'Buy' or 'Sell'."""
        body = {
            "Uic": uic,
            "AssetType": "Stock",
            "BuySell": buy_sell,
            "OrderType": "Market",
            "Amount": amount,
            "OrderDuration": {"DurationType": "DayOrder"},
            "ManualOrder": False,
        }
        url = f"{self.base_url}/openapi/trade/v2/orders"
        time.sleep(self.delay_ms / 1000)
        resp = self.session.post(url, json=body)
        if resp.status_code in (200, 201):
            return resp.json()
        raise RuntimeError(f"Order failed ({resp.status_code}): {resp.text[:300]}")

    def cancel_order(self, order_id: str) -> bool:
        """Cancel an open order."""
        url = f"{self.base_url}/openapi/trade/v2/orders/{order_id}"
        time.sleep(self.delay_ms / 1000)
        resp = self.session.delete(url)
        return resp.status_code in (200, 204)

    def resolve_tickers(self, tickers: list[dict], exchange_id: str = "XWAR") -> list[dict]:
        """
        Resolve list of tickers to Uic codes.
        
        Args:
            tickers: List of {"symbol": "KGH", "name": "KGHM"} dicts
        
        Returns:
            Same list with "uic" field added (None if not found)
        """
        resolved = []
        for t in tickers:
            symbol = t["symbol"]
            uic = self.get_uic_for_symbol(symbol, exchange_id)
            t["uic"] = uic
            status = f"✓ Uic={uic}" if uic else "✗ NOT FOUND"
            logger.info(f"  {symbol}: {status}")
            resolved.append(t)
        return resolved
