import { NextRequest, NextResponse } from "next/server";
import {
  composeMarketBrief,
  type BriefMode,
} from "@/lib/market-brief/compose";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const modeRaw = sp.get("mode") || "";
  const mode =
    modeRaw === "pre" || modeRaw === "post"
      ? (modeRaw as BriefMode)
      : undefined;
  const date = sp.get("date") || undefined;
  const force = sp.get("refresh") === "1";

  try {
    const payload = await composeMarketBrief({ mode, date, force });
    return NextResponse.json(payload);
  } catch (e) {
    return NextResponse.json(
      {
        ok: false,
        error: e instanceof Error ? e.message : "Market brief failed",
      },
      { status: 500 }
    );
  }
}
