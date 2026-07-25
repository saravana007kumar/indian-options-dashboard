import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { expiriesMatch } from "@/lib/expiry-utils";
import { dayRangeUTC, dayRangeUTCForDate, todayIST } from "@/lib/market-hours";
import { dayAnalytics, buildProbabilityTables } from "@/lib/statistics";
import { parseStrikeFilter, remapSnapshotsForStrike } from "@/lib/strike-filter";
import { parseOiSymbol } from "@/lib/symbols";

export async function GET(req: NextRequest) {
  const dateParam = req.nextUrl.searchParams.get("date");
  const expiryParam = req.nextUrl.searchParams.get("expiry");
  const symbol = parseOiSymbol(req.nextUrl.searchParams.get("symbol"));
  const strikeFilter = parseStrikeFilter(req.nextUrl.searchParams.get("strike"));
  const date = dateParam || todayIST();
  const { start, end } = dateParam ? dayRangeUTCForDate(date) : dayRangeUTC();

  const rawAll = await prisma.oiSnapshot.findMany({
    where: { symbol, timestamp: { gte: start, lte: end } },
    orderBy: { timestamp: "asc" },
    include: { strikes: true },
  });

  const raw = expiryParam
    ? rawAll.filter((s) => expiriesMatch(s.expiry, expiryParam))
    : rawAll;

  const { snapshots, strikeDataAvailable } = remapSnapshotsForStrike(raw, strikeFilter);
  const latest = snapshots[snapshots.length - 1] || null;

  return NextResponse.json({
    date,
    symbol,
    expiry: expiryParam || latest?.expiry || null,
    strike: strikeFilter,
    strikeDataAvailable,
    isToday: date === todayIST(),
    snapshots,
    latest,
    analytics: dayAnalytics(snapshots),
    probabilities: buildProbabilityTables(snapshots),
    count: snapshots.length,
  });
}
