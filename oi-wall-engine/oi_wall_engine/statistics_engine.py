"""Step 4 + 8 — threshold discovery and aggregate statistics."""

from __future__ import annotations

import logging
from collections import Counter, defaultdict
from typing import Any

import numpy as np
import pandas as pd

from .config import EngineConfig
from .database import Database
from .price_action_classifier import classify_all

logger = logging.getLogger(__name__)


def compute_behaviour_stats(events: list[dict[str, Any]]) -> dict[str, Any]:
    if not events:
        return {"n": 0, "by_behaviour": {}}

    behaviours = [e.get("behaviour") or "unknown" for e in events]
    counts = Counter(behaviours)
    n = len(events)
    by: dict[str, Any] = {}
    for b, c in counts.items():
        subset = [e for e in events if e.get("behaviour") == b]
        moves = [float(e.get("move_pts") or 0) for e in subset]
        mfes = [float(e.get("mfe") or 0) for e in subset]
        maes = [float(e.get("mae") or 0) for e in subset]
        durs = [float(e.get("duration_bars") or 0) for e in subset]
        by[b] = {
            "n": c,
            "rate": c / n,
            "avg_move": float(np.mean(moves)) if moves else 0.0,
            "median_move": float(np.median(moves)) if moves else 0.0,
            "std_move": float(np.std(moves)) if moves else 0.0,
            "avg_mfe": float(np.mean(mfes)) if mfes else 0.0,
            "avg_mae": float(np.mean(maes)) if maes else 0.0,
            "max_move": float(np.max(np.abs(moves))) if moves else 0.0,
            "avg_duration": float(np.mean(durs)) if durs else 0.0,
            "median_duration": float(np.median(durs)) if durs else 0.0,
        }
    return {
        "n": n,
        "breakout_pct": by.get("breakout", {}).get("rate", 0) * 100,
        "rejection_pct": by.get("rejection", {}).get("rate", 0) * 100,
        "retest_pct": by.get("retest", {}).get("rate", 0) * 100,
        "fakeout_pct": by.get("fakeout", {}).get("rate", 0) * 100,
        "absorption_pct": by.get("absorption", {}).get("rate", 0) * 100,
        "by_behaviour": by,
    }


def discover_thresholds(
    events: list[dict[str, Any]],
    spot: pd.DataFrame,
    cfg: EngineConfig,
    db: Database | None = None,
) -> list[dict[str, Any]]:
    """
    Re-classify with each confirmation distance; score success rates.
    Best thresholds stored in threshold_study.
    """
    results: list[dict[str, Any]] = []
    for conf in cfg.confirmation_grid:
        classified = classify_all(events, spot, cfg, confirmation_pts=conf)
        stats = compute_behaviour_stats(classified)
        for behaviour, meta in stats.get("by_behaviour", {}).items():
            # Success heuristic: higher |avg_move| and rate for that class
            row = {
                "behaviour": behaviour,
                "confirmation_pts": int(conf),
                "sample_n": int(meta["n"]),
                "success_rate": float(meta["rate"]),
                "avg_move": float(meta["avg_move"]),
                "avg_mfe": float(meta["avg_mfe"]),
                "avg_mae": float(meta["avg_mae"]),
                "avg_duration": float(meta["avg_duration"]),
            }
            results.append(row)
            if db is not None:
                db.upsert_threshold(row)
        logger.info("Threshold study @ %s pts — n=%s", conf, stats["n"])

    best = pick_best_thresholds(results)
    logger.info("Best thresholds: %s", best)
    return results


def pick_best_thresholds(rows: list[dict[str, Any]]) -> dict[str, int]:
    """Pick confirmation pts maximizing |avg_move| * sample-weighted rate per behaviour."""
    by_b: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        by_b[r["behaviour"]].append(r)

    best: dict[str, int] = {}
    for behaviour, items in by_b.items():
        scored = []
        for r in items:
            if r["sample_n"] < 3:
                continue
            score = abs(float(r["avg_move"])) * float(r["success_rate"]) * np.log1p(
                r["sample_n"]
            )
            scored.append((score, int(r["confirmation_pts"])))
        if scored:
            scored.sort(reverse=True)
            best[behaviour] = scored[0][1]
    return best


def persist_strike_stats(db: Database, events: list[dict[str, Any]]) -> None:
    stats = compute_behaviour_stats(events)
    n = stats["n"] or 1
    # Also per-strike
    by_strike: dict[int, list[dict[str, Any]]] = defaultdict(list)
    for e in events:
        by_strike[int(e["strike"])].append(e)
    for strike, subset in by_strike.items():
        s = compute_behaviour_stats(subset)
        for behaviour, meta in s.get("by_behaviour", {}).items():
            db.upsert_pattern_stat(
                {
                    "strike": strike,
                    "behaviour": behaviour,
                    "n": meta["n"],
                    "rate": meta["rate"],
                    "avg_move": meta["avg_move"],
                    "avg_mfe": meta["avg_mfe"],
                    "avg_mae": meta["avg_mae"],
                    "avg_duration": meta["avg_duration"],
                    "std_move": meta["std_move"],
                }
            )
    # Global (strike=0 sentinel)
    for behaviour, meta in stats.get("by_behaviour", {}).items():
        db.upsert_pattern_stat(
            {
                "strike": 0,
                "behaviour": behaviour,
                "n": meta["n"],
                "rate": meta["rate"],
                "avg_move": meta["avg_move"],
                "avg_mfe": meta["avg_mfe"],
                "avg_mae": meta["avg_mae"],
                "avg_duration": meta["avg_duration"],
                "std_move": meta["std_move"],
            }
        )
    logger.info("Persisted strike stats for %s events", n)
