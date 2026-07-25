"""Zerodha Kite historical data fetcher.

Analysis engine never imports Kite directly — it consumes DataFrames /
dicts produced by this layer (or a future WebSocket adapter with the same shape).
"""

from __future__ import annotations

import logging
import time
from datetime import date, datetime, timedelta
from typing import Any, Protocol

import pandas as pd

from .config import EngineConfig
from .timeutil import ensure_ts_column, parse_ts

logger = logging.getLogger(__name__)


class MarketDataSource(Protocol):
    """Pluggable source — Historical Kite or live WebSocket adapter."""

    def fetch_spot_ohlc(
        self, symbol: str, start: datetime, end: datetime, interval: str = "minute"
    ) -> pd.DataFrame: ...

    def fetch_option_chain_history(
        self, symbol: str, expiry: date, start: datetime, end: datetime
    ) -> pd.DataFrame: ...


class KiteHistoricalFetcher:
    """Fetches Nifty spot + option OHLC/OI via Kite Connect historical API."""

    def __init__(self, cfg: EngineConfig, kite_client: Any | None = None):
        self.cfg = cfg
        self._kite = kite_client
        self._instrument_cache: dict[str, Any] = {}

    def _client(self) -> Any:
        if self._kite is not None:
            return self._kite
        try:
            from kiteconnect import KiteConnect
        except ImportError as exc:
            raise RuntimeError(
                "kiteconnect not installed. pip install kiteconnect"
            ) from exc
        if not self.cfg.kite_api_key or not self.cfg.kite_access_token:
            raise RuntimeError(
                "Set KITE_API_KEY and KITE_ACCESS_TOKEN (or inject kite_client)."
            )
        kite = KiteConnect(api_key=self.cfg.kite_api_key)
        kite.set_access_token(self.cfg.kite_access_token)
        self._kite = kite
        return kite

    def _pause(self) -> None:
        time.sleep(self.cfg.kite_request_pause_s)

    def fetch_spot_ohlc(
        self,
        symbol: str,
        start: datetime,
        end: datetime,
        interval: str = "minute",
    ) -> pd.DataFrame:
        """Return columns: ts, open, high, low, close, volume."""
        kite = self._client()
        token = self._resolve_spot_token(symbol)
        frames: list[pd.DataFrame] = []
        chunk = timedelta(days=self.cfg.historical_chunk_days)
        cursor = start
        while cursor < end:
            chunk_end = min(cursor + chunk, end)
            logger.info("Spot %s %s → %s", symbol, cursor, chunk_end)
            candles = kite.historical_data(
                token, cursor, chunk_end, interval, continuous=False, oi=False
            )
            self._pause()
            if candles:
                df = pd.DataFrame(candles)
                df = df.rename(columns={"date": "ts"})
                df = ensure_ts_column(df)
                frames.append(df[["ts", "open", "high", "low", "close", "volume"]])
            cursor = chunk_end
        if not frames:
            return pd.DataFrame(
                columns=["ts", "open", "high", "low", "close", "volume"]
            )
        out = pd.concat(frames, ignore_index=True).drop_duplicates("ts").sort_values("ts")
        return out.reset_index(drop=True)

    def fetch_option_ohlc(
        self,
        instrument_token: int,
        start: datetime,
        end: datetime,
        interval: str = "minute",
    ) -> pd.DataFrame:
        """OHLC + OI for a single option contract."""
        kite = self._client()
        frames: list[pd.DataFrame] = []
        chunk = timedelta(days=self.cfg.historical_chunk_days)
        cursor = start
        while cursor < end:
            chunk_end = min(cursor + chunk, end)
            candles = kite.historical_data(
                instrument_token, cursor, chunk_end, interval, continuous=False, oi=True
            )
            self._pause()
            if candles:
                df = pd.DataFrame(candles)
                df = df.rename(columns={"date": "ts"})
                df = ensure_ts_column(df)
                cols = ["ts", "open", "high", "low", "close", "volume"]
                if "oi" in df.columns:
                    cols.append("oi")
                frames.append(df[cols])
            cursor = chunk_end
        if not frames:
            return pd.DataFrame(
                columns=["ts", "open", "high", "low", "close", "volume", "oi"]
            )
        out = pd.concat(frames, ignore_index=True).drop_duplicates("ts").sort_values("ts")
        if "oi" not in out.columns:
            out["oi"] = None
        return out.reset_index(drop=True)

    def list_option_instruments(
        self, symbol: str, expiry: date | None = None
    ) -> pd.DataFrame:
        """NFO instruments for index options, optionally filtered by expiry."""
        kite = self._client()
        cache_key = "NFO"
        if cache_key not in self._instrument_cache:
            logger.info("Downloading NFO instruments…")
            instruments = kite.instruments("NFO")
            self._pause()
            self._instrument_cache[cache_key] = pd.DataFrame(instruments)
        df = self._instrument_cache[cache_key].copy()
        name = "NIFTY" if symbol.upper() in ("NIFTY", "NIFTY 50") else symbol.upper()
        df = df[
            (df["name"] == name)
            & (df["instrument_type"].isin(["CE", "PE"]))
        ].copy()
        if expiry is not None:
            df["expiry"] = df["expiry"].map(lambda x: parse_ts(x).date())
            df = df[df["expiry"] == expiry]
        return df.reset_index(drop=True)

    def _resolve_spot_token(self, symbol: str) -> int:
        """Nifty 50 index token on NSE."""
        kite = self._client()
        if "NSE" not in self._instrument_cache:
            self._instrument_cache["NSE"] = pd.DataFrame(kite.instruments("NSE"))
            self._pause()
        nse = self._instrument_cache["NSE"]
        name = "NIFTY 50" if symbol.upper() in ("NIFTY", "NIFTY 50") else symbol
        row = nse[nse["tradingsymbol"] == name]
        if row.empty:
            row = nse[nse["name"] == name]
        if row.empty:
            raise ValueError(f"Cannot resolve spot token for {symbol}")
        return int(row.iloc[0]["instrument_token"])


class DataFrameFeed:
    """In-memory / CSV feed implementing MarketDataSource for tests & offline runs."""

    def __init__(
        self,
        spot: pd.DataFrame | None = None,
        chain: pd.DataFrame | None = None,
    ):
        self.spot = spot if spot is not None else pd.DataFrame()
        self.chain = chain if chain is not None else pd.DataFrame()

    def fetch_spot_ohlc(
        self, symbol: str, start: datetime, end: datetime, interval: str = "minute"
    ) -> pd.DataFrame:
        if self.spot.empty:
            return self.spot
        df = ensure_ts_column(self.spot.copy())
        start_s = parse_ts(start).isoformat(sep=" ")
        end_s = parse_ts(end).isoformat(sep=" ")
        return df[(df["ts"] >= start_s) & (df["ts"] <= end_s)].reset_index(drop=True)

    def fetch_option_chain_history(
        self, symbol: str, expiry: date, start: datetime, end: datetime
    ) -> pd.DataFrame:
        if self.chain.empty:
            return self.chain
        df = ensure_ts_column(self.chain.copy())
        start_s = parse_ts(start).isoformat(sep=" ")
        end_s = parse_ts(end).isoformat(sep=" ")
        mask = (df["ts"] >= start_s) & (df["ts"] <= end_s)
        if "expiry" in df.columns:
            mask &= df["expiry"].map(lambda x: parse_ts(x).date()) == expiry
        return df[mask].reset_index(drop=True)
