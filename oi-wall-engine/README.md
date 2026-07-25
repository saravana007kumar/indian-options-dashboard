"""
OI Wall Intelligence Engine
===========================

Historical market-behaviour analysis around every 50-point Nifty OI wall.
Not a trading strategy — probability reasoning from past interactions.

Quick start
-----------

```bash
cd oi-wall-engine
python -m venv .venv
.venv\\Scripts\\activate   # Windows
pip install -r requirements.txt

# Run API (empty DB until you ingest history)
python -m oi_wall_engine.api
# → http://127.0.0.1:8100/docs
```

Ingest offline data (DataFrames)
--------------------------------

```python
from oi_wall_engine.config import load_config
from oi_wall_engine.pipeline import run_historical_pipeline, configure_logging

configure_logging()
cfg = load_config()
summary = run_historical_pipeline(spot_df, chain_df, cfg=cfg)
print(summary)
```

Expected `spot_df` columns: `ts, open, high, low, close, volume`  
Expected `chain_df` columns: `ts, strike, expiry, call_oi, put_oi, volume`
(optional `call_oi_chg`, `put_oi_chg`)

Kite historical
---------------

Set `KITE_API_KEY` and `KITE_ACCESS_TOKEN`, then use `KiteHistoricalFetcher`
in `fetcher.py` to pull multi-year 1-minute data in chunks.

Live WebSocket later
--------------------

Implement the same DataFrame / snapshot shapes as `MarketDataSource` /
`SnapshotEvent` — the classifiers, similarity, and reasoning layers stay unchanged.

Env tunables
------------

- `OI_WALL_STRIKE_STEP` (default 50)
- `OI_WALL_APPROACH_PTS` (default 25)
"""
