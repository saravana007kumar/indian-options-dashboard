import { NextResponse } from "next/server";
import { resolveBroker } from "@/lib/broker";

export const dynamic = "force-dynamic";

let cached: { at: number; body: Record<string, unknown> } | null = null;
const TTL_MS = 15_000;

export async function GET() {
  if (cached && Date.now() - cached.at < TTL_MS && cached.body.connected === true) {
    return NextResponse.json(cached.body);
  }

  const broker = resolveBroker();
  let connected = false;
  let spot: number | null = null;
  let reason = "";

  if (!broker.configured) {
    reason = "credentials_missing";
  } else if (broker.name === "kite" && !broker.ready) {
    reason = "login_required";
  } else {
    try {
      const quote = await broker.getQuote("NSE", "NIFTY");
      const ltp = quote
        ? parseFloat(String(quote.lastTradedPrice ?? quote.ltp ?? ""))
        : NaN;
      if (!Number.isNaN(ltp) && ltp > 0) {
        connected = true;
        spot = ltp;
      } else {
        reason = "quote_failed";
      }
    } catch {
      reason = "request_failed";
    }
  }

  const body = {
    connected,
    spot,
    reason,
    broker: broker.name,
    loginUrl: broker.loginUrl || "/api/kite/login",
    checkedAt: new Date().toISOString(),
  };
  cached = { at: Date.now(), body };
  return NextResponse.json(body);
}
