"""Step 2 — detect price ↔ OI wall interaction events."""

from __future__ import annotations

import logging
from datetime import datetime, timedelta
from typing import Any

import numpy as np
import pandas as pd

from .config import EngineConfig
from .oi_wall_detector import atm_strike
from .timeutil import ensure_ts_column, parse_ts

logger = logging.getLogger(__name__)


def _vwap(spot: pd.DataFrame) -> pd.Series:
    if spot.empty:
        return pd.Series(dtype=float)
    df = spot.copy()
    typical = (df["high"] + df["low"] + df["close"]) / 3.0
    vol = df["volume"].replace(0, np.nan).fillna(1.0)
    cum_tp_v = (typical * vol).cumsum()
    cum_v = vol.cumsum()
    return cum_tp_v / cum_v


def _trend(closes: pd.Series, lookback: int = 10) -> str:
    if len(closes) < 2:
        return "flat"
    window = closes.iloc[-lookback:]
    delta = float(window.iloc[-1] - window.iloc[0])
    if delta > 5:
        return "up"
    if delta < -5:
        return "down"
    return "flat"


def _atr(spot: pd.DataFrame, period: int = 14) -> float:
    if len(spot) < 2:
        return 0.0
    high = spot["high"].astype(float)
    low = spot["low"].astype(float)
    close = spot["close"].astype(float)
    prev = close.shift(1)
    tr = pd.concat(
        [(high - low), (high - prev).abs(), (low - prev).abs()],
        axis=1,
    ).max(axis=1)
    return float(tr.tail(period).mean())


def detect_interactions(
    spot: pd.DataFrame,
    walls: pd.DataFrame,
    cfg: EngineConfig,
    premium: pd.DataFrame | None = None,
) -> list[dict[str, Any]]:
    """
    Whenever spot approaches any strike wall within approach_distance_pts,
    emit an Interaction Event (deduped per strike approach cluster).
    """
    if spot.empty or walls.empty:
        return []

    spot = ensure_ts_column(spot.copy())
    spot = spot.sort_values("ts").reset_index(drop=True)
    walls = ensure_ts_column(walls.copy())
    vwap = _vwap(spot)
    spot = spot.assign(vwap=vwap.values)

    prem = None
    if premium is not None and not premium.empty:
        prem = ensure_ts_column(premium.copy()).sort_values("ts")

    approach = cfg.approach_distance_pts
    events: list[dict[str, Any]] = []
    last_fire: dict[int, datetime] = {}
    cooldown = timedelta(minutes=15)

    wall_by_ts: dict[datetime, pd.DataFrame] = {
        parse_ts(ts): g for ts, g in walls.groupby("ts")
    }

    closes = spot["close"].astype(float)
    for i, row in enumerate(spot.itertuples(index=False)):
        ts = parse_ts(row.ts)
        px = float(row.close)
        candidates = [t for t in wall_by_ts if t <= ts]
        if not candidates:
            continue
        wts = max(candidates)
        wdf = wall_by_ts[wts]

        hist = closes.iloc[max(0, i - 20) : i + 1]
        trend = _trend(hist)
        prev_trend = (
            _trend(closes.iloc[max(0, i - 40) : max(1, i - 10)]) if i > 10 else "flat"
        )
        atr = _atr(spot.iloc[max(0, i - 30) : i + 1])
        mom = float(closes.iloc[i] - closes.iloc[max(0, i - 5)]) if i >= 1 else 0.0
        vwap_dist = (
            float(px - float(row.vwap))
            if hasattr(row, "vwap") and not pd.isna(row.vwap)
            else 0.0
        )

        atm_prem = None
        atm_straddle = None
        if prem is not None:
            p = prem[prem["ts"].map(parse_ts) <= ts]
            if not p.empty:
                last = p.iloc[-1]
                atm_prem = float(last.get("atm_call", 0) or 0) + float(
                    last.get("atm_put", 0) or 0
                )
                atm_straddle = float(last.get("atm_straddle", atm_prem) or atm_prem)

        for w in wdf.itertuples(index=False):
            strike = int(w.strike)
            dist = abs(px - strike)
            if dist > approach:
                continue
            last = last_fire.get(strike)
            if last is not None and ts - last < cooldown:
                continue
            last_fire[strike] = ts

            expiry = str(getattr(w, "expiry", "") or "")
            dte = None
            try:
                if expiry:
                    exp_d = parse_ts(expiry).replace(hour=0, minute=0, second=0)
                    dte = max(0, (exp_d.date() - ts.date()).days)
            except Exception:
                dte = None

            events.append(
                {
                    "date": ts.strftime("%Y-%m-%d"),
                    "time": ts.strftime("%H:%M:%S"),
                    "ts": ts.isoformat(),
                    "strike": strike,
                    "spot": px,
                    "distance": float(px - strike),
                    "trend": trend,
                    "prev_trend": prev_trend,
                    "volume": float(getattr(row, "volume", 0) or 0),
                    "vwap_dist": vwap_dist,
                    "atm_premium": atm_prem,
                    "atm_straddle": atm_straddle,
                    "call_oi": float(getattr(w, "call_oi", 0) or 0),
                    "put_oi": float(getattr(w, "put_oi", 0) or 0),
                    "call_oi_chg": float(getattr(w, "call_oi_chg", 0) or 0),
                    "put_oi_chg": float(getattr(w, "put_oi_chg", 0) or 0),
                    "dte": dte,
                    "atr": atr,
                    "momentum": mom,
                    "atm_strike": atm_strike(px, cfg.strike_step),
                    "bar_index": i,
                }
            )

    logger.info("Detected %s interaction events", len(events))
    return events
