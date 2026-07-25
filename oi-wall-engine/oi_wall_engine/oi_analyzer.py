"""Step 6 — OI positioning analysis around interactions."""

from __future__ import annotations

from typing import Any


def classify_oi_flow(call_oi_chg: float, put_oi_chg: float) -> dict[str, Any]:
    """Map OI changes into writing / covering regimes."""
    call_oi_chg = float(call_oi_chg or 0)
    put_oi_chg = float(put_oi_chg or 0)

    call_writing = call_oi_chg > 0
    put_writing = put_oi_chg > 0
    call_covering = call_oi_chg < 0
    put_covering = put_oi_chg < 0
    net = call_oi_chg - put_oi_chg  # +ve → more call OI build vs puts

    if call_writing and put_covering:
        regime = "call_writing_put_covering"
        bias = "bearish"
    elif put_writing and call_covering:
        regime = "put_writing_call_covering"
        bias = "bullish"
    elif call_writing and put_writing:
        regime = "both_writing"
        bias = "range"
    elif call_covering and put_covering:
        regime = "both_covering"
        bias = "expansion"
    elif call_writing:
        regime = "call_writing"
        bias = "bearish"
    elif put_writing:
        regime = "put_writing"
        bias = "bullish"
    else:
        regime = "neutral"
        bias = "neutral"

    return {
        "call_writing": call_writing,
        "put_writing": put_writing,
        "call_covering": call_covering,
        "put_covering": put_covering,
        "net_oi_chg": net,
        "regime": regime,
        "oi_bias": bias,
    }


def enrich_event_oi(event: dict[str, Any]) -> dict[str, Any]:
    flow = classify_oi_flow(
        float(event.get("call_oi_chg") or 0),
        float(event.get("put_oi_chg") or 0),
    )
    call_oi = float(event.get("call_oi") or 0)
    put_oi = float(event.get("put_oi") or 0)
    return {
        **event,
        **flow,
        "net_oi": call_oi - put_oi,
        "pcr_oi": (put_oi / call_oi) if call_oi > 0 else None,
    }
