import type { UniverseMode } from "@/lib/scanner-universe";

export type TelegramScheduleAction =
  | "momentum_week_breakouts"
  | "market_brief";

export type TelegramSchedule = {
  id: string;
  name: string;
  description: string;
  when: string;
  dayOfWeek: "mon-fri" | "daily";
  hour: number;
  minute: number;
  timezone: "Asia/Kolkata";
  action: TelegramScheduleAction;
  /** Momentum scanner universe */
  mode?: UniverseMode;
  /** Momentum slot open|close|manual OR brief pre|post */
  slot?: string;
  limit?: number;
  briefMode?: "pre" | "post";
  enabled: boolean;
  runner: string;
};

/** Canonical Telegram auto-post jobs (fired by Python bot scheduler / cron). */
export const TELEGRAM_SCHEDULES: TelegramSchedule[] = [
  {
    id: "market_brief_pre",
    name: "Pre-Market Bias",
    description:
      "Bullish / bearish / neutral pre-open brief with FII-DII, ADRs, levels, VIX, macros.",
    when: "Mon–Fri 08:50 IST",
    dayOfWeek: "mon-fri",
    hour: 8,
    minute: 50,
    timezone: "Asia/Kolkata",
    action: "market_brief",
    briefMode: "pre",
    slot: "pre",
    enabled: true,
    runner: "python main.py run (1-telegrambot)",
  },
  {
    id: "market_brief_post",
    name: "Post-Market Bias",
    description:
      "Close wrap with bias + ADRs, OI walls, flows — ready for next session.",
    when: "Mon–Fri 15:45 IST",
    dayOfWeek: "mon-fri",
    hour: 15,
    minute: 45,
    timezone: "Asia/Kolkata",
    action: "market_brief",
    briefMode: "post",
    slot: "post",
    enabled: true,
    runner: "python main.py run (1-telegrambot)",
  },
  {
    id: "week_breakouts_open",
    name: "Weekly Breakouts — Morning",
    description:
      "Posts Nifty 500 stocks at/above the 5-day week high from Momentum Scanner.",
    when: "Mon–Fri 09:20 IST",
    dayOfWeek: "mon-fri",
    hour: 9,
    minute: 20,
    timezone: "Asia/Kolkata",
    action: "momentum_week_breakouts",
    mode: "nifty500",
    slot: "open",
    limit: 15,
    enabled: true,
    runner: "python main.py run (1-telegrambot)",
  },
  {
    id: "week_breakouts_close",
    name: "Weekly Breakouts — Afternoon",
    description:
      "Same weekly-breakout scan near market close for the afternoon channel update.",
    when: "Mon–Fri 15:00 IST",
    dayOfWeek: "mon-fri",
    hour: 15,
    minute: 0,
    timezone: "Asia/Kolkata",
    action: "momentum_week_breakouts",
    mode: "nifty500",
    slot: "close",
    limit: 15,
    enabled: true,
    runner: "python main.py run (1-telegrambot)",
  },
];

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function istParts(d = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
    hour12: false,
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || "";
  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    hour: Number(get("hour")),
    minute: Number(get("minute")),
    second: Number(get("second")),
    weekday: get("weekday"),
    weekdayNum: WEEKDAY_MAP[get("weekday")] ?? 0,
  };
}

/** Approximate next fire time in IST for display (Mon–Fri jobs). */
export function nextRunIso(schedule: TelegramSchedule, from = new Date()): string {
  const now = istParts(from);
  for (let add = 0; add < 14; add++) {
    const probe = new Date(from.getTime() + add * 86400000);
    const p = istParts(probe);
    const isWeekday = p.weekdayNum >= 1 && p.weekdayNum <= 5;
    if (schedule.dayOfWeek === "mon-fri" && !isWeekday) continue;

    const sameDay = add === 0;
    const pastToday =
      sameDay &&
      (now.hour > schedule.hour ||
        (now.hour === schedule.hour && now.minute >= schedule.minute));
    if (pastToday) continue;

    const y = String(p.year);
    const m = String(p.month).padStart(2, "0");
    const d = String(p.day).padStart(2, "0");
    const hh = String(schedule.hour).padStart(2, "0");
    const mm = String(schedule.minute).padStart(2, "0");
    return `${y}-${m}-${d}T${hh}:${mm}:00+05:30`;
  }
  return "";
}

export function getScheduleById(id: string): TelegramSchedule | undefined {
  return TELEGRAM_SCHEDULES.find((s) => s.id === id);
}
