import { NextRequest, NextResponse } from "next/server";
import { composeMarketBrief, type BriefMode } from "@/lib/market-brief/compose";
import { sendTelegramMessage } from "@/lib/telegram";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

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
  const modeRaw = sp.get("mode") || "pre";
  const mode: BriefMode = modeRaw === "post" ? "post" : "pre";
  const dryRun = sp.get("dry") === "1";
  const force = sp.get("refresh") !== "0";
  const date = sp.get("date") || undefined;

  try {
    const brief = await composeMarketBrief({ mode, date, force });
    if (dryRun) {
      return NextResponse.json({
        ok: true,
        dryRun: true,
        mode,
        bias: brief.verdict.bias,
        score: brief.verdict.score,
        preview: brief.telegramText,
        verdict: brief.verdict,
      });
    }

    const sent = await sendTelegramMessage(brief.telegramText);
    if (!sent.ok) {
      return NextResponse.json(
        { ok: false, error: sent.error, bias: brief.verdict.bias },
        { status: 502 }
      );
    }

    return NextResponse.json({
      ok: true,
      mode,
      bias: brief.verdict.bias,
      score: brief.verdict.score,
      messageId: sent.messageId,
      verdict: brief.verdict,
    });
  } catch (e) {
    return NextResponse.json(
      {
        ok: false,
        error: e instanceof Error ? e.message : "Market brief telegram failed",
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  return GET(req);
}
