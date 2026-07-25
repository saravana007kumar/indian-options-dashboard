import { NextRequest, NextResponse } from "next/server";
import { backfillStrikes } from "@/lib/collector";
import { lastFridayIST, todayIST } from "@/lib/market-hours";

export async function POST(req: NextRequest) {
  const date = req.nextUrl.searchParams.get("date") || todayIST();
  const expiry = req.nextUrl.searchParams.get("expiry") || undefined;
  const symbol = req.nextUrl.searchParams.get("symbol") || undefined;
  const count = await backfillStrikes(date, expiry, symbol);
  return NextResponse.json({ backfilled: count, date, expiry, symbol });
}

export async function GET(req: NextRequest) {
  const preset = req.nextUrl.searchParams.get("preset");
  const date = preset === "friday" ? lastFridayIST() : req.nextUrl.searchParams.get("date") || todayIST();
  const count = await backfillStrikes(date);
  return NextResponse.json({ backfilled: count, date });
}
