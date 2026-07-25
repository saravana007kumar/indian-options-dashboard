import { NextRequest, NextResponse } from "next/server";
import { runMomentumTelegram } from "@/lib/momentum-telegram";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorize(req: NextRequest): boolean {
  const secret = req.headers.get("authorization")?.replace("Bearer ", "");
  const cronSecret = process.env.CRON_SECRET || "";
  if (!cronSecret) return process.env.NODE_ENV !== "production";
  return secret === cronSecret || req.nextUrl.searchParams.get("key") === cronSecret;
}

export async function GET(req: NextRequest) {
  if (!authorize(req)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const sp = req.nextUrl.searchParams;
  try {
    const result = await runMomentumTelegram({
      mode: sp.get("mode") || "nifty500",
      slot: sp.get("slot") || "manual",
      limit: Number(sp.get("limit") || "15"),
      dryRun: sp.get("dry") === "1",
      forceRefresh: sp.get("refresh") !== "0",
    });

    if (!result.ok) {
      return NextResponse.json(result, { status: 502 });
    }
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json(
      {
        ok: false,
        error: e instanceof Error ? e.message : "Momentum telegram cron failed",
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  return GET(req);
}
