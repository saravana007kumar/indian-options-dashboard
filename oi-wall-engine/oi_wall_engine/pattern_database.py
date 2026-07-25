"""Step 9 — pattern database helpers."""

from __future__ import annotations

import logging
from typing import Any

from .database import Database
from .oi_analyzer import enrich_event_oi

logger = logging.getLogger(__name__)


def store_patterns(db: Database, events: list[dict[str, Any]]) -> int:
    n = 0
    for e in events:
        enriched = enrich_event_oi(e)
        # fold oi fields into features
        feats = dict(enriched.get("features_json") or {})
        for k in (
            "regime",
            "oi_bias",
            "net_oi",
            "net_oi_chg",
            "pcr_oi",
            "call_writing",
            "put_writing",
        ):
            if k in enriched:
                feats[k] = enriched[k]
        enriched["features_json"] = feats
        db.insert_interaction(enriched)
        n += 1
    logger.info("Stored %s patterns", n)
    return n


def load_pattern_vectors(db: Database, limit: int = 20_000) -> list[dict[str, Any]]:
    return db.fetch_interactions(limit=limit)
