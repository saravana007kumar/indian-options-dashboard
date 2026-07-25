"""Step 1 — build OI wall minute database for every 50-pt strike."""

from __future__ import annotations

import logging
from datetime import datetime
from typing import Any

import numpy as np
import pandas as pd

from .config import EngineConfig
from .database import Database
from .timeutil import ensure_ts_column, parse_ts

logger = logging.getLogger(__name__)


def round_to_strike(price: float, step: int) -> int:
    return int(round(price / step) * step)


def atm_strike(spot: float, step: int) -> int:
    return round_to_strike(spot, step)


def _spot_lookup(spot: pd.DataFrame) -> list[tuple[datetime, float]]:
    spot = ensure_ts_column(spot.sort_values("ts") if "ts" in spot.columns else spot)
    pairs = [(parse_ts(r.ts), float(r.close)) for r in spot.itertuples(index=False)]
    pairs.sort(key=lambda x: x[0])
    return pairs


def _asof_spot(pairs: list[tuple[datetime, float]], ts: datetime) -> float | None:
    if not pairs:
        return None
    # binary search last ts <= target
    lo, hi = 0, len(pairs) - 1
    best = None
    while lo <= hi:
        mid = (lo + hi) // 2
        if pairs[mid][0] <= ts:
            best = pairs[mid][1]
            lo = mid + 1
        else:
            hi = mid - 1
    return best


def build_wall_rows_from_chain(
    chain: pd.DataFrame,
    spot: pd.DataFrame,
    cfg: EngineConfig,
) -> list[dict[str, Any]]:
    """
    Convert option-chain snapshots into per-strike wall rows.

    Expected chain columns:
      ts, strike, expiry, call_oi, put_oi, volume
      optional: call_oi_chg, put_oi_chg
    Spot: ts, close
    """
    if chain.empty or spot.empty:
        return []

    chain = ensure_ts_column(chain.copy())
    spot_pairs = _spot_lookup(spot)
    step = cfg.strike_step
    rows: list[dict[str, Any]] = []

    for (strike, expiry), g in chain.groupby(["strike", "expiry"], sort=False):
        g = g.sort_values("ts")
        call_oi = (
            g["call_oi"].astype(float)
            if "call_oi" in g
            else pd.Series(np.nan, index=g.index)
        )
        put_oi = (
            g["put_oi"].astype(float)
            if "put_oi" in g
            else pd.Series(np.nan, index=g.index)
        )
        if "call_oi_chg" in g.columns:
            call_chg = g["call_oi_chg"].astype(float)
        else:
            call_chg = call_oi.diff().fillna(0)
        if "put_oi_chg" in g.columns:
            put_chg = g["put_oi_chg"].astype(float)
        else:
            put_chg = put_oi.diff().fillna(0)
        vol = (
            g["volume"].astype(float)
            if "volume" in g.columns
            else pd.Series(0.0, index=g.index)
        )

        for i, r in enumerate(g.itertuples(index=False)):
            ts = parse_ts(r.ts)
            spot_px = _asof_spot(spot_pairs, ts)
            if spot_px is None or np.isnan(spot_px):
                continue
            atm = atm_strike(spot_px, step)
            strike_i = int(strike)
            rows.append(
                {
                    "date": ts.strftime("%Y-%m-%d"),
                    "time": ts.strftime("%H:%M:%S"),
                    "ts": ts.isoformat(),
                    "strike": strike_i,
                    "call_oi": float(call_oi.iloc[i])
                    if not pd.isna(call_oi.iloc[i])
                    else None,
                    "put_oi": float(put_oi.iloc[i])
                    if not pd.isna(put_oi.iloc[i])
                    else None,
                    "call_oi_chg": float(call_chg.iloc[i]),
                    "put_oi_chg": float(put_chg.iloc[i]),
                    "volume": float(vol.iloc[i]) if not pd.isna(vol.iloc[i]) else 0.0,
                    "expiry": str(expiry),
                    "atm_strike": atm,
                    "dist_from_atm": strike_i - atm,
                }
            )
    logger.info("Built %s OI wall minute rows", len(rows))
    return rows


def persist_walls(db: Database, rows: list[dict[str, Any]]) -> int:
    n = db.upsert_wall_rows(rows)
    logger.info("Persisted %s wall rows", n)
    return n


def walls_for_minute(
    chain_at_ts: pd.DataFrame,
    spot: float,
    cfg: EngineConfig,
    prev_oi: dict[int, tuple[float, float]] | None = None,
) -> list[dict[str, Any]]:
    """Live-friendly: one minute, all strikes → wall rows."""
    prev_oi = prev_oi or {}
    if "ts" in chain_at_ts.columns and len(chain_at_ts):
        ts = parse_ts(chain_at_ts["ts"].iloc[0])
    else:
        ts = datetime.utcnow()
    atm = atm_strike(spot, cfg.strike_step)
    out: list[dict[str, Any]] = []
    for _, r in chain_at_ts.iterrows():
        strike = int(r["strike"])
        call_oi = float(r.get("call_oi", 0) or 0)
        put_oi = float(r.get("put_oi", 0) or 0)
        prev_c, prev_p = prev_oi.get(strike, (call_oi, put_oi))
        out.append(
            {
                "date": ts.strftime("%Y-%m-%d"),
                "time": ts.strftime("%H:%M:%S"),
                "ts": ts.isoformat(),
                "strike": strike,
                "call_oi": call_oi,
                "put_oi": put_oi,
                "call_oi_chg": call_oi - prev_c,
                "put_oi_chg": put_oi - prev_p,
                "volume": float(r.get("volume", 0) or 0),
                "expiry": str(r.get("expiry", "")),
                "atm_strike": atm,
                "dist_from_atm": strike - atm,
            }
        )
    return out
