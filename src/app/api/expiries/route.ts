import { NextRequest, NextResponse } from "next/server";
import { resolveBroker } from "@/lib/broker";
import { demoExpiries, sortExpiries } from "@/lib/firstock";
import { canonicalExpiry, pickNearestExpiryForDate } from "@/lib/expiry-utils";
import { prisma } from "@/lib/db";
import { dayRangeUTCForDate, todayIST } from "@/lib/market-hours";
import { parseOiSymbol } from "@/lib/symbols";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const date = url.searchParams.get("date") || todayIST();
  const symbol = parseOiSymbol(url.searchParams.get("symbol"));

  const broker = resolveBroker();
  let live: string[] = [];
  try {
    live = (broker.ready ? await broker.listExpiries(symbol) : demoExpiries()).map(
      canonicalExpiry
    );
  } catch {
    live = [];
  }
  if (!live.length) live = demoExpiries();

  const [allStored, allStraddleStored] = await Promise.all([
    prisma.oiSnapshot.findMany({
      where: { symbol },
      select: { expiry: true },
      distinct: ["expiry"],
    }),
    prisma.straddleSnapshot.findMany({
      where: { symbol },
      select: { expiry: true },
      distinct: ["expiry"],
    }),
  ]);
  const storedAll = [
    ...allStored.map((s) => canonicalExpiry(s.expiry)),
    ...allStraddleStored.map((s) => canonicalExpiry(s.expiry)),
  ].filter((e) => e.length > 0);

  const { start, end } = dayRangeUTCForDate(date);
  const [storedForDate, straddleForDate] = await Promise.all([
    prisma.oiSnapshot.groupBy({
      by: ["expiry"],
      where: {
        symbol,
        timestamp: { gte: start, lte: end },
        expiry: { not: "" },
      },
      _count: { expiry: true },
    }),
    prisma.straddleSnapshot.groupBy({
      by: ["expiry"],
      where: {
        symbol,
        timestamp: { gte: start, lte: end },
        expiry: { not: "" },
      },
      _count: { expiry: true },
    }),
  ]);

  const withData: Record<string, number> = {};
  for (const row of storedForDate) {
    const canon = canonicalExpiry(row.expiry);
    withData[canon] = (withData[canon] || 0) + row._count.expiry;
  }
  for (const row of straddleForDate) {
    const canon = canonicalExpiry(row.expiry);
    withData[canon] = (withData[canon] || 0) + row._count.expiry;
  }

  const expiries = sortExpiries(
    [...new Set([...live, ...storedAll, ...demoExpiries()].map(canonicalExpiry))]
  );

  const recommended = pickNearestExpiryForDate(date, expiries, withData);

  return NextResponse.json({
    expiries,
    withData,
    recommended,
    stored: storedAll,
    live,
    date,
    symbol,
    broker: broker.name,
  });
}
