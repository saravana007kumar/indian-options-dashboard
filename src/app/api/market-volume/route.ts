import { NextRequest, NextResponse } from "next/server";
import {
  isMarketVolumeTimeframe,
  isMarketVolumeUniverse,
  scanMarketVolume,
} from "@/lib/market-volume-scanner";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const rawUniverse = sp.get("universe") || "nifty500";
  const universe = isMarketVolumeUniverse(rawUniverse)
    ? rawUniverse
    : "nifty500";
  const rawTimeframe = Number(sp.get("timeframe") || "5");
  const timeframeMinutes = isMarketVolumeTimeframe(rawTimeframe)
    ? rawTimeframe
    : 5;
  const threshold = Number(sp.get("threshold") || "2");
  const lookbackWindows = Number(sp.get("lookback") || "20");

  try {
    const result = await scanMarketVolume({
      universe,
      timeframeMinutes,
      threshold: Number.isFinite(threshold) ? threshold : 2,
      lookbackWindows: Number.isFinite(lookbackWindows)
        ? lookbackWindows
        : 20,
    });
    return NextResponse.json(result, {
      status: result.kiteConnected ? 200 : 503,
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        scannedAt: new Date().toISOString(),
        universe,
        timeframeMinutes,
        kiteConnected: true,
        rows: [],
        sectors: [],
        error:
          error instanceof Error
            ? error.message
            : "Market volume scan failed",
      },
      { status: 500 }
    );
  }
}
