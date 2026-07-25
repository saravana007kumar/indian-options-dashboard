import { NextRequest, NextResponse } from "next/server";
import { resolveBroker } from "@/lib/broker";
import { getSymbol } from "@/lib/symbols";

export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get("symbol") || "NIFTY";
  const sym = getSymbol(symbol);
  const broker = resolveBroker();
  let expiries: string[] = [];
  if (broker.ready) {
    expiries = await broker.listExpiriesForSymbol(sym.exchange, sym.quoteSymbol);
  }
  if (!expiries.length) {
    expiries = ["16-Jul-2026", "23-Jul-2026", "30-Jul-2026", "06-Aug-2026"];
  }
  return NextResponse.json({ expiries, symbol: sym.id, broker: broker.name });
}
