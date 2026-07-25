import { NextRequest, NextResponse } from "next/server";
import {
  buildNiftyVegaAnalysis,
  isVegaTimeframe,
  type VegaAtmMode,
} from "@/lib/vega-analysis";
import { todayIST } from "@/lib/market-hours";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const timeframeValue = Number(sp.get("timeframe") || "1");
  const timeframe = isVegaTimeframe(timeframeValue) ? timeframeValue : 1;
  const rawStrikeRange = sp.get("strikeRange") || "4";
  const strikeRange =
    rawStrikeRange === "all" ? "all" : Number(rawStrikeRange || "4");
  const atmMode: VegaAtmMode =
    sp.get("atmMode") === "fixed" ? "fixed" : "auto";

  try {
    const result = await buildNiftyVegaAnalysis({
      date: sp.get("date") || todayIST(),
      expiry: sp.get("expiry") || undefined,
      timeframe,
      strikeRange,
      atmMode,
      fixedStrike: Number(sp.get("fixedStrike") || "0") || undefined,
      force: sp.get("force") === "1",
    });
    return NextResponse.json(result, {
      status: result.kiteConnected ? 200 : 503,
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        kiteConnected: true,
        points: [],
        error:
          error instanceof Error ? error.message : "Vega analysis failed.",
      },
      { status: 500 }
    );
  }
}
