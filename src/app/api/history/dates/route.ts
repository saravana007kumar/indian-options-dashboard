import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { formatISTDate } from "@/lib/market-hours";
import { parseOiSymbol } from "@/lib/symbols";

export async function GET(req: NextRequest) {
  const symbol = parseOiSymbol(req.nextUrl.searchParams.get("symbol"));
  const rows = await prisma.oiSnapshot.findMany({
    where: { symbol },
    select: { timestamp: true },
    orderBy: { timestamp: "desc" },
  });

  const counts = new Map<string, number>();
  for (const row of rows) {
    const date = formatISTDate(row.timestamp);
    counts.set(date, (counts.get(date) || 0) + 1);
  }

  const dates = [...counts.entries()]
    .map(([date, count]) => ({ date, count }))
    .sort((a, b) => b.date.localeCompare(a.date));

  return NextResponse.json({ dates, totalSnapshots: rows.length, symbol });
}
