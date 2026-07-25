import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { dayRangeUTC, dayRangeUTCForDate, todayIST } from "@/lib/market-hours";
import { parseOiSymbol } from "@/lib/symbols";
import * as XLSX from "xlsx";

export async function GET(req: NextRequest) {
  const format = req.nextUrl.searchParams.get("format") || "csv";
  const scope = req.nextUrl.searchParams.get("scope");
  const dateParam = req.nextUrl.searchParams.get("date");
  const expiryParam = req.nextUrl.searchParams.get("expiry");
  const symbol = parseOiSymbol(req.nextUrl.searchParams.get("symbol"));

  let where: {
    symbol: string;
    timestamp?: { gte: Date; lte: Date };
    expiry?: string;
  } = { symbol };
  let filename = `${symbol.toLowerCase()}-oi-day`;

  if (scope === "all") {
    if (expiryParam) where.expiry = expiryParam;
    filename = expiryParam
      ? `${symbol.toLowerCase()}-oi-all-${expiryParam}`
      : `${symbol.toLowerCase()}-oi-all-history`;
  } else if (dateParam) {
    const { start, end } = dayRangeUTCForDate(dateParam);
    where.timestamp = { gte: start, lte: end };
    if (expiryParam) where.expiry = expiryParam;
    filename = `${symbol.toLowerCase()}-oi-${dateParam}${expiryParam ? `-${expiryParam}` : ""}`;
  } else {
    const { start, end } = dayRangeUTC();
    where.timestamp = { gte: start, lte: end };
    if (expiryParam) where.expiry = expiryParam;
    filename = `${symbol.toLowerCase()}-oi-${todayIST()}${expiryParam ? `-${expiryParam}` : ""}`;
  }

  const rows = await prisma.oiSnapshot.findMany({
    where,
    orderBy: { timestamp: "asc" },
  });

  const data = rows.map((r) => ({
    timestamp: r.timestamp.toISOString(),
    symbol: r.symbol,
    nifty_spot: r.niftySpot,
    total_call_oi: r.totalCallOi,
    total_put_oi: r.totalPutOi,
    call_oi_change: r.callOiChange,
    put_oi_change: r.putOiChange,
    net_oi_flow: r.netOiFlow,
    net_oi_flow_pct: r.netOiFlowPct,
    pcr: r.pcr,
    pcr_change: r.pcrChange,
    spot_move: r.spotMove,
    spot_move_pct: r.spotMovePct,
    bull_score: r.bullScore,
    bear_score: r.bearScore,
    market_bias: r.marketBias,
  }));

  if (format === "xlsx") {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(data);
    XLSX.utils.book_append_sheet(wb, ws, "OI Snapshots");
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    return new NextResponse(buf, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}.xlsx"`,
      },
    });
  }

  const cols = [
    "timestamp",
    "nifty_spot",
    "total_call_oi",
    "total_put_oi",
    "call_oi_change",
    "put_oi_change",
    "net_oi_flow",
    "net_oi_flow_pct",
    "pcr",
    "pcr_change",
    "spot_move",
    "spot_move_pct",
    "bull_score",
    "bear_score",
    "market_bias",
  ];
  const header = cols.join(",");
  const body = data.map((r) => cols.map((k) => r[k as keyof typeof r] ?? "").join(",")).join("\n");
  return new NextResponse(data.length ? `${header}\n${body}` : header, {
    headers: {
      "Content-Type": "text/csv",
      "Content-Disposition": `attachment; filename="${filename}.csv"`,
    },
  });
}
