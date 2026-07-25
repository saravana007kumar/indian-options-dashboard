import { NextRequest, NextResponse } from "next/server";
import { backfillKiteHistory } from "@/lib/kite-backfill";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const url = new URL(req.url);
  const from = url.searchParams.get("from") || undefined;
  const to = url.searchParams.get("to") || undefined;
  const keep = url.searchParams.get("keep") === "1";
  const noHourly = url.searchParams.get("noHourly") === "1";
  const window = url.searchParams.get("window");
  const symbolRaw = (url.searchParams.get("symbol") || "NIFTY").toUpperCase();

  try {
    const result = await backfillKiteHistory({
      from,
      to,
      replace: !keep,
      hourly: !noHourly,
      strikeWindow: window ? Number(window) : 21,
      symbol: symbolRaw === "SENSEX" ? "SENSEX" : "NIFTY",
    });
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "backfill_failed" },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  return POST(req);
}
