"""Step 3–5 — classify behaviour + price-action features around OI walls."""

from __future__ import annotations

import logging
import uuid
from typing import Any

import numpy as np
import pandas as pd

from .config import EngineConfig
from .timeutil import ensure_ts_column, parse_ts

logger = logging.getLogger(__name__)

BEHAVIOURS = ("rejection", "breakout", "retest", "fakeout", "absorption")


def _candle_features(bar: pd.Series) -> dict[str, float | bool]:
    o, h, l, c = float(bar["open"]), float(bar["high"]), float(bar["low"]), float(bar["close"])
    body = abs(c - o)
    rng = max(h - l, 1e-9)
    upper = h - max(o, c)
    lower = min(o, c) - l
    return {
        "body": body,
        "upper_wick": upper,
        "lower_wick": lower,
        "body_ratio": body / rng,
        "bullish": c > o,
        "pin_bar": (upper > 2 * body or lower > 2 * body) and body / rng < 0.35,
    }


def _pattern_flags(prev: pd.Series | None, cur: pd.Series, nxt: pd.Series | None) -> dict[str, bool]:
    flags = {
        "engulfing": False,
        "inside_bar": False,
        "outside_bar": False,
    }
    if prev is not None:
        po, pc = float(prev["open"]), float(prev["close"])
        co, cc = float(cur["open"]), float(cur["close"])
        ph, pl = float(prev["high"]), float(prev["low"])
        ch, cl = float(cur["high"]), float(cur["low"])
        prev_body = abs(pc - po)
        cur_body = abs(cc - co)
        # engulfing
        if cur_body > prev_body and (
            (cc > co and cc >= max(po, pc) and co <= min(po, pc))
            or (cc < co and cc <= min(po, pc) and co >= max(po, pc))
        ):
            flags["engulfing"] = True
        flags["inside_bar"] = ch <= ph and cl >= pl
        flags["outside_bar"] = ch >= ph and cl <= pl
    return flags


