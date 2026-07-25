import { resolveBroker } from "./broker";
import { prisma } from "./db";
import { buildFlowFromLegs, demoChainLegs, type FlowPayload } from "./flow-engine";
import { getSymbol } from "./symbols";

export async function fetchLiveFlow(
  symbolId: string,
  strikeWindow: number,
  expiry?: string,
  demo = false
): Promise<FlowPayload> {
  const sym = getSymbol(symbolId);
  const broker = resolveBroker();

  if (!demo && broker.ready) {
    const chain = await broker.fetchChain(sym, strikeWindow, expiry);
    if (chain) {
      return buildFlowFromLegs(
        sym.id,
        sym.label,
        chain.spot,
        chain.expiry,
        chain.atmStrike,
        chain.legs,
        strikeWindow,
        broker.name,
        sym.strikeStep
      );
    }
  }

  const spot = sym.id === "BANKNIFTY" ? 52100 : sym.id === "SENSEX" ? 82100 : 24200;
  const atm = Math.round(spot / sym.strikeStep) * sym.strikeStep;
  const legs = demoChainLegs(spot, atm, strikeWindow, Date.now(), sym.strikeStep);
  return buildFlowFromLegs(
    sym.id,
    sym.label,
    spot + (Date.now() % 50) - 25,
    expiry || "16-Jul-2026",
    atm,
    legs,
    strikeWindow,
    "demo",
    sym.strikeStep
  );
}

export async function persistFlow(flow: FlowPayload) {
  return prisma.flowSnapshot.create({
    data: {
      timestamp: new Date(),
      symbol: flow.symbol,
      expiry: flow.expiry,
      spot: flow.spot,
      atmStrike: flow.atmStrike,
      callVol: flow.callVol,
      putVol: flow.putVol,
      callBuy: flow.callBuy,
      callSell: flow.callSell,
      putBuy: flow.putBuy,
      putSell: flow.putSell,
      cpRatio: flow.cpRatio,
      sentiment: flow.sentiment,
      strikeCount: flow.strikes.length,
      source: flow.source,
      strikes: {
        create: flow.strikes.map((s) => ({
          strike: s.strike,
          callBuy: s.callBuy,
          callSell: s.callSell,
          putBuy: s.putBuy,
          putSell: s.putSell,
          callVol: s.callVol,
          putVol: s.putVol,
        })),
      },
    },
  });
}

export async function loadHistoricalFlow(symbolId: string, dateStr: string): Promise<FlowPayload | null> {
  const [y, mo, d] = dateStr.split("-").map(Number);
  const start = new Date(Date.UTC(y, mo - 1, d, 0, 0, 0));
  const end = new Date(Date.UTC(y, mo - 1, d, 23, 59, 59));
  const snap = await prisma.flowSnapshot.findFirst({
    where: { symbol: symbolId, timestamp: { gte: start, lte: end } },
    orderBy: { timestamp: "desc" },
    include: { strikes: true },
  });
  if (!snap) return null;
  const sym = getSymbol(symbolId);
  const callRatio = snap.callSell > 0 ? snap.callBuy / snap.callSell : snap.callBuy;
  const putRatio = snap.putSell > 0 ? snap.putBuy / snap.putSell : snap.putBuy;
  return {
    symbol: snap.symbol,
    symbolLabel: sym.label,
    spot: snap.spot,
    expiry: snap.expiry,
    atmStrike: snap.atmStrike,
    updatedAt: snap.timestamp.toISOString(),
    callVol: snap.callVol,
    putVol: snap.putVol,
    callBuy: snap.callBuy,
    callSell: snap.callSell,
    putBuy: snap.putBuy,
    putSell: snap.putSell,
    cpRatio: snap.cpRatio,
    callRatio: Math.round(callRatio * 100) / 100,
    putRatio: Math.round(putRatio * 100) / 100,
    sentiment: snap.sentiment as FlowPayload["sentiment"],
    source: snap.source as FlowPayload["source"],
    strikes: snap.strikes
      .map((s) => ({
        strike: s.strike,
        callBuy: s.callBuy,
        callSell: s.callSell,
        putBuy: s.putBuy,
        putSell: s.putSell,
        callVol: s.callVol,
        putVol: s.putVol,
        isAtm: s.strike === snap.atmStrike,
      }))
      .sort((a, b) => b.strike - a.strike),
  };
}

export async function listHistoryDates(symbolId: string): Promise<string[]> {
  const rows = await prisma.flowSnapshot.findMany({
    where: { symbol: symbolId },
    select: { timestamp: true },
    orderBy: { timestamp: "desc" },
    take: 500,
  });
  const dates = new Set<string>();
  for (const r of rows) {
    dates.add(r.timestamp.toISOString().slice(0, 10));
  }
  return [...dates];
}
