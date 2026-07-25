import { NextRequest, NextResponse } from "next/server";
import { projectEodFromHistory } from "@/lib/straddle-eod-project";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const premium = Number(sp.get("premium") || "0");
  const dteRaw = sp.get("dte");
  const time = sp.get("time") || undefined;
  const symbol = sp.get("symbol") || "NIFTY";
  const nearestN = Number(sp.get("nearestN") || "20");

  const data = projectEodFromHistory({
    premium,
    dte: dteRaw != null ? Number(dteRaw) : undefined,
    time,
    symbol,
    nearestN: Number.isFinite(nearestN) ? nearestN : 20,
  });

  return NextResponse.json(data);
}