def classify_event(
    event: dict[str, Any],
    spot: pd.DataFrame,
    cfg: EngineConfig,
    confirmation_pts: int,
) -> dict[str, Any]:
    """
    Classify a single interaction using look-ahead bars and confirmation distance.
    Returns enriched event with behaviour, MFE/MAE, duration, PA features.
    """
    spot = ensure_ts_column(spot.copy())
    spot = spot.sort_values("ts").reset_index(drop=True)

    ts = parse_ts(event["ts"])
    strike = int(event["strike"])
    idx = int(event.get("bar_index", -1))
    if idx < 0:
        ts_list = [parse_ts(v) for v in spot["ts"].tolist()]
        matches = [i for i, t in enumerate(ts_list) if t == ts]
        if not matches:
            matches = [i for i, t in enumerate(ts_list) if t <= ts]
        idx = matches[-1] if matches else 0

    end = min(len(spot) - 1, idx + cfg.look_ahead_bars)
    window = spot.iloc[idx : end + 1]
    if window.empty:
        return {**event, "behaviour": "unknown", "confirmation_pts": confirmation_pts}

    entry = float(window.iloc[0]["close"])
    approach_side = "above" if entry >= strike else "below"
    conf = float(confirmation_pts)

    highs = window["high"].astype(float).values
    lows = window["low"].astype(float).values
    closes = window["close"].astype(float).values

    # Path metrics
    mfe = float(np.max(highs) - entry)
    mae = float(entry - np.min(lows))

    broke_up = False
    broke_down = False
    break_i = None
    for i in range(1, len(closes)):
        if closes[i] >= strike + conf:
            broke_up = True
            break_i = i
            break
        if closes[i] <= strike - conf:
            broke_down = True
            break_i = i
            break

    behaviour = "absorption"
    move_pts = 0.0
    duration = len(window) - 1
    outcome: dict[str, Any] = {"side": approach_side}

    # Absorption: little move, significant OI change at event
    max_excursion = float(np.max(np.abs(closes - entry)))
    oi_pressure = abs(float(event.get("call_oi_chg") or 0)) + abs(
        float(event.get("put_oi_chg") or 0)
    )

    if broke_up or broke_down:
        # Check fakeout: break then return inside then violate breakout candle extreme
        bi = break_i or 1
        breakout_high = float(window.iloc[bi]["high"])
        breakout_low = float(window.iloc[bi]["low"])
        post = window.iloc[bi : bi + cfg.fakeout_reversal_bars + 1]
        fakeout = False
        if broke_up:
            returned = any(float(c) < strike for c in post["close"].values)
            if returned:
                after_return = post[post["close"].astype(float) < strike]
                # then breaks high of breakout candle again = bullish fakeout continuation fail?
                # Spec: breaks wall, moves beyond, returns inside, then breaks high/low of breakout candle
                later = window.iloc[bi:]
                if any(float(h) > breakout_high for h in later["high"].values) and returned:
                    # Classic: failed breakout that traps — classify fakeout if returns and stays
                    if any(float(c) < strike - conf * 0.5 for c in later["close"].values):
                        fakeout = True
                        behaviour = "fakeout"
                        outcome["fakeout_type"] = "bullish_fakeout"
                        move_pts = float(np.min(later["close"].astype(float)) - entry)
        if broke_down and not fakeout:
            returned = any(float(c) > strike for c in post["close"].values)
            if returned:
                later = window.iloc[bi:]
                if any(float(l) < breakout_low for l in later["low"].values) and returned:
                    if any(float(c) > strike + conf * 0.5 for c in later["close"].values):
                        fakeout = True
                        behaviour = "fakeout"
                        outcome["fakeout_type"] = "bearish_fakeout"
                        move_pts = float(np.max(later["close"].astype(float)) - entry)

        if not fakeout:
            # Retest: broke, returned to wall, continued
            retest = False
            if broke_up:
                touched = False
                continued = False
                for i in range(bi + 1, min(bi + cfg.retest_max_bars + 1, len(window))):
                    dist = abs(float(window.iloc[i]["low"]) - strike)
                    if dist <= conf:
                        touched = True
                    if touched and float(window.iloc[i]["close"]) >= strike + conf:
                        continued = True
                        duration = i
                        move_pts = float(window.iloc[i]["close"]) - entry
                        break
                if touched and continued:
                    retest = True
                    behaviour = "retest"
                    outcome["retest_depth"] = conf
            elif broke_down:
                touched = False
                continued = False
                for i in range(bi + 1, min(bi + cfg.retest_max_bars + 1, len(window))):
                    dist = abs(float(window.iloc[i]["high"]) - strike)
                    if dist <= conf:
                        touched = True
                    if touched and float(window.iloc[i]["close"]) <= strike - conf:
                        continued = True
                        duration = i
                        move_pts = float(window.iloc[i]["close"]) - entry
                        break
                if touched and continued:
                    retest = True
                    behaviour = "retest"

            if not retest:
                behaviour = "breakout"
                duration = bi
                move_pts = float(closes[min(bi + 5, len(closes) - 1)]) - entry
                outcome["breakout_dir"] = "up" if broke_up else "down"
    else:
        # No confirmed break — rejection or absorption
        touched = any(abs(float(h) - strike) <= approach_side_tol(cfg) for h in highs) or any(
            abs(float(l) - strike) <= approach_side_tol(cfg) for l in lows
        )
        # Reversal away from wall
        if approach_side == "below":
            # approaching from below → rejection = fails to hold above
            reversed_ok = float(closes[-1]) < strike and float(closes[-1]) < entry
            move_pts = float(closes[-1]) - entry
        else:
            reversed_ok = float(closes[-1]) > strike and float(closes[-1]) > entry
            move_pts = float(closes[-1]) - entry

        if (
            max_excursion <= cfg.absorption_max_move_pts
            and oi_pressure >= cfg.absorption_min_oi_chg
        ):
            behaviour = "absorption"
            outcome["future_bias"] = (
                "up" if float(event.get("put_oi_chg") or 0) > float(event.get("call_oi_chg") or 0) else "down"
            )
        elif touched or abs(entry - strike) <= cfg.approach_distance_pts:
            behaviour = "rejection"
            # reversal distance
            if approach_side == "below":
                move_pts = float(np.min(lows) - entry)  # adverse for long attempt
                # actual reversal down from wall
                peak = float(np.max(highs[: min(10, len(highs))]))
                move_pts = float(closes[-1] - peak)
            else:
                trough = float(np.min(lows[: min(10, len(lows))]))
                move_pts = float(closes[-1] - trough)

    # Price action around event bar
    cur = window.iloc[0]
    prev = spot.iloc[idx - 1] if idx > 0 else None
    nxt = spot.iloc[idx + 1] if idx + 1 < len(spot) else None
    pa = _candle_features(cur)
    pa.update(_pattern_flags(prev, cur, nxt))
    if nxt is not None:
        pa["next_body"] = abs(float(nxt["close"]) - float(nxt["open"]))
        pa["next_bullish"] = float(nxt["close"]) > float(nxt["open"])

    pattern_id = event.get("pattern_id") or f"OIW-{uuid.uuid4().hex[:12]}"
    features = {
        "distance": float(event.get("distance") or 0),
        "trend": event.get("trend"),
        "volume": float(event.get("volume") or 0),
        "call_oi": float(event.get("call_oi") or 0),
        "put_oi": float(event.get("put_oi") or 0),
        "call_oi_chg": float(event.get("call_oi_chg") or 0),
        "put_oi_chg": float(event.get("put_oi_chg") or 0),
        "vwap_dist": float(event.get("vwap_dist") or 0),
        "atm_premium": float(event.get("atm_premium") or 0),
        "atm_straddle": float(event.get("atm_straddle") or 0),
        "dte": event.get("dte"),
        "atr": float(event.get("atr") or 0),
        "momentum": float(event.get("momentum") or 0),
        "time": event.get("time"),
        **{f"pa_{k}": v for k, v in pa.items()},
    }

    return {
        **event,
        "pattern_id": pattern_id,
        "behaviour": behaviour,
        "confirmation_pts": confirmation_pts,
        "mfe": mfe,
        "mae": mae,
        "move_pts": float(move_pts),
        "duration_bars": int(duration),
        "features_json": features,
        "outcome_json": outcome,
    }


def approach_side_tol(cfg: EngineConfig) -> float:
    return cfg.approach_distance_pts


def classify_all(
    events: list[dict[str, Any]],
    spot: pd.DataFrame,
    cfg: EngineConfig,
    confirmation_pts: int | None = None,
) -> list[dict[str, Any]]:
    conf = confirmation_pts if confirmation_pts is not None else cfg.confirmation_grid[2]
    out = [classify_event(e, spot, cfg, conf) for e in events]
    logger.info("Classified %s events @ %s pts", len(out), conf)
    return out
