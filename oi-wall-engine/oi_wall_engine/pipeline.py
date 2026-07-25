"""End-to-end offline pipeline: walls → interactions → classify → stats → patterns."""

from __future__ import annotations

import logging
from typing import Any

import pandas as pd

from .config import EngineConfig, load_config
from .database import Database
from .interaction_detector import detect_interactions
from .oi_wall_detector import build_wall_rows_from_chain, persist_walls
from .pattern_database import store_patterns
from .price_action_classifier import classify_all
from .statistics_engine import discover_thresholds, persist_strike_stats

logger = logging.getLogger(__name__)


def run_historical_pipeline(
    spot: pd.DataFrame,
    chain: pd.DataFrame,
    cfg: EngineConfig | None = None,
    premium: pd.DataFrame | None = None,
    run_threshold_search: bool = True,
) -> dict[str, Any]:
    """
    Analyze historical spot + option chain and persist patterns.

    Returns summary dict with counts and behaviour stats.
    """
    cfg = cfg or load_config()
    db = Database(cfg)

    wall_rows = build_wall_rows_from_chain(chain, spot, cfg)
    persist_walls(db, wall_rows)

    walls_df = pd.DataFrame(wall_rows)
    events = detect_interactions(spot, walls_df, cfg, premium=premium)
    # Use mid-grid confirmation as default label before threshold discovery
    default_conf = cfg.confirmation_grid[len(cfg.confirmation_grid) // 2]
    classified = classify_all(events, spot, cfg, confirmation_pts=default_conf)

    threshold_rows: list[dict[str, Any]] = []
    if run_threshold_search and events:
        threshold_rows = discover_thresholds(events, spot, cfg, db=db)

    store_patterns(db, classified)
    persist_strike_stats(db, classified)

    from .statistics_engine import compute_behaviour_stats

    stats = compute_behaviour_stats(classified)
    return {
        "wall_rows": len(wall_rows),
        "interactions": len(events),
        "stored_patterns": len(classified),
        "stats": stats,
        "threshold_rows": len(threshold_rows),
        "db_path": str(cfg.db_path),
    }


def configure_logging(level: str = "INFO") -> None:
    logging.basicConfig(
        level=getattr(logging, level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
    )
