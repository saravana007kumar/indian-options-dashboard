import { NextRequest, NextResponse } from "next/server";
import { collectStraddle, loadStraddleSeries } from "@/lib/straddle";
import { todayIST } from "@/lib/market-hours";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const date = req.nextUrl.searchParams.get("date") || todayIST();
  const expiry = req.nextUrl.searchParams.get("expiry") || undefined;
  const symbol = req.nextUrl.searchParams.get("symbol") || "NIFTY";
  const collect = req.nextUrl.searchParams.get("collect") === "1";
  const demo = req.nextUrl.searchParams.get("demo") === "1";

  try {
    if (collect && expiry) {
      await collectStraddle(expiry, demo, symbol);
    }
    const data = await loadStraddleSeries(date, expiry, symbol);
    return NextResponse.json(data);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to load straddle" },
      { status: 500 }
    );
  }
}
