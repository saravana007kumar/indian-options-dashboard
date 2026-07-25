"""Timestamp helpers that avoid pandas datetime dtypes (crash on some Python 3.14 builds).

Keep `ts` columns as ISO-8601 strings inside DataFrames; parse to datetime only for logic.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Any

import pandas as pd


def parse_ts(value: Any) -> datetime:
    if value is None or (isinstance(value, float) and pd.isna(value)):
        raise ValueError("empty timestamp")
    if isinstance(value, datetime):
        return value.replace(tzinfo=None) if value.tzinfo else value
    if isinstance(value, date) and not isinstance(value, datetime):
        return datetime(value.year, value.month, value.day)
    if isinstance(value, (int, float)):
        return datetime.utcfromtimestamp(float(value))
    s = str(value).strip().replace("Z", "+00:00")
    if "T" in s or " " in s:
        try:
            dt = datetime.fromisoformat(s)
            return dt.replace(tzinfo=None) if dt.tzinfo else dt
        except ValueError:
            pass
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            return datetime.strptime(s[:19] if len(s) >= 19 else s, fmt)
        except ValueError:
            continue
    raise ValueError(f"Cannot parse timestamp: {value!r}")


def ensure_ts_column(df: pd.DataFrame, col: str = "ts") -> pd.DataFrame:
    """Normalize ts to ISO strings (never pandas Timestamp / datetime64)."""
    if df.empty or col not in df.columns:
        return df
    out = df.copy()
    out.loc[:, col] = [parse_ts(v).isoformat(sep=" ") for v in out[col].tolist()]
    return out


def ts_iso(value: Any) -> str:
    return parse_ts(value).isoformat(sep=" ")
