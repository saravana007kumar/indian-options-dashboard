import { NextRequest, NextResponse } from "next/server";
import { collectSnapshot } from "@/lib/collector";
import { isMarketOpen } from "@/lib/market-hours";

export async function GET(req: NextRequest) {
  const secret = req.headers.get("authorization")?.replace("Bearer ", "");
  const allowLocalUiCollect =
    process.env.NODE_ENV !== "production" &&
    req.nextUrl.searchParams.get("force") === "1";

  if (process.env.CRON_SECRET && secret !== process.env.CRON_SECRET && !allowLocalUiCollect) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isMarketOpen() && !req.nextUrl.searchParams.get("force")) {
    return NextResponse.json({ status: "market_closed" });
  }
  const expiry = req.nextUrl.searchParams.get("expiry") || undefined;
  const symbol = req.nextUrl.searchParams.get("symbol") || undefined;
  const result = await collectSnapshot({
    forceDemo: req.nextUrl.searchParams.get("demo") === "1",
    expiry,
    symbol,
  });
  return NextResponse.json(result);
}

export async function POST(req: NextRequest) {
  return GET(req);
}
