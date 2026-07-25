import { prisma } from "./db";
import { resolveBroker } from "./broker";
import {
  canonicalExpiry,
  expiriesMatch,
  pickWeeklyExpiryForDate,
} from "./expiry-utils";
import { dayRangeUTC, dayRangeUTCForDate, formatISTDate, todayIST } from "./market-hours";

export type StraddlePoint = {
  timestamp: string;
  spot: number;
  strike: number;
  cePrice: number;
  pePrice: number;
  straddlePrice: number;
  syntheticFuture: number;
};

export type StraddleLive = StraddlePoint & {
  symbol: string;
  expiry: string;
  daysToExpiry: number;
  source: "firstock" | "kite" | "demo";
};

function expiryToChain(expiry: string): string {
  const cleaned = expiry.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (cleaned.length >= 9 && /^\d{4}$/.test(cleaned.slice(-4))) {
    return cleaned.slice(0, -4) + cleaned.slice(-2);
  }
  return cleaned;
}

export function atmStrike(spot: number, step = 50): number {
  return Math.round(spot / step) * step;
}

export function daysToExpiry(expiry: string, from = new Date()): number {
  const m = expiry.match(/(\d{1,2})[-\s]?([A-Za-z]{3})[-\s]?(\d{4})/i);
  if (!m) return 0;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const mon = months.findIndex((x) => x.toLowerCase() === m[2].toLowerCase());
  const exp = new Date(Number(m[3]), mon, Number(m[1]));
  const today = new Date(from);
  today.setHours(0, 0, 0, 0);
  exp.setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((exp.getTime() - today.getTime()) / 86_400_000));
}

function optionSymbol(base: string, expiry: string, strike: number, type: "C" | "P") {
  return `${base}${expiryToChain(expiry)}${type}${strike}`;
}

function parseLtp(raw: unknown): number {
  if (raw == null || raw === "") return 0;
  const val = parseFloat(String(raw).replace(/,/g, ""));
  if (Number.isNaN(val)) return 0;
  if (val >= 100_000) return Math.round(val / 100) / 100;
  return Math.round(val * 100) / 100;
}

export function computeSyntheticFuture(strike: number, ce: number, pe: number): number {
  return Math.round((strike + ce - pe) * 100) / 100;
}

function isValidPoint(p: { cePrice: number; pePrice: number }) {
  return p.cePrice > 0 && p.pePrice > 0;
}

async function quoteLegPrice(
  getQuote: (exchange: string, tradingSymbol: string) => Promise<Record<string, unknown> | null>,
  tradingSymbol: string
): Promise<number> {
  for (let i = 0; i < 3; i++) {
    const q = await getQuote("NFO", tradingSymbol);
    const ltp = parseLtp(q?.lastTradedPrice ?? q?.ltp);
    if (ltp > 0) return ltp;
    await new Promise((r) => setTimeout(r, 300 * (i + 1)));
  }
  return 0;
}

export function demoStraddle(spot: number, seed = Date.now(), strikeStep = 50) {
  const strike = atmStrike(spot, strikeStep);
  const ce = Math.round((85 + Math.sin(seed / 8000) * 25 + (spot - strike) * 0.1) * 100) / 100;
  const pe = Math.round((105 + Math.cos(seed / 7000) * 30 - (spot - strike) * 0.08) * 100) / 100;
  const straddlePrice = Math.round((ce + pe) * 100) / 100;
  return {
    timestamp: new Date().toISOString(),
    spot,
    strike,
    cePrice: ce,
    pePrice: pe,
    straddlePrice,
    syntheticFuture: computeSyntheticFuture(strike, ce, pe),
    source: "demo" as const,
  };
}

