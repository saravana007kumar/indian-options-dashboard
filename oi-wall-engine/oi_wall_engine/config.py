"""Configurable thresholds — nothing hardcoded in analysis logic."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _env_float(key: str, default: float) -> float:
    raw = os.getenv(key)
    return float(raw) if raw not in (None, "") else default


def _env_int(key: str, default: int) -> int:
    raw = os.getenv(key)
    return int(raw) if raw not in (None, "") else default


@dataclass
class EngineConfig:
    """All tunables for the OI Wall Intelligence Engine."""

    # Paths
    data_dir: Path = field(
        default_factory=lambda: Path(__file__).resolve().parent.parent / "data"
    )
    db_path: Path | None = None

    # Index / strike grid
    symbol: str = "NIFTY"
    strike_step: int = 50
    approach_distance_pts: float = 25.0  # spot within this of wall → interaction

    # Confirmation distances to discover (pts)
    confirmation_grid: tuple[int, ...] = (
        5, 10, 15, 20, 25, 30, 40, 50, 60, 80, 100
    )

    # Classification look-ahead (minutes of 1m bars)
    look_ahead_bars: int = 60
    absorption_max_move_pts: float = 15.0
    absorption_min_oi_chg: float = 50_000
    retest_max_bars: int = 30
    fakeout_reversal_bars: int = 20

    # Similarity
    similar_k: int = 50
    feature_weights: dict[str, float] = field(
        default_factory=lambda: {
            "distance": 1.0,
            "trend": 1.2,
            "call_oi_z": 1.0,
            "put_oi_z": 1.0,
            "net_oi_chg_z": 1.3,
            "vwap_dist": 0.8,
            "straddle_z": 1.0,
            "tod_sin": 0.5,
            "tod_cos": 0.5,
            "dte": 0.7,
            "atr_z": 0.9,
            "momentum": 1.1,
        }
    )

    # Kite
    kite_api_key: str = field(default_factory=lambda: os.getenv("KITE_API_KEY", ""))
    kite_access_token: str = field(
        default_factory=lambda: os.getenv("KITE_ACCESS_TOKEN", "")
    )
    kite_request_pause_s: float = 0.35
    historical_chunk_days: int = 30

    # API
    api_host: str = "127.0.0.1"
    api_port: int = 8100
    log_level: str = "INFO"

    def __post_init__(self) -> None:
        self.data_dir = Path(self.data_dir)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        if self.db_path is None:
            self.db_path = self.data_dir / "oi_wall_intelligence.db"
        self.strike_step = _env_int("OI_WALL_STRIKE_STEP", self.strike_step)
        self.approach_distance_pts = _env_float(
            "OI_WALL_APPROACH_PTS", self.approach_distance_pts
        )


def load_config(**overrides) -> EngineConfig:
    cfg = EngineConfig()
    for k, v in overrides.items():
        if hasattr(cfg, k):
            setattr(cfg, k, v)
    cfg.__post_init__()
    return cfg
