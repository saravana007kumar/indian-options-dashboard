import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { expiriesMatch } from "@/lib/expiry-utils";
import { dayRangeUTCForDate, todayIST } from "@/lib/market-hours";
import {
  classifyForwardOutcome,
  scoreTrials,
  type AccuracyTrial,
} from "@/lib/oi-wall-accuracy";
import { buildLiveWallEvents } from "@/lib/oi-wall-live";
import { parseOiSymbol, getSymbol } from "@/lib/symbols";
import { loadStraddleSeries } from "@/lib/straddle";

export const dynamic = "force-dynamic";

const ENGINE_URL =
  process.env.OI_WALL_ENGINE_URL?.replace(/\/$/, "") || "http://127.0.0.1:8100";

async function predict(body: Record<string, unknown>): Promise<Record<string, number>> {
  const res = await fetch(`${ENGINE_URL}/current-analysis`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Engine HTTP ${res.status}`);
  const json = (await res.json()) as { probabilities?: Record<string, number> };
  return json.probabilities || {};
}

/**
 * Time-travel accuracy: walk a historical day, at each wall approach
 * ask the engine for a prediction, then label what price actually did next.
 */
export async function GET(req: NextRequest) {
  const symbol = parseOiSymbol(req.nextUrl.searchParams.get("symbol"));
  const dateParam = req.nextUrl.searchParams.get("date") || todayIST();
  const expiryParam = req.nextUrl.searchParams.get("expiry") || undefined;
  const approachPts = Number(req.nextUrl.searchParams.get("approach") || 50);
  const stepEvery = Math.max(1, Number(req.nextUrl.searchParams.get("step") || 3));
  const maxTrials = Math.min(40, Number(req.nextUrl.searchParams.get("max") || 24));
  const conf = Number(req.nextUrl.searchParams.get("confirmation") || 25);
  const lookAhead = Number(req.nextUrl.searchParams.get("lookAhead") || 20);

  const { start, end } = dayRangeUTCForDate(dateParam);
  const rawAll = await prisma.oiSnapshot.findMany({
    where: { symbol, timestamp: { gte: start, lte: end } },
    orderBy: { timestamp: "asc" },
    include: { strikes: true },
  });

  const raw = expiryParam
    ? rawAll.filter((s) => expiriesMatch(s.expiry, expiryParam))
    : rawAll;

  if (raw.length < lookAhead + 5) {
    return NextResponse.json(
      {
        error: `Need more snapshots on ${dateParam} for accuracy replay (have ${raw.length}).`,
        date: dateParam,
        report: null,
      },
      { status: 404 }
    );
  }

  const spots = raw.map((s) => s.niftySpot);
  const step = getSymbol(symbol).strikeStep;
  let atmStraddle: number | null = null;
  try {
    const series = await loadStraddleSeries(dateParam, expiryParam, symbol);
    const pts = (series as { points?: Array<{ straddlePrice: number }> }).points;
    if (pts?.length) atmStraddle = pts[pts.length - 1].straddlePrice;
  } catch {
    /* optional */
  }

  const cooldown = new Map<number, number>(); // strike -> last trial idx
  const trials: AccuracyTrial[] = [];
  let engineError: string | null = null;

  for (let i = 8; i < raw.length - lookAhead; i += stepEvery) {
    if (trials.length >= maxTrials) break;

    const prefix = raw.slice(0, i + 1);
    const built = buildLiveWallEvents(
      prefix.map((s) => ({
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

    // Prefer closest nearby wall
    const wall =
      built.events.find((e) => e.wall_type === "nearby") ||
      built.events.sort((a, b) => Math.abs(a.distance) - Math.abs(b.distance))[0];
    if (!wall) continue;
    if (Math.abs(wall.distance) > approachPts) continue;

    const lastIdx = cooldown.get(wall.strike) ?? -999;
    if (i - lastIdx < 5) continue; // avoid flooding same wall
    cooldown.set(wall.strike, i);

    try {
      const probs = await predict({
        strike: wall.strike,
        spot: wall.spot,
        distance: wall.distance,
        trend: wall.trend,
        prev_trend: wall.prev_trend,
        volume: wall.volume,
        vwap_dist: wall.vwap_dist,
        atm_premium: wall.atm_premium,
        atm_straddle: wall.atm_straddle,
        call_oi: wall.call_oi,
        put_oi: wall.put_oi,
        call_oi_chg: wall.call_oi_chg,
        put_oi_chg: wall.put_oi_chg,
        dte: wall.dte,
        atr: wall.atr,
        momentum: wall.momentum,
        time: wall.time,
        date: wall.date,
      });

      const ranked = Object.entries(probs).sort((a, b) => b[1] - a[1]);
      const predicted = ranked[0]?.[0] || "unknown";
      const predictedPct = ranked[0]?.[1] || 0;
      const top2 = new Set(ranked.slice(0, 2).map(([k]) => k));

      const actual = classifyForwardOutcome(spots, i, wall.strike, {
        confirmationPts: conf,
        lookAhead,
      });
      if (actual === "unknown") continue;

      trials.push({
        ts: raw[i].timestamp.toISOString(),
        strike: wall.strike,
        spot: wall.spot,
        predicted,
        predictedPct,
        actual,
        hit: predicted === actual,
        top2Hit: top2.has(actual),
        probs,
      });
    } catch (e) {
      engineError = e instanceof Error ? e.message : "engine error";
      break;
    }
  }

  const report = scoreTrials(trials);

  return NextResponse.json({
    ok: !engineError,
    symbol,
    date: dateParam,
    expiry: expiryParam || raw[0]?.expiry || null,
    strikeStep: step,
    approachPts,
    confirmationPts: conf,
    lookAhead,
    engine: ENGINE_URL,
    engineError,
    report,
    summary: {
      trials: report.n,
      accuracy: Math.round(report.hitRate * 1000) / 10,
      top2Accuracy: Math.round(report.top2Rate * 1000) / 10,
      avgConfHit: Math.round(report.avgConfidenceWhenHit * 1000) / 10,
      avgConfMiss: Math.round(report.avgConfidenceWhenMiss * 1000) / 10,
    },
  });
}
