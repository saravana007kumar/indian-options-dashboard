import { NextRequest, NextResponse } from "next/server";
import {
  addDaysIST,
  buildHistoricalOverlay,
  buildOverlaySeries,
} from "@/lib/chart-terminal";
import { todayIST } from "@/lib/market-hours";
import { KiteClient } from "@/lib/kite";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const range = (sp.get("range") || "intraday") as "intraday" | "history";
  const symbol = sp.get("symbol") || "NIFTY";
  const expiry = sp.get("expiry") || undefined;
  const timeframe = sp.get("tf") || sp.get("timeframe") || undefined;
  const kite = new KiteClient();

  try {
    if (range === "history") {
      const to = sp.get("to") || todayIST();
      const from = sp.get("from") || addDaysIST(to, -60);
      const interval = sp.get("interval") || undefined;
      const data = await buildHistoricalOverlay({
        from,
        to,
        symbol,
        interval,
        timeframe,
      });
      return NextResponse.json({
        ok: true,
        ...data,
        loginUrl: kite.hasSession ? null : "/api/kite/login",
      });
    }

    const date = sp.get("date") || todayIST();
    const data = await buildOverlaySeries({
      date,
      symbol,
      expiry,
      timeframe: timeframe || "5m",
    });
    return NextResponse.json({
      ok: true,
      ...data,
      loginUrl: kite.hasSession ? null : "/api/kite/login",
    });
  } catch (e) {
    return NextResponse.json(
      {
        ok: false,
        error: e instanceof Error ? e.message : "Failed to build overlay",
      },
      { status: 500 }
    );
  }
}
