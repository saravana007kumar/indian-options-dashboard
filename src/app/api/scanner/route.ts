import { NextRequest, NextResponse } from "next/server";
import { runMomentumScanner, type FlagFilters } from "@/lib/scanner";
import type { UniverseMode } from "@/lib/scanner-universe";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MODES: UniverseMode[] = [
  "nifty50",
  "largecap",
  "midcap",
  "smallcap",
  "nifty500",
  "sectors",
];

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const modeRaw = sp.get("mode") || "nifty50";
  const mode = (MODES.includes(modeRaw as UniverseMode) ? modeRaw : "nifty50") as UniverseMode;
  const minConfirm = Number(sp.get("minConfirm") || "0");
  const forceRefresh = sp.get("refresh") === "1";
  const matchAll = sp.get("match") !== "any";

  const flags: FlagFilters = {
    matchAll,
    day1Up: sp.get("day1") === "1",
    day2Up: sp.get("day2") === "1",
    crossingWeekHigh: sp.get("week") === "1",
    crossingMonthHigh: sp.get("month") === "1",
    nearWeekHigh: sp.get("nearWeek") === "1",
    nearMonthHigh: sp.get("nearMonth") === "1",
    nearBothHighs: sp.get("nearBoth") === "1",
    mtfConfirmed: sp.get("mtf") === "1",
    volumeSpike: sp.get("volSpike") === "1",
  };

  try {
    const data = await runMomentumScanner({
      mode,
      flags,
      minConfirm: Number.isFinite(minConfirm) ? minConfirm : 0,
      forceRefresh,
    });
    return NextResponse.json(data);
  } catch (e) {
    return NextResponse.json(
      {
        ok: false,
        scannedAt: new Date().toISOString(),
        mode,
        provider: "yahoo",
        universeSize: 0,
        rows: [],
        summary: {
          total: 0,
          mtf: 0,
          weekBreakouts: 0,
          monthBreakouts: 0,
          nearBoth: 0,
          volumeSpikes: 0,
        },
        error: e instanceof Error ? e.message : "Momentum scan failed",
      },
      { status: 500 }
    );
  }
}
