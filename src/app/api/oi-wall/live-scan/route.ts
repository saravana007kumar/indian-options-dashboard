import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { collectSnapshot } from "@/lib/collector";
import { expiriesMatch } from "@/lib/expiry-utils";
import {
  dayRangeUTC,
  dayRangeUTCForDate,
  isMarketOpen,
  todayIST,
} from "@/lib/market-hours";
import { buildLiveWallEvents } from "@/lib/oi-wall-live";
import { parseOiSymbol } from "@/lib/symbols";
import { loadStraddleSeries } from "@/lib/straddle";

export const dynamic = "force-dynamic";

const ENGINE_URL =
  process.env.OI_WALL_ENGINE_URL?.replace(/\/$/, "") || "http://127.0.0.1:8100";

type EngineAnalysis = {
  probabilities?: Record<string, number>;
  wall_strength?: Record<string, number>;
  reasoning?: Record<string, unknown>;
  match_count?: number;
  error?: string;
};

async function analyzeWall(body: Record<string, unknown>): Promise<EngineAnalysis> {
  const res = await fetch(`${ENGINE_URL}/current-analysis`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const text = await res.text();
  let json: EngineAnalysis;
  try {
    json = JSON.parse(text) as EngineAnalysis;
  } catch {
    throw new Error(text || `Engine HTTP ${res.status}`);
  }
  if (!res.ok) {
    throw new Error(
      typeof json.error === "string" ? json.error : `Engine HTTP ${res.status}`
    );
  }
  return json;
}

export async function GET(req: NextRequest) {
  const symbol = parseOiSymbol(req.nextUrl.searchParams.get("symbol"));
  const expiryParam = req.nextUrl.searchParams.get("expiry") || undefined;
  const dateParam = req.nextUrl.searchParams.get("date") || todayIST();
  const isToday = dateParam === todayIST();
  const approachPts = Number(req.nextUrl.searchParams.get("approach") || 50);
  const asOfParam = req.nextUrl.searchParams.get("asOf"); // ISO — time-travel within day
  const collect =
    isToday &&
    (req.nextUrl.searchParams.get("collect") === "1" ||
      (req.nextUrl.searchParams.get("collect") !== "0" && isMarketOpen()));
  const demo = req.nextUrl.searchParams.get("demo") === "1";

  let collectStatus: string | null = null;
  if (collect) {
    try {
      const out = await collectSnapshot({
        forceDemo: demo,
        symbol,
        expiry: expiryParam,
      });
      collectStatus = out.status;
    } catch (e) {
      collectStatus = e instanceof Error ? e.message : "collect failed";
    }
  }

  const { start, end } = isToday ? dayRangeUTC() : dayRangeUTCForDate(dateParam);
  let rawAll = await prisma.oiSnapshot.findMany({
    where: { symbol, timestamp: { gte: start, lte: end } },
    orderBy: { timestamp: "asc" },
    include: { strikes: true },
  });

  // Today empty → last available session (not when time-travelling to a specific past date)
  if (!rawAll.length && isToday && !req.nextUrl.searchParams.get("date")) {
    const last = await prisma.oiSnapshot.findFirst({
      where: { symbol },
      orderBy: { timestamp: "desc" },
      select: { timestamp: true },
    });
    if (last) {
      const from = new Date(last.timestamp.getTime() - 12 * 3600_000);
      const to = new Date(last.timestamp.getTime() + 6 * 3600_000);
      rawAll = await prisma.oiSnapshot.findMany({
        where: { symbol, timestamp: { gte: from, lte: to } },
        orderBy: { timestamp: "asc" },
        include: { strikes: true },
      });
    }
  }

  let raw = expiryParam
    ? rawAll.filter((s) => expiriesMatch(s.expiry, expiryParam))
    : rawAll;

  // Time-travel within day: only use snapshots up to asOf
  if (asOfParam && raw.length) {
    const cut = new Date(asOfParam).getTime();
    if (!Number.isNaN(cut)) {
      raw = raw.filter((s) => s.timestamp.getTime() <= cut);
    }
  }

  if (!raw.length) {
    return NextResponse.json(
      {
        error: `No OI snapshots for ${dateParam}${expiryParam ? ` / ${expiryParam}` : ""}.`,
        walls: [],
        spot: null,
        date: dateParam,
        collectStatus,
        timeTravel: !isToday,
        engine: ENGINE_URL,
      },
      { status: 404 }
    );
  }

  const latest = raw[raw.length - 1];
  const expiry = latest.expiry || expiryParam || null;

  let atmStraddle: number | null = null;
  try {
    const series = await loadStraddleSeries(dateParam, expiry || undefined, symbol);
    const pts = (series as { points?: Array<{ straddlePrice: number; timestamp: string | Date }> }).points;
    if (pts?.length) {
      const cut = latest.timestamp.getTime();
      const eligible = pts.filter((p) => new Date(p.timestamp).getTime() <= cut);
      const use = eligible.length ? eligible : pts;
      atmStraddle = use[use.length - 1].straddlePrice;
    }
  } catch {
    /* optional */
  }

  const built = buildLiveWallEvents(
    raw.map((s) => ({
      timestamp: s.timestamp,
      niftySpot: s.niftySpot,
      expiry: s.expiry,
      atmStrike: s.atmStrike,
      strikes: s.strikes.map((st) => ({
        strike: st.strike,
        callOi: st.callOi,
        putOi: st.putOi,
        callOiChg: st.callOiChg,
        putOiChg: st.putOiChg,
      })),
    })),
    { symbol, approachPts, atmStraddle }
  );

  if (!built.events.length) {
    return NextResponse.json({
      ok: true,
      symbol,
      date: dateParam,
      timeTravel: !isToday,
      spot: built.spot,
      expiry: built.expiry,
      asOf: built.asOf,
      approachPts,
      collectStatus,
      marketOpen: isMarketOpen(),
      walls: [],
      message: "No strikes within approach distance of spot.",
      engine: ENGINE_URL,
    });
  }

  const toScan = built.events.slice(0, 12);
  let engineError: string | null = null;
  const walls = await Promise.all(
    toScan.map(async (ev) => {
      try {
        const analysis = await analyzeWall({
          strike: ev.strike,
          spot: ev.spot,
          distance: ev.distance,
          trend: ev.trend,
          prev_trend: ev.prev_trend,
          volume: ev.volume,
          vwap_dist: ev.vwap_dist,
          atm_premium: ev.atm_premium,
          atm_straddle: ev.atm_straddle,
          call_oi: ev.call_oi,
          put_oi: ev.put_oi,
          call_oi_chg: ev.call_oi_chg,
          put_oi_chg: ev.put_oi_chg,
          dte: ev.dte,
          atr: ev.atr,
          momentum: ev.momentum,
          time: ev.time,
          date: ev.date,
        });
        const probs = analysis.probabilities || {};
        const dominant = Object.entries(probs).sort((a, b) => b[1] - a[1])[0];
        return {
          ...ev,
          probabilities: probs,
          wall_strength: analysis.wall_strength,
          reasoning: analysis.reasoning,
          match_count: analysis.match_count ?? 0,
          dominant: dominant?.[0] ?? null,
          dominant_pct: dominant ? dominant[1] : 0,
          ok: true as const,
        };
      } catch (e) {
        engineError = e instanceof Error ? e.message : "engine error";
        return {
          ...ev,
          probabilities: null,
          wall_strength: null,
          reasoning: null,
          match_count: 0,
          dominant: null,
          dominant_pct: 0,
          ok: false as const,
          error: engineError,
        };
      }
    })
  );

  const primary =
    walls.find((w) => w.ok && Math.abs(w.distance) <= approachPts) ||
    walls.find((w) => w.ok) ||
    walls[0] ||
    null;

  return NextResponse.json({
    ok: !engineError || walls.some((w) => w.ok),
    symbol,
    date: dateParam,
    timeTravel: !isToday || Boolean(asOfParam),
    spot: built.spot,
    expiry: built.expiry,
    asOf: built.asOf,
    approachPts,
    collectStatus,
    marketOpen: isMarketOpen() && isToday,
    scanned: walls.length,
    primary,
    walls,
    engine: ENGINE_URL,
    engineError,
  });
}
