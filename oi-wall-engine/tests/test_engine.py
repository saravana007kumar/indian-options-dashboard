"""Unit tests for OI Wall Intelligence Engine (no Kite required)."""

from __future__ import annotations

from datetime import datetime, timedelta
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from oi_wall_engine.config import load_config
from oi_wall_engine.database import Database
from oi_wall_engine.interaction_detector import detect_interactions
from oi_wall_engine.oi_analyzer import classify_oi_flow
from oi_wall_engine.oi_wall_detector import atm_strike, build_wall_rows_from_chain
from oi_wall_engine.pipeline import run_historical_pipeline
from oi_wall_engine.price_action_classifier import classify_event, classify_all
from oi_wall_engine.reasoning_engine import build_reasoning, oi_wall_strength
from oi_wall_engine.similarity_engine import SimilarityEngine
from oi_wall_engine.statistics_engine import compute_behaviour_stats, pick_best_thresholds
from oi_wall_engine.timeutil import ensure_ts_column, parse_ts


def _synth_spot(n: int = 120, start: float = 24500.0) -> pd.DataFrame:
    """Synthetic 1m path that approaches and rejects 24600 then breaks 24550."""
    ts0 = datetime(2024, 1, 2, 9, 15)
    rows = []
    px = start
    for i in range(n):
        if i < 40:
            px += 2.5
        elif i < 55:
            px -= 4.0
        elif i < 80:
            px += 1.0
        else:
            px -= 3.0
        noise = np.sin(i / 7) * 2
        c = px + noise
        o = c - 1
        h = max(o, c) + 3
        l = min(o, c) - 3
        rows.append(
            {
                "ts": (ts0 + timedelta(minutes=i)).isoformat(),
                "open": o,
                "high": h,
                "low": l,
                "close": c,
                "volume": 1000 + i * 10,
            }
        )
    return ensure_ts_column(pd.DataFrame(rows))


def _synth_chain(spot: pd.DataFrame) -> pd.DataFrame:
    strikes = list(range(24400, 24800, 50))
    rows = []
    for _, s in spot.iterrows():
        ts = parse_ts(s["ts"]).isoformat()
        for k in strikes:
            base = 1_000_000 / (1 + abs(k - s["close"]) / 50)
            rows.append(
                {
                    "ts": ts,
                    "strike": k,
                    "expiry": "2024-01-25",
                    "call_oi": base * (1.2 if k >= s["close"] else 0.8),
                    "put_oi": base * (1.2 if k <= s["close"] else 0.8),
                    "volume": 500,
                }
            )
    return ensure_ts_column(pd.DataFrame(rows))


@pytest.fixture
def cfg(tmp_path: Path):
    return load_config(data_dir=tmp_path, db_path=tmp_path / "test.db", approach_distance_pts=30)


def test_atm_strike():
    assert atm_strike(24523, 50) == 24500
    assert atm_strike(24526, 50) == 24550


def test_build_wall_rows(cfg):
    spot = _synth_spot(30)
    chain = _synth_chain(spot)
    rows = build_wall_rows_from_chain(chain, spot, cfg)
    assert len(rows) > 0
    assert all("strike" in r and "call_oi" in r for r in rows)
    strikes = {r["strike"] for r in rows}
    assert 24500 in strikes
    assert 24600 in strikes


def test_detect_and_classify(cfg):
    spot = _synth_spot(100)
    chain = _synth_chain(spot)
    walls = pd.DataFrame(build_wall_rows_from_chain(chain, spot, cfg))
    events = detect_interactions(spot, walls, cfg)
    assert len(events) > 0
    classified = classify_all(events[:5], spot, cfg, confirmation_pts=15)
    assert all("behaviour" in e for e in classified)
    assert all(
        e["behaviour"]
        in ("rejection", "breakout", "retest", "fakeout", "absorption", "unknown")
        for e in classified
    )


def test_oi_flow():
    f = classify_oi_flow(10_000, -5_000)
    assert f["call_writing"] is True
    assert f["put_covering"] is True
    assert f["oi_bias"] == "bearish"


def test_pipeline_and_similarity(cfg):
    spot = _synth_spot(100)
    chain = _synth_chain(spot)
    summary = run_historical_pipeline(spot, chain, cfg=cfg, run_threshold_search=False)
    assert summary["stored_patterns"] > 0
    db = Database(cfg)
    sim = SimilarityEngine(cfg, db).fit()
    probe = {
        "strike": 24600,
        "spot": 24590,
        "distance": -10,
        "trend": "up",
        "volume": 2000,
        "call_oi": 800000,
        "put_oi": 600000,
        "call_oi_chg": 20000,
        "put_oi_chg": -10000,
        "vwap_dist": 5,
        "atm_straddle": 120,
        "dte": 5,
        "atr": 25,
        "momentum": 8,
        "time": "10:30:00",
    }
    neighbors = sim.query(probe, k=10)
    assert len(neighbors) > 0
    probs = sim.behaviour_probabilities(neighbors)
    assert sum(probs.values()) > 0
    strength = oi_wall_strength(probe, neighbors)
    assert 0 <= strength["score"] <= 1
    reason = build_reasoning(probe, probs, neighbors, strength)
    assert "narrative" in reason
    assert reason["match_count"] == len(neighbors)


def test_stats_and_best_thresholds():
    events = [
        {"behaviour": "breakout", "move_pts": 40, "mfe": 50, "mae": 10, "duration_bars": 5},
        {"behaviour": "breakout", "move_pts": 30, "mfe": 40, "mae": 8, "duration_bars": 6},
        {"behaviour": "rejection", "move_pts": -20, "mfe": 5, "mae": 25, "duration_bars": 8},
    ]
    stats = compute_behaviour_stats(events)
    assert stats["n"] == 3
    assert stats["breakout_pct"] > 50
    rows = [
        {
            "behaviour": "breakout",
            "confirmation_pts": 10,
            "sample_n": 20,
            "success_rate": 0.4,
            "avg_move": 15,
            "avg_mfe": 20,
            "avg_mae": 5,
            "avg_duration": 5,
        },
        {
            "behaviour": "breakout",
            "confirmation_pts": 25,
            "sample_n": 20,
            "success_rate": 0.5,
            "avg_move": 30,
            "avg_mfe": 40,
            "avg_mae": 8,
            "avg_duration": 6,
        },
    ]
    best = pick_best_thresholds(rows)
    assert best["breakout"] == 25


def test_classify_single_event_structure(cfg):
    spot = _synth_spot(80)
    event = {
        "ts": str(spot.iloc[40]["ts"]),
        "strike": 24600,
        "spot": float(spot.iloc[40]["close"]),
        "distance": float(spot.iloc[40]["close"]) - 24600,
        "trend": "up",
        "volume": 1000,
        "call_oi": 1e6,
        "put_oi": 8e5,
        "call_oi_chg": 5e4,
        "put_oi_chg": -2e4,
        "bar_index": 40,
        "atr": 20,
        "momentum": 5,
    }
    out = classify_event(event, spot, cfg, confirmation_pts=20)
    assert "pattern_id" in out
    assert "features_json" in out
    assert "mfe" in out
