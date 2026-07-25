"""Step 7 — ATM premium / straddle analysis."""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

from .timeutil import ensure_ts_column, parse_ts


def build_premium_series(
    spot: pd.DataFrame,
    ce: pd.DataFrame,
    pe: pd.DataFrame,
    strike_col: str = "strike",
) -> pd.DataFrame:
    """
    Build ATM premium path.
    ce/pe: ts, strike, close (premium), optional oi
    """
    if spot.empty or ce.empty or pe.empty:
        return pd.DataFrame(columns=["ts", "atm_call", "atm_put", "atm_straddle", "atm_strike"])

    spot = ensure_ts_column(spot.copy())
    ce = ensure_ts_column(ce.copy())
    pe = ensure_ts_column(pe.copy())

    rows = []
    for _, s in spot.iterrows():
        ts = s["ts"]
        px = float(s["close"])
        # nearest strike present in CE
        ce_t = ce[ce["ts"] == ts]
        pe_t = pe[pe["ts"] == ts]
        if ce_t.empty or pe_t.empty:
            continue
        strikes = sorted(set(ce_t[strike_col].astype(int)) & set(pe_t[strike_col].astype(int)))
        if not strikes:
            continue
        atm = min(strikes, key=lambda k: abs(k - px))
        atm_c = float(ce_t[ce_t[strike_col] == atm]["close"].iloc[0])
        atm_p = float(pe_t[pe_t[strike_col] == atm]["close"].iloc[0])
        rows.append(
            {
                "ts": ts,
                "atm_strike": atm,
                "atm_call": atm_c,
                "atm_put": atm_p,
                "atm_straddle": atm_c + atm_p,
            }
        )
    df = pd.DataFrame(rows)
    if df.empty:
        return df
    df["premium_chg"] = df["atm_straddle"].diff()
    df["premium_momentum"] = df["atm_straddle"].diff(5)
    df["premium_expanding"] = df["premium_chg"] > 0
    df["premium_decaying"] = df["premium_chg"] < 0
    return df


def premium_state_at(premium: pd.DataFrame, ts: Any) -> dict[str, Any]:
    if premium is None or premium.empty:
        return {
            "atm_call": None,
            "atm_put": None,
            "atm_straddle": None,
            "premium_expanding": None,
            "premium_momentum": None,
        }
    premium = ensure_ts_column(premium.copy())
    ts = parse_ts(ts)
    sub = premium[premium["ts"].map(parse_ts) <= ts]
    if sub.empty:
        return {
            "atm_call": None,
            "atm_put": None,
            "atm_straddle": None,
            "premium_expanding": None,
            "premium_momentum": None,
        }
    r = sub.iloc[-1]
    return {
        "atm_call": float(r["atm_call"]),
        "atm_put": float(r["atm_put"]),
        "atm_straddle": float(r["atm_straddle"]),
        "premium_expanding": bool(r.get("premium_expanding", False)),
        "premium_momentum": float(r["premium_momentum"])
        if not pd.isna(r.get("premium_momentum"))
        else 0.0,
    }


def summarize_premium_vs_behaviour(events: list[dict[str, Any]]) -> dict[str, Any]:
    """Aggregate premium expansion rates by behaviour."""
    from collections import defaultdict

    buckets: dict[str, list[float]] = defaultdict(list)
    for e in events:
        b = e.get("behaviour") or "unknown"
        st = e.get("atm_straddle")
        if st is None:
            continue
        buckets[b].append(float(st))
    return {
        k: {
            "n": len(v),
            "avg_straddle": float(np.mean(v)) if v else None,
            "std_straddle": float(np.std(v)) if v else None,
        }
        for k, v in buckets.items()
    }
