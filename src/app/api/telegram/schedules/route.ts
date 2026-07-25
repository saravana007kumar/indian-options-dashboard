import { NextRequest, NextResponse } from "next/server";
import {
  listSchedulesWithNextRun,
  resetScheduleOverrides,
  updateScheduleOverrides,
} from "@/lib/telegram-schedule-store";
import { nextRunIso } from "@/lib/telegram-schedules";

export const dynamic = "force-dynamic";

function maskToken(token: string): string {
  if (!token) return "";
  if (token.length < 12) return "••••";
  return `${token.slice(0, 6)}…${token.slice(-4)}`;
}

export async function GET() {
  const token = process.env.TELEGRAM_BOT_TOKEN || "";
  const channel = process.env.TELEGRAM_CHANNEL_ID || "";
  const cronSecret = Boolean(process.env.CRON_SECRET);

  const schedules = listSchedulesWithNextRun();

  return NextResponse.json({
    ok: true,
    telegram: {
      configured: Boolean(token && channel),
      tokenConfigured: Boolean(token),
      tokenPreview: maskToken(token),
      channel: channel || null,
      cronSecretConfigured: cronSecret,
    },
    note:
      "Edit the time below and Save. Python bot (`python main.py run`) reloads times every few minutes — or restart it after saving.",
    schedules,
    serverTimeIst: new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      dateStyle: "medium",
      timeStyle: "medium",
      hour12: false,
    }).format(new Date()),
  });
}

export async function PUT(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      reset?: boolean;
      schedules?: Array<{
        id: string;
        hour?: number;
        minute?: number;
        enabled?: boolean;
        time?: string; // "HH:MM"
      }>;
    };

    if (body.reset) {
      const schedules = resetScheduleOverrides().map((s) => ({
        ...s,
        nextRun: nextRunIso(s),
      }));
      return NextResponse.json({ ok: true, schedules, reset: true });
    }

    const updates = (body.schedules || []).map((s) => {
      let hour = s.hour;
      let minute = s.minute;
      if (s.time && /^\d{1,2}:\d{2}$/.test(s.time)) {
        const [h, m] = s.time.split(":").map(Number);
        hour = h;
        minute = m;
      }
      return {
        id: s.id,
        hour,
        minute,
        enabled: s.enabled,
      };
    });

    if (!updates.length) {
      return NextResponse.json(
        { ok: false, error: "No schedule updates provided" },
        { status: 400 }
      );
    }

    const schedules = updateScheduleOverrides(updates).map((s) => ({
      ...s,
      nextRun: nextRunIso(s),
    }));

    return NextResponse.json({ ok: true, schedules });
  } catch (e) {
    return NextResponse.json(
      {
        ok: false,
        error: e instanceof Error ? e.message : "Failed to update schedules",
      },
      { status: 500 }
    );
  }
}
