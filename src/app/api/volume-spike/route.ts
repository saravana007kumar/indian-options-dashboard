import { NextRequest, NextResponse } from "next/server";
import {
  isVolumeTimeframe,
  scanNiftyVolumeSpikes,
} from "@/lib/volume-spike";
import { todayIST } from "@/lib/market-hours";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const rawTimeframe = sp.get("timeframe") || "5m";
  const timeframe = isVolumeTimeframe(rawTimeframe) ? rawTimeframe : "5m";
  const threshold = Number(sp.get("threshold") || "2");
  const lookbackBars = Number(sp.get("lookback") || "20");
  const date = sp.get("date") || todayIST();

  try {
    const result = await scanNiftyVolumeSpikes({
      date,
      timeframe,
      threshold: Number.isFinite(threshold) ? threshold : 2,
      lookbackBars: Number.isFinite(lookbackBars) ? lookbackBars : 20,
      force: sp.get("refresh") === "1",
    });
    return NextResponse.json(result, {
      status: result.ok ? 200 : 503,
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        scannedAt: new Date().toISOString(),
        sessionDate: date,
        timeframe,
        provider: "kite",
        rows: [],
        sectors: [],
        error:
          error instanceof Error ? error.message : "Volume spike scan failed",
      },
      { status: 500 }
    );
  }
}
