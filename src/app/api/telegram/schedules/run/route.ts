import { NextRequest, NextResponse } from "next/server";
import { getResolvedScheduleById } from "@/lib/telegram-schedule-store";
import { composeMarketBrief } from "@/lib/market-brief/compose";
import { runMomentumTelegram } from "@/lib/momentum-telegram";
import { sendTelegramMessage } from "@/lib/telegram";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      scheduleId?: string;
      dry?: boolean;
      mode?: string;
      slot?: string;
      limit?: number;
      briefMode?: "pre" | "post";
    };

    const schedule = body.scheduleId
      ? getResolvedScheduleById(body.scheduleId)
      : undefined;

    if (body.scheduleId && !schedule) {
      return NextResponse.json(
        { ok: false, error: `Unknown schedule: ${body.scheduleId}` },
        { status: 404 }
      );
    }

    const dryRun = body.dry !== false;
    const action = schedule?.action || "momentum_week_breakouts";

    if (action === "market_brief") {
      const briefMode =
        body.briefMode ||
        schedule?.briefMode ||
        (schedule?.slot === "post" ? "post" : "pre");
      const brief = await composeMarketBrief({
        mode: briefMode,
        force: true,
      });

      if (dryRun) {
        return NextResponse.json({
          ok: true,
          dryRun: true,
          scheduleId: schedule?.id || null,
          action,
          mode: briefMode,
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
        scheduleId: schedule?.id || null,
        action,
        mode: briefMode,
        bias: brief.verdict.bias,
        score: brief.verdict.score,
        messageId: sent.messageId,
        preview: brief.telegramText,
        verdict: brief.verdict,
      });
    }

    const result = await runMomentumTelegram({
      mode: body.mode || schedule?.mode || "nifty500",
      slot: body.slot || schedule?.slot || "manual",
      limit: body.limit ?? schedule?.limit ?? 15,
      dryRun,
      forceRefresh: true,
    });

    if (!result.ok) {
      return NextResponse.json(result, { status: 502 });
    }
    return NextResponse.json({
      ...result,
      scheduleId: schedule?.id || null,
      action,
    });
  } catch (e) {
    return NextResponse.json(
      {
        ok: false,
        error: e instanceof Error ? e.message : "Schedule run failed",
      },
      { status: 500 }
    );
  }
}
