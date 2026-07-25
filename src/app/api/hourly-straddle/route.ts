import { NextRequest, NextResponse } from "next/server";
import { buildHourlyResponse } from "@/lib/hourly-straddle";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const symbol = sp.get("symbol") || undefined;
  const dteRaw = sp.get("dte");
  const time = sp.get("time") || undefined;
  const lastNRaw = sp.get("lastN");
  const thrRaw = sp.get("threshold");
  const liveRaw = sp.get("live");

  const data = buildHourlyResponse({
    symbol,
    dte: dteRaw != null ? Number(dteRaw) : undefined,
    time,
    lastN: lastNRaw != null ? Number(lastNRaw) : undefined,
    threshold: thrRaw != null ? Number(thrRaw) : undefined,
    live: liveRaw != null ? Number(liveRaw) : undefined,
  });

  return NextResponse.json(data);
}
