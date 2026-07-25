import { NextRequest, NextResponse } from "next/server";
import { fetchLiveFlow, loadHistoricalFlow, persistFlow } from "@/lib/flow-service";

export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get("symbol") || "NIFTY";
  const strikes = Math.min(30, Math.max(4, Number(req.nextUrl.searchParams.get("strikes") || 8)));
  const expiry = req.nextUrl.searchParams.get("expiry") || undefined;
  const date = req.nextUrl.searchParams.get("date");
  const demo = req.nextUrl.searchParams.get("demo") === "1";
  const save = req.nextUrl.searchParams.get("save") === "1";

  try {
    let flow;
    if (date && date !== "live") {
      flow = await loadHistoricalFlow(symbol, date);
      if (!flow) {
        flow = await fetchLiveFlow(symbol, strikes, expiry, true);
      }
    } else {
      flow = await fetchLiveFlow(symbol, strikes, expiry, demo);
      if (save) await persistFlow(flow).catch(() => null);
    }
    return NextResponse.json(flow);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Failed to load flow" },
      { status: 500 }
    );
  }
}
