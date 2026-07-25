"""Seed SQLite with synthetic history so the API/UI work without Kite yet.

Usage:
  python -m oi_wall_engine.seed
"""

from __future__ import annotations

from datetime import datetime, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

from .config import load_config
from .pipeline import configure_logging, run_historical_pipeline
from .timeutil import ensure_ts_column, parse_ts


def _synth_spot(n: int = 200, start: float = 24500.0) -> pd.DataFrame:
    ts0 = datetime(2024, 1, 2, 9, 15)
    rows = []
    px = start
    for i in range(n):
        if i % 80 < 35:
            px += 2.2
        elif i % 80 < 50:
            px -= 3.5
        else:
            px += np.sin(i / 9) * 1.5
        c = px + np.sin(i / 7) * 2
        o = c - 1
        h = max(o, c) + 4
        l = min(o, c) - 4
        rows.append(
            {
                "ts": (ts0 + timedelta(minutes=i)).isoformat(),
                "open": o,
                "high": h,
                "low": l,
                "close": c,
                "volume": 1000 + i * 8,
            }
        )
    return ensure_ts_column(pd.DataFrame(rows))


def _synth_chain(spot: pd.DataFrame) -> pd.DataFrame:
    strikes = list(range(24300, 24900, 50))
    rows = []
    for _, s in spot.iterrows():
        ts = parse_ts(s["ts"]).isoformat()
        for k in strikes:
            base = 1_200_000 / (1 + abs(k - s["close"]) / 40)
            rows.append(
                {
                    "ts": ts,
                    "strike": k,
                    "expiry": "2024-01-25",
                    "call_oi": base * (1.25 if k >= s["close"] else 0.75),
                    "put_oi": base * (1.25 if k <= s["close"] else 0.75),
                    "volume": 400 + abs(k - s["close"]) // 10,
                }
            )
    return ensure_ts_column(pd.DataFrame(rows))


def main() -> None:
    configure_logging()
    data_dir = Path(__file__).resolve().parent.parent / "data"
    cfg = load_config(data_dir=data_dir)
    spot = _synth_spot()
    chain = _synth_chain(spot)
    summary = run_historical_pipeline(
        spot, chain, cfg=cfg, run_threshold_search=False
    )
    print(summary)


if __name__ == "__main__":
    main()
