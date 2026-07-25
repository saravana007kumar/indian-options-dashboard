import { NextResponse } from "next/server";
import { listHistoryDates } from "@/lib/flow-service";
import { INDIAN_SYMBOLS } from "@/lib/symbols";

export async function GET() {
  return NextResponse.json({ symbols: INDIAN_SYMBOLS });
}

export async function POST(req: Request) {
  const { symbol } = await req.json().catch(() => ({ symbol: "NIFTY" }));
  const dates = await listHistoryDates(symbol || "NIFTY");
  return NextResponse.json({ dates });
}
