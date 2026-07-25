"""SQLite persistence for walls, interactions, patterns, threshold studies."""

from __future__ import annotations

import json
import logging
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from .config import EngineConfig

logger = logging.getLogger(__name__)

SCHEMA = """
CREATE TABLE IF NOT EXISTS oi_wall_minute (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    time TEXT NOT NULL,
    ts TEXT NOT NULL,
    strike INTEGER NOT NULL,
    call_oi REAL,
    put_oi REAL,
    call_oi_chg REAL,
    put_oi_chg REAL,
    volume REAL,
    expiry TEXT,
    atm_strike INTEGER,
    dist_from_atm INTEGER,
    UNIQUE(ts, strike, expiry)
);

CREATE TABLE IF NOT EXISTS interaction_event (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    pattern_id TEXT UNIQUE,
    date TEXT NOT NULL,
    time TEXT NOT NULL,
    ts TEXT NOT NULL,
    strike INTEGER NOT NULL,
    spot REAL NOT NULL,
    distance REAL,
    trend TEXT,
    prev_trend TEXT,
    volume REAL,
    vwap_dist REAL,
    atm_premium REAL,
    atm_straddle REAL,
    call_oi REAL,
    put_oi REAL,
    call_oi_chg REAL,
    put_oi_chg REAL,
    dte INTEGER,
    atr REAL,
    momentum REAL,
    behaviour TEXT,
    confirmation_pts INTEGER,
    mfe REAL,
    mae REAL,
    move_pts REAL,
    duration_bars INTEGER,
    features_json TEXT,
    outcome_json TEXT
);

CREATE TABLE IF NOT EXISTS threshold_study (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    behaviour TEXT NOT NULL,
    confirmation_pts INTEGER NOT NULL,
    sample_n INTEGER,
    success_rate REAL,
    avg_move REAL,
    avg_mfe REAL,
    avg_mae REAL,
    avg_duration REAL,
    UNIQUE(behaviour, confirmation_pts)
);

CREATE TABLE IF NOT EXISTS pattern_stats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    strike INTEGER,
    behaviour TEXT,
    n INTEGER,
    rate REAL,
    avg_move REAL,
    avg_mfe REAL,
    avg_mae REAL,
    avg_duration REAL,
    std_move REAL,
    UNIQUE(strike, behaviour)
);

CREATE INDEX IF NOT EXISTS idx_wall_ts ON oi_wall_minute(ts);
CREATE INDEX IF NOT EXISTS idx_wall_strike ON oi_wall_minute(strike);
CREATE INDEX IF NOT EXISTS idx_evt_strike ON interaction_event(strike);
CREATE INDEX IF NOT EXISTS idx_evt_behaviour ON interaction_event(behaviour);
CREATE INDEX IF NOT EXISTS idx_evt_ts ON interaction_event(ts);
"""


class Database:
    def __init__(self, cfg: EngineConfig):
        self.path = Path(cfg.db_path)  # type: ignore[arg-type]
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._init()

    def _init(self) -> None:
        with self.connect() as conn:
            conn.executescript(SCHEMA)
        logger.info("Database ready at %s", self.path)

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA synchronous=NORMAL")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def upsert_wall_rows(self, rows: list[dict[str, Any]]) -> int:
        if not rows:
            return 0
        sql = """
        INSERT OR REPLACE INTO oi_wall_minute
        (date, time, ts, strike, call_oi, put_oi, call_oi_chg, put_oi_chg,
         volume, expiry, atm_strike, dist_from_atm)
        VALUES
        (:date, :time, :ts, :strike, :call_oi, :put_oi, :call_oi_chg, :put_oi_chg,
         :volume, :expiry, :atm_strike, :dist_from_atm)
        """
        with self.connect() as conn:
            conn.executemany(sql, rows)
        return len(rows)

    def insert_interaction(self, row: dict[str, Any]) -> None:
        cols = [
            "pattern_id", "date", "time", "ts", "strike", "spot", "distance",
            "trend", "prev_trend", "volume", "vwap_dist", "atm_premium",
            "atm_straddle", "call_oi", "put_oi", "call_oi_chg", "put_oi_chg",
            "dte", "atr", "momentum", "behaviour", "confirmation_pts",
            "mfe", "mae", "move_pts", "duration_bars", "features_json",
            "outcome_json",
        ]
        placeholders = ", ".join(f":{c}" for c in cols)
        sql = f"""
        INSERT OR REPLACE INTO interaction_event ({", ".join(cols)})
        VALUES ({placeholders})
        """
        payload = {c: row.get(c) for c in cols}
        if isinstance(payload.get("features_json"), dict):
            payload["features_json"] = json.dumps(payload["features_json"])
        if isinstance(payload.get("outcome_json"), dict):
            payload["outcome_json"] = json.dumps(payload["outcome_json"])
        with self.connect() as conn:
            conn.execute(sql, payload)

    def upsert_threshold(self, row: dict[str, Any]) -> None:
        sql = """
        INSERT OR REPLACE INTO threshold_study
        (behaviour, confirmation_pts, sample_n, success_rate, avg_move,
         avg_mfe, avg_mae, avg_duration)
        VALUES
        (:behaviour, :confirmation_pts, :sample_n, :success_rate, :avg_move,
         :avg_mfe, :avg_mae, :avg_duration)
        """
        with self.connect() as conn:
            conn.execute(sql, row)

    def upsert_pattern_stat(self, row: dict[str, Any]) -> None:
        sql = """
        INSERT OR REPLACE INTO pattern_stats
        (strike, behaviour, n, rate, avg_move, avg_mfe, avg_mae, avg_duration, std_move)
        VALUES
        (:strike, :behaviour, :n, :rate, :avg_move, :avg_mfe, :avg_mae, :avg_duration, :std_move)
        """
        with self.connect() as conn:
            conn.execute(sql, row)

    def fetch_interactions(
        self,
        strike: int | None = None,
        behaviour: str | None = None,
        limit: int = 5000,
    ) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if strike is not None:
            clauses.append("strike = ?")
            params.append(strike)
        if behaviour:
            clauses.append("behaviour = ?")
            params.append(behaviour)
        where = ("WHERE " + " AND ".join(clauses)) if clauses else ""
        sql = f"SELECT * FROM interaction_event {where} ORDER BY ts DESC LIMIT ?"
        params.append(limit)
        with self.connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        return [dict(r) for r in rows]

    def fetch_thresholds(self, behaviour: str | None = None) -> list[dict[str, Any]]:
        with self.connect() as conn:
            if behaviour:
                rows = conn.execute(
                    "SELECT * FROM threshold_study WHERE behaviour = ? ORDER BY confirmation_pts",
                    (behaviour,),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM threshold_study ORDER BY behaviour, confirmation_pts"
                ).fetchall()
        return [dict(r) for r in rows]

    def count_interactions(self, strike: int | None = None) -> int:
        with self.connect() as conn:
            if strike is None:
                row = conn.execute("SELECT COUNT(*) AS n FROM interaction_event").fetchone()
            else:
                row = conn.execute(
                    "SELECT COUNT(*) AS n FROM interaction_event WHERE strike = ?",
                    (strike,),
                ).fetchone()
        return int(row["n"] if row else 0)
