/** Build live OI-wall scan payloads from dashboard snapshots. */

import { daysToExpiry } from "@/lib/straddle";
import { getSymbol, type OiSymbolId } from "@/lib/symbols";

export type StrikeRow = {
  strike: number;
  callOi: number;
  putOi: number;
  callOiChg: number;
  putOiChg: number;
};

export type SnapRow = {
  timestamp: string | Date;
  niftySpot: number;
  expiry?: string | null;
  atmStrike?: number | null;
  strikes?: StrikeRow[];
};

export type WallEngineEvent = {
  strike: number;
  spot: number;
  distance: number;
  trend: "up" | "down" | "flat";
  prev_trend: "up" | "down" | "flat";
  volume: number;
  vwap_dist: number;
  atm_premium: number | null;
  atm_straddle: number | null;
  call_oi: number;
  put_oi: number;
  call_oi_chg: number;
  put_oi_chg: number;
  dte: number;
  atr: number;
  momentum: number;
  time: string;
  date: string;
  wall_type: "nearby" | "call_max" | "put_max" | "atm";
  total_oi: number;
};

function trendOf(spots: number[], lookback = 8): "up" | "down" | "flat" {
  if (spots.length < 2) return "flat";
  const slice = spots.slice(-lookback);
  const delta = slice[slice.length - 1] - slice[0];
  if (delta > 5) return "up";
  if (delta < -5) return "down";
  return "flat";
}

function atrProxy(spots: number[], period = 14): number {
  if (spots.length < 2) return 0;
  const moves: number[] = [];
  const start = Math.max(1, spots.length - period);
  for (let i = start; i < spots.length; i++) {
    moves.push(Math.abs(spots[i] - spots[i - 1]));
  }
  if (!moves.length) return 0;
  return moves.reduce((a, b) => a + b, 0) / moves.length;
}

function istParts(ts: Date): { date: string; time: string } {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(ts).filter((p) => p.type !== "literal").map((p) => [p.type, p.value])
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}:${parts.second}`,
  };
}

/** All strikes within approachPts of spot, plus max CE/PE walls and ATM. */
export function selectLiveWalls(
  strikes: StrikeRow[],
  spot: number,
  strikeStep: number,
  approachPts: number
): Array<StrikeRow & { wall_type: WallEngineEvent["wall_type"] }> {
  if (!strikes.length) return [];

  const byStrike = new Map<number, StrikeRow>();
  for (const s of strikes) byStrike.set(s.strike, s);

  const picked = new Map<number, StrikeRow & { wall_type: WallEngineEvent["wall_type"] }>();

  for (const s of strikes) {
    if (Math.abs(spot - s.strike) <= approachPts) {
      picked.set(s.strike, { ...s, wall_type: "nearby" });
    }
  }

  let callMax = strikes[0];
  let putMax = strikes[0];
  for (const s of strikes) {
    if (s.callOi > callMax.callOi) callMax = s;
    if (s.putOi > putMax.putOi) putMax = s;
  }
  // Always include max OI walls if within 3× approach (scan horizon)
  const horizon = approachPts * 3;
  if (Math.abs(spot - callMax.strike) <= horizon) {
    const prev = picked.get(callMax.strike);
    picked.set(callMax.strike, {
      ...callMax,
      wall_type: prev?.wall_type === "nearby" ? "nearby" : "call_max",
    });
  }
  if (Math.abs(spot - putMax.strike) <= horizon) {
    const prev = picked.get(putMax.strike);
    picked.set(putMax.strike, {
      ...putMax,
      wall_type:
        prev?.wall_type === "nearby"
          ? "nearby"
          : prev?.wall_type === "call_max"
            ? "call_max"
            : "put_max",
    });
  }

  const atm = Math.round(spot / strikeStep) * strikeStep;
  const atmRow = byStrike.get(atm);
  if (atmRow && !picked.has(atm)) {
    picked.set(atm, { ...atmRow, wall_type: "atm" });
  }

  return [...picked.values()].sort(
    (a, b) => Math.abs(a.strike - spot) - Math.abs(b.strike - spot)
  );
}

export function buildLiveWallEvents(
  snapshots: SnapRow[],
  opts: {
    symbol?: OiSymbolId;
    approachPts?: number;
    atmStraddle?: number | null;
  } = {}
): { spot: number; expiry: string | null; events: WallEngineEvent[]; asOf: string } {
  const symbol = opts.symbol ?? "NIFTY";
  const step = getSymbol(symbol).strikeStep;
  const approachPts = opts.approachPts ?? Math.max(step, 50);

  if (!snapshots.length) {
    return { spot: 0, expiry: null, events: [], asOf: "" };
  }

  const latest = snapshots[snapshots.length - 1];
  const spot = Number(latest.niftySpot);
  const strikes = (latest.strikes || []) as StrikeRow[];
  const spots = snapshots.map((s) => Number(s.niftySpot));
  const trend = trendOf(spots);
  const prevTrend = trendOf(spots.slice(0, Math.max(0, spots.length - 5)));
  const atr = atrProxy(spots);
  const momentum =
    spots.length >= 6 ? spots[spots.length - 1] - spots[spots.length - 6] : 0;

  const ts =
    latest.timestamp instanceof Date
      ? latest.timestamp
      : new Date(String(latest.timestamp));
  const { date, time } = istParts(ts);
  const expiry = latest.expiry || null;
  const dte = expiry ? daysToExpiry(expiry, ts) : 0;

  // VWAP proxy: average spot of session
  const vwap = spots.reduce((a, b) => a + b, 0) / spots.length;
  const vwapDist = spot - vwap;

  const walls = selectLiveWalls(strikes, spot, step, approachPts);
  const events: WallEngineEvent[] = walls.map((w) => ({
    strike: w.strike,
    spot,
    distance: spot - w.strike,
    trend,
    prev_trend: prevTrend,
    volume: 0,
    vwap_dist: vwapDist,
    atm_premium: opts.atmStraddle ?? null,
    atm_straddle: opts.atmStraddle ?? null,
    call_oi: w.callOi,
    put_oi: w.putOi,
    call_oi_chg: w.callOiChg,
    put_oi_chg: w.putOiChg,
    dte,
    atr,
    momentum,
    time,
    date,
    wall_type: w.wall_type,
    total_oi: w.callOi + w.putOi,
  }));

  return {
    spot,
    expiry,
    events,
    asOf: ts.toISOString(),
  };
}
