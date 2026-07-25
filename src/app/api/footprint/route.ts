import { NextRequest, NextResponse } from "next/server";
import {
  candlesToFootprints,
  kiteIntervalFor,
  TIMEFRAMES,
  type Timeframe,
} from "@/lib/footprint";
import { todayIST } from "@/lib/market-hours";
import { KiteClient } from "@/lib/kite";
import { getKiteConfig, isKiteConfigured } from "@/lib/env";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const date = sp.get("date") || todayIST();
  const tfRaw = (sp.get("tf") || "5m") as Timeframe;
  const tf = TIMEFRAMES.some((t) => t.id === tfRaw) ? tfRaw : "5m";
  const priceStep = Number(sp.get("step") || "1");

  const cfg = getKiteConfig();
  if (!isKiteConfigured(cfg)) {
    return NextResponse.json(
      { error: "Kite credentials missing in .env" },
      { status: 400 }
    );
  }

  const client = new KiteClient(cfg);
  if (!client.hasSession) {
    return NextResponse.json(
      { error: "Zerodha login required", loginUrl: "/api/kite/login" },
      { status: 401 }
    );
  }

  try {
    await client.ensureInstruments();
    const fut = await client.getNearestNiftyFuture(date);
    if (!fut) {
      return NextResponse.json({ error: "No Nifty Futures contract found" }, { status: 404 });
    }

    const interval = kiteIntervalFor(tf);
    const candles = await client.getHistorical(
      fut.instrument_token,
      interval,
      date,
      date,
      true
    );

    const bars = candlesToFootprints(
      candles.map((c) => ({
        time: c.time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
      })),
      priceStep
    );

    return NextResponse.json({
      ok: true,
      mode: "candle",
      date,
      tf,
      priceStep,
      symbol: fut.tradingsymbol,
      token: fut.instrument_token,
      expiry: fut.expiry,
      barCount: bars.length,
      bars,
      note:
        "Candle-derived volume footprint on Nifty Futures. Zerodha has no historical ticks — bid/ask split is heuristic from candle direction.",
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Footprint fetch failed" },
      { status: 500 }
    );
  }
}
