import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { dayRangeUTC } from "@/lib/market-hours";
import { dayAnalytics, buildProbabilityTables } from "@/lib/statistics";

export async function GET() {
  const { start, end } = dayRangeUTC();
  const snapshots = await prisma.oiSnapshot.findMany({
    where: { timestamp: { gte: start, lte: end } },
    orderBy: { timestamp: "asc" },
  });
  return NextResponse.json({
    analytics: dayAnalytics(snapshots),
    probabilities: buildProbabilityTables(snapshots),
  });
}
