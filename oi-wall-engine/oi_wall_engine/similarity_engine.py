"""Step 10 — nearest-neighbour similarity over historical interactions."""

from __future__ import annotations

import json
import logging
import math
from typing import Any

import numpy as np

from .config import EngineConfig
from .database import Database

logger = logging.getLogger(__name__)

FEATURE_KEYS = (
    "distance",
    "trend",
    "call_oi",
    "put_oi",
    "call_oi_chg",
    "put_oi_chg",
    "vwap_dist",
    "atm_straddle",
    "dte",
    "atr",
    "momentum",
    "tod_sin",
    "tod_cos",
)


def _parse_features(row: dict[str, Any]) -> dict[str, Any]:
    raw = row.get("features_json")
    if isinstance(raw, str) and raw:
        try:
            return json.loads(raw)
        except json.JSONDecodeError:
            return {}
    if isinstance(raw, dict):
        return raw
    return {}


def _tod_sincos(time_str: str | None) -> tuple[float, float]:
    if not time_str:
        return 0.0, 1.0
    try:
        parts = time_str.split(":")
        minutes = int(parts[0]) * 60 + int(parts[1])
        # NSE session ~ 9:15–15:30 → 375 minutes
        ang = 2 * math.pi * (minutes - 9 * 60 - 15) / 375.0
        return math.sin(ang), math.cos(ang)
    except Exception:
        return 0.0, 1.0


def _trend_code(t: str | None) -> float:
    return {"up": 1.0, "down": -1.0, "flat": 0.0}.get((t or "flat").lower(), 0.0)


def vectorize(event: dict[str, Any], means: dict[str, float], stds: dict[str, float]) -> np.ndarray:
    feats = _parse_features(event)
    tod_sin, tod_cos = _tod_sincos(event.get("time") or feats.get("time"))

    raw = {
        "distance": float(event.get("distance") or feats.get("distance") or 0),
        "trend": _trend_code(event.get("trend") or feats.get("trend")),
        "call_oi": float(event.get("call_oi") or feats.get("call_oi") or 0),
        "put_oi": float(event.get("put_oi") or feats.get("put_oi") or 0),
        "call_oi_chg": float(event.get("call_oi_chg") or feats.get("call_oi_chg") or 0),
        "put_oi_chg": float(event.get("put_oi_chg") or feats.get("put_oi_chg") or 0),
        "vwap_dist": float(event.get("vwap_dist") or feats.get("vwap_dist") or 0),
        "atm_straddle": float(event.get("atm_straddle") or feats.get("atm_straddle") or 0),
        "dte": float(event.get("dte") or feats.get("dte") or 0),
        "atr": float(event.get("atr") or feats.get("atr") or 0),
        "momentum": float(event.get("momentum") or feats.get("momentum") or 0),
        "tod_sin": tod_sin,
        "tod_cos": tod_cos,
    }
    vec = []
    for k in FEATURE_KEYS:
        m = means.get(k, 0.0)
        s = stds.get(k, 1.0) or 1.0
        vec.append((raw[k] - m) / s)
    return np.asarray(vec, dtype=float)


class SimilarityEngine:
    def __init__(self, cfg: EngineConfig, db: Database):
        self.cfg = cfg
        self.db = db
        self._rows: list[dict[str, Any]] = []
        self._matrix: np.ndarray | None = None
        self._means: dict[str, float] = {}
        self._stds: dict[str, float] = {}
        self._weights: np.ndarray | None = None

    def fit(self, limit: int = 20_000) -> "SimilarityEngine":
        self._rows = self.db.fetch_interactions(limit=limit)
        if not self._rows:
            self._matrix = np.zeros((0, len(FEATURE_KEYS)))
            return self

        # provisional vectors without z — compute means
        provisional = []
        for r in self._rows:
            provisional.append(vectorize(r, {}, {k: 1.0 for k in FEATURE_KEYS}))
        mat = np.vstack(provisional)
        self._means = {FEATURE_KEYS[i]: float(mat[:, i].mean()) for i in range(len(FEATURE_KEYS))}
        self._stds = {
            FEATURE_KEYS[i]: float(mat[:, i].std()) or 1.0 for i in range(len(FEATURE_KEYS))
        }
        self._matrix = np.vstack(
            [vectorize(r, self._means, self._stds) for r in self._rows]
        )
        # weight vector mapped to FEATURE_KEYS via config aliases
        wmap = {
            "distance": self.cfg.feature_weights.get("distance", 1.0),
            "trend": self.cfg.feature_weights.get("trend", 1.0),
            "call_oi": self.cfg.feature_weights.get("call_oi_z", 1.0),
            "put_oi": self.cfg.feature_weights.get("put_oi_z", 1.0),
            "call_oi_chg": self.cfg.feature_weights.get("net_oi_chg_z", 1.0),
            "put_oi_chg": self.cfg.feature_weights.get("net_oi_chg_z", 1.0),
            "vwap_dist": self.cfg.feature_weights.get("vwap_dist", 1.0),
            "atm_straddle": self.cfg.feature_weights.get("straddle_z", 1.0),
            "dte": self.cfg.feature_weights.get("dte", 1.0),
            "atr": self.cfg.feature_weights.get("atr_z", 1.0),
            "momentum": self.cfg.feature_weights.get("momentum", 1.0),
            "tod_sin": self.cfg.feature_weights.get("tod_sin", 0.5),
            "tod_cos": self.cfg.feature_weights.get("tod_cos", 0.5),
        }
        self._weights = np.asarray([wmap[k] for k in FEATURE_KEYS], dtype=float)
        logger.info("SimilarityEngine fitted on %s patterns", len(self._rows))
        return self

    def query(
        self, event: dict[str, Any], k: int | None = None, strike: int | None = None
    ) -> list[dict[str, Any]]:
        if self._matrix is None or len(self._rows) == 0:
            self.fit()
        if self._matrix is None or self._matrix.shape[0] == 0:
            return []

        k = k or self.cfg.similar_k
        q = vectorize(event, self._means, self._stds)
        w = self._weights if self._weights is not None else np.ones_like(q)
        diff = (self._matrix - q) * w
        dist = np.linalg.norm(diff, axis=1)

        order = np.argsort(dist)
        out: list[dict[str, Any]] = []
        for i in order:
            row = self._rows[int(i)]
            if strike is not None and int(row["strike"]) != int(strike):
                continue
            out.append(
                {
                    **{kk: row[kk] for kk in row.keys()},
                    "similarity_distance": float(dist[i]),
                }
            )
            if len(out) >= k:
                break
        return out

    def behaviour_probabilities(
        self, neighbors: list[dict[str, Any]]
    ) -> dict[str, float]:
        if not neighbors:
            return {
                "rejection": 0.0,
                "breakout": 0.0,
                "retest": 0.0,
                "fakeout": 0.0,
                "absorption": 0.0,
            }
        # Inverse-distance weighted
        weights = []
        labels = []
        for n in neighbors:
            d = max(float(n.get("similarity_distance") or 1e-6), 1e-6)
            weights.append(1.0 / d)
            labels.append(n.get("behaviour") or "unknown")
        wsum = sum(weights) or 1.0
        probs = {
            "rejection": 0.0,
            "breakout": 0.0,
            "retest": 0.0,
            "fakeout": 0.0,
            "absorption": 0.0,
        }
        for w, lab in zip(weights, labels):
            if lab in probs:
                probs[lab] += w / wsum
        return probs
