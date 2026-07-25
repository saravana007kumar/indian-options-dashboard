import { NextRequest, NextResponse } from "next/server";
import { resolveBroker } from "@/lib/broker";
import { buildIntrinsicRows, pairByStrike } from "@/lib/intrinsic-value";
import { getSymbol, parseOiSymbol } from "@/lib/symbols";

export const dynamic = "force-dynamic";

/** Live option chain with intrinsic value + below-IV alerts. */
export async function GET(req: NextRequest) {
  const url = req.nextUrl;
  const symbol = parseOiSymbol(url.searchParams.get("symbol"));
  const expiry = url.searchParams.get("expiry") || undefined;
  const window = Math.min(121, Math.max(5, Number(url.searchParams.get("window") || 81)));
  const epsilon = Math.max(0, Number(url.searchParams.get("epsilon") || 0.05));

  const broker = resolveBroker();
  if (!broker.ready) {
    return NextResponse.json(
      {
        error:
          broker.name === "kite"
            ? "Kite login required — open /api/kite/login"
            : "Broker not ready",
        broker: broker.name,
        loginUrl: broker.loginUrl,
      },
      { status: 401 }
    );
  }

  const sym = getSymbol(symbol);
  let expiries: string[] = [];
  try {
    expiries = await broker.listExpiries(symbol);
  } catch {
    expiries = [];
  }

  const chain = await broker.fetchChain(sym, window, expiry);
  if (!chain) {
    return NextResponse.json(
      { error: "Failed to fetch option chain", broker: broker.name, symbol, expiries },
      { status: 502 }
    );
  }

  const { rows, alerts } = buildIntrinsicRows(
    chain.spot,
    chain.atmStrike,
    sym.strikeStep,
    chain.legs.map((l) => ({
      strike: l.strike,
      optionType: l.optionType,
      ltp: l.ltp,
      oi: l.oi,
    })),
    epsilon
  );

  return NextResponse.json({
    symbol,
    symbolLabel: sym.label,
    strikeStep: sym.strikeStep,
    broker: broker.name,
    spot: chain.spot,
    expiry: chain.expiry,
    atmStrike: chain.atmStrike,
    expiries,
    epsilon,
    updatedAt: new Date().toISOString(),
    alertCount: alerts.length,
    alerts,
    chain: pairByStrike(rows, chain.atmStrike),
    rows,
  });
}