/** Rolling ATM: recompute strike from live spot each poll, fetch CE+PE at that strike */
export async function fetchStraddleLive(
  symbol = "NIFTY",
  expiryLabel: string,
  strikeStep = 50,
  forceDemo = false
): Promise<StraddleLive | null> {
  const expiry = canonicalExpiry(expiryLabel);
  const broker = resolveBroker();
  const { getSymbol } = await import("./symbols");
  const sym = getSymbol(symbol);
  const step = strikeStep || sym.strikeStep;

  if (forceDemo || !broker.ready) {
    const spot = (symbol === "SENSEX" ? 82000 : 24100) + (Date.now() % 80);
    const demo = demoStraddle(spot, Date.now(), step);
    return {
      ...demo,
      symbol,
      expiry,
      daysToExpiry: daysToExpiry(expiry),
    };
  }

  if (broker.name === "kite") {
    const chain = await broker.fetchChain(sym, 3, expiry);
    if (!chain) return null;
    const strike = atmStrike(chain.spot, step);
    const ceLeg = chain.legs.find((l) => l.strike === strike && l.optionType === "CE");
    const peLeg = chain.legs.find((l) => l.strike === strike && l.optionType === "PE");
    const cePrice = ceLeg?.ltp || 0;
    const pePrice = peLeg?.ltp || 0;
    if (!cePrice || !pePrice) return null;
    const straddlePrice = Math.round((cePrice + pePrice) * 100) / 100;
    return {
      timestamp: new Date().toISOString(),
      symbol,
      expiry,
      spot: chain.spot,
      strike,
      cePrice,
      pePrice,
      straddlePrice,
      syntheticFuture: computeSyntheticFuture(strike, cePrice, pePrice),
      daysToExpiry: daysToExpiry(expiry),
      source: "kite",
    };
  }

  const quote = await broker.getQuote(sym.exchange, sym.quoteSymbol);
  const spot = parseLtp(quote?.lastTradedPrice);
  if (!spot) return null;

  const strike = atmStrike(spot, step);
  const chainExpiry = expiryToChain(expiry);
  const raw = await broker.optionChain(sym.chainSymbol, chainExpiry, strike, "3");

  const legStrike = (l: Record<string, unknown>) => Math.round(Number(l.strikePrice || 0));
  const ceLeg = raw.find(
    (l) => legStrike(l) === strike && String(l.optionType || "").toUpperCase() === "CE"
  );
  const peLeg = raw.find(
    (l) => legStrike(l) === strike && String(l.optionType || "").toUpperCase() === "PE"
  );

  const ceSym = String(ceLeg?.tradingSymbol || optionSymbol(symbol, expiry, strike, "C"));
  const peSym = String(peLeg?.tradingSymbol || optionSymbol(symbol, expiry, strike, "P"));

  let cePrice = parseLtp(ceLeg?.lastTradedPrice);
  let pePrice = parseLtp(peLeg?.lastTradedPrice);

  if (!cePrice) cePrice = await quoteLegPrice(broker.getQuote, ceSym);
  if (!pePrice) pePrice = await quoteLegPrice(broker.getQuote, peSym);

  if (!cePrice || !pePrice) return null;

  const straddlePrice = Math.round((cePrice + pePrice) * 100) / 100;

  return {
    timestamp: new Date().toISOString(),
    symbol,
    expiry,
    spot,
    strike,
    cePrice,
    pePrice,
    straddlePrice,
    syntheticFuture: computeSyntheticFuture(strike, cePrice, pePrice),
    daysToExpiry: daysToExpiry(expiry),
    source: "firstock",
  };
}

export async function collectStraddle(
  expiryLabel: string,
  forceDemo = false,
  symbol = "NIFTY"
) {
  const { getSymbol } = await import("./symbols");
  const step = getSymbol(symbol).strikeStep;
  const live = await fetchStraddleLive(symbol, expiryLabel, step, forceDemo);
  if (!live || !isValidPoint(live)) return null;

  return prisma.straddleSnapshot.create({
    data: {
      timestamp: new Date(),
      symbol: live.symbol,
      expiry: live.expiry,
      spot: live.spot,
      strike: live.strike,
      cePrice: live.cePrice,
      pePrice: live.pePrice,
      straddlePrice: live.straddlePrice,
      syntheticFuture: live.syntheticFuture,
      source: live.source,
    },
  });
}

export async function loadStraddleSeries(
  dateStr: string,
  expiryParam?: string,
  symbol = "NIFTY"
) {
  const { start, end } = dateStr === todayIST() ? dayRangeUTC() : dayRangeUTCForDate(dateStr);

  const rows = await prisma.straddleSnapshot.findMany({
    where: { symbol, timestamp: { gte: start, lte: end } },
    orderBy: { timestamp: "asc" },
  });

  const counts: Record<string, number> = {};
  for (const r of rows) {
    const e = canonicalExpiry(r.expiry || "");
    if (!e) continue;
    counts[e] = (counts[e] || 0) + 1;
  }
  const available = Object.keys(counts);

  const expiry = expiryParam
    ? canonicalExpiry(expiryParam)
    : pickWeeklyExpiryForDate(dateStr, available, symbol, counts);

  const filtered = expiry
    ? rows.filter((r) => expiriesMatch(r.expiry, expiry))
    : rows;

  const points: StraddlePoint[] = filtered
    .filter(isValidPoint)
    .map((r) => ({
      timestamp: r.timestamp.toISOString(),
      spot: r.spot,
      strike: r.strike,
      cePrice: r.cePrice,
      pePrice: r.pePrice,
      straddlePrice: r.straddlePrice,
      syntheticFuture: r.syntheticFuture,
    }));

  const latest = filtered.filter(isValidPoint).at(-1);

  return {
    date: dateStr,
    symbol,
    expiry: latest ? canonicalExpiry(latest.expiry) : expiry || "",
    rolling: true,
    weekly: true,
    points,
    latest: latest
      ? {
          timestamp: latest.timestamp.toISOString(),
          spot: latest.spot,
          strike: latest.strike,
          cePrice: latest.cePrice,
          pePrice: latest.pePrice,
          straddlePrice: latest.straddlePrice,
          syntheticFuture: latest.syntheticFuture,
          daysToExpiry: daysToExpiry(latest.expiry),
          source: latest.source,
        }
      : null,
    count: points.length,
  };
}

/** Resolve weekly front expiry for each calendar day in a range (from DB rows). */
export function resolveWeeklyExpiryByDay(
  rows: Array<{ timestamp: Date; expiry: string }>,
  symbol: string
): Map<string, string> {
  const byDay = new Map<string, Record<string, number>>();
  for (const r of rows) {
    const day = formatISTDate(r.timestamp);
    const e = canonicalExpiry(r.expiry || "");
    if (!e) continue;
    const counts = byDay.get(day) || {};
    counts[e] = (counts[e] || 0) + 1;
    byDay.set(day, counts);
  }
  const out = new Map<string, string>();
  for (const [day, counts] of byDay) {
    out.set(day, pickWeeklyExpiryForDate(day, Object.keys(counts), symbol, counts));
  }
  return out;
}
