"""Step 12 — FastAPI live analysis surface.

Analysis engine is broker-agnostic: POST a snapshot (or rely on DB history)
and get probabilities / reasoning. WebSocket adapters can feed the same shapes later.
"""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from .config import load_config
from .database import Database
from .pipeline import configure_logging
from .reasoning_engine import build_reasoning, oi_wall_strength
from .similarity_engine import SimilarityEngine
from .statistics_engine import compute_behaviour_stats, pick_best_thresholds

logger = logging.getLogger(__name__)

cfg = load_config()
configure_logging(cfg.log_level)
db = Database(cfg)
sim = SimilarityEngine(cfg, db)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    try:
        sim.fit()
    except Exception:
        logger.exception("Similarity fit on startup failed (empty DB is OK)")
    yield


app = FastAPI(
    title="OI Wall Intelligence Engine",
    version="0.1.0",
    description="Historical OI-wall behaviour analysis — not a trading strategy.",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class SnapshotEvent(BaseModel):
    strike: int
    spot: float
    distance: float | None = None
    trend: str = "flat"
    prev_trend: str = "flat"
    volume: float = 0
    vwap_dist: float = 0
    atm_premium: float | None = None
    atm_straddle: float | None = None
    call_oi: float = 0
    put_oi: float = 0
    call_oi_chg: float = 0
    put_oi_chg: float = 0
    dte: int | None = None
    atr: float = 0
    momentum: float = 0
    time: str | None = None
    date: str | None = None


def _event_dict(body: SnapshotEvent) -> dict[str, Any]:
    d = body.model_dump()
    if d.get("distance") is None:
        d["distance"] = float(body.spot) - float(body.strike)
    return d


def _analyze(event: dict[str, Any], k: int | None = None) -> dict[str, Any]:
    if sim._matrix is None or (sim._matrix is not None and sim._matrix.shape[0] == 0):
        sim.fit()
    neighbors = sim.query(event, k=k, strike=None)
    # Prefer same strike if enough neighbours
    same = [n for n in neighbors if int(n.get("strike") or 0) == int(event["strike"])]
    use = same if len(same) >= max(5, (k or cfg.similar_k) // 5) else neighbors
    probs = sim.behaviour_probabilities(use)
    strength = oi_wall_strength(event, use)
    reasoning = build_reasoning(event, probs, use, wall_strength=strength)
    return {
        "event": event,
        "probabilities": probs,
        "wall_strength": strength,
        "similar_events": use[:20],
        "reasoning": reasoning,
        "match_count": len(use),
    }


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "ok": True,
        "patterns": db.count_interactions(),
        "db": str(cfg.db_path),
    }


@app.post("/current-analysis")
def current_analysis(body: SnapshotEvent, k: int = Query(default=50, ge=5, le=500)):
    return _analyze(_event_dict(body), k=k)


@app.post("/rejection-probability")
def rejection_probability(body: SnapshotEvent):
    out = _analyze(_event_dict(body))
    return {
        "rejection_probability": out["probabilities"].get("rejection", 0),
        "probabilities": out["probabilities"],
        "reasoning": out["reasoning"]["narrative"],
    }


@app.post("/breakout-probability")
def breakout_probability(body: SnapshotEvent):
    out = _analyze(_event_dict(body))
    return {
        "breakout_probability": out["probabilities"].get("breakout", 0),
        "probabilities": out["probabilities"],
        "reasoning": out["reasoning"]["narrative"],
    }


@app.post("/retest-probability")
def retest_probability(body: SnapshotEvent):
    out = _analyze(_event_dict(body))
    return {
        "retest_probability": out["probabilities"].get("retest", 0),
        "probabilities": out["probabilities"],
        "reasoning": out["reasoning"]["narrative"],
    }


@app.post("/fakeout-probability")
def fakeout_probability(body: SnapshotEvent):
    out = _analyze(_event_dict(body))
    return {
        "fakeout_probability": out["probabilities"].get("fakeout", 0),
        "probabilities": out["probabilities"],
        "reasoning": out["reasoning"]["narrative"],
    }


@app.post("/oi-wall-strength")
def wall_strength_endpoint(body: SnapshotEvent):
    out = _analyze(_event_dict(body))
    return out["wall_strength"]


@app.post("/similar-events")
def similar_events(body: SnapshotEvent, k: int = Query(default=20, ge=1, le=200)):
    out = _analyze(_event_dict(body), k=k)
    return {"similar_events": out["similar_events"], "match_count": out["match_count"]}


@app.post("/reasoning")
def reasoning_endpoint(body: SnapshotEvent):
    out = _analyze(_event_dict(body))
    return out["reasoning"]


@app.get("/stats")
def stats(strike: int | None = None):
    rows = db.fetch_interactions(strike=strike, limit=50_000)
    return compute_behaviour_stats(rows)


@app.get("/thresholds")
def thresholds(behaviour: str | None = None):
    rows = db.fetch_thresholds(behaviour=behaviour)
    best = pick_best_thresholds(rows) if rows else {}
    return {"rows": rows, "best": best}


@app.post("/reload-similarity")
def reload_similarity():
    sim.fit()
    return {"ok": True, "n": len(sim._rows)}


def main() -> None:
    import uvicorn

    uvicorn.run(
        "oi_wall_engine.api:app",
        host=cfg.api_host,
        port=cfg.api_port,
        reload=False,
    )


if __name__ == "__main__":
    main()
