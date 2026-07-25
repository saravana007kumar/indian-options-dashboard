import fs from "fs";
import path from "path";
import {
  TELEGRAM_SCHEDULES,
  nextRunIso,
  type TelegramSchedule,
} from "@/lib/telegram-schedules";

export type ScheduleOverride = {
  hour?: number;
  minute?: number;
  enabled?: boolean;
};

type StoreShape = {
  updatedAt: string;
  overrides: Record<string, ScheduleOverride>;
};

const STORE_PATH = path.join(
  process.cwd(),
  "data",
  "telegram-schedule-overrides.json"
);

function readStore(): StoreShape {
  try {
    if (!fs.existsSync(STORE_PATH)) {
      return { updatedAt: "", overrides: {} };
    }
    const raw = JSON.parse(fs.readFileSync(STORE_PATH, "utf8")) as StoreShape;
    return {
      updatedAt: raw.updatedAt || "",
      overrides: raw.overrides || {},
    };
  } catch {
    return { updatedAt: "", overrides: {} };
  }
}

function writeStore(store: StoreShape) {
  fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
  fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2));
}

function clampHour(n: number) {
  return Math.max(0, Math.min(23, Math.round(n)));
}

function clampMinute(n: number) {
  return Math.max(0, Math.min(59, Math.round(n)));
}

function whenLabel(dayOfWeek: string, hour: number, minute: number) {
  const hh = String(hour).padStart(2, "0");
  const mm = String(minute).padStart(2, "0");
  const days = dayOfWeek === "mon-fri" ? "Mon–Fri" : "Daily";
  return `${days} ${hh}:${mm} IST`;
}

export function listResolvedSchedules(): TelegramSchedule[] {
  const { overrides } = readStore();
  return TELEGRAM_SCHEDULES.map((base) => {
    const o = overrides[base.id] || {};
    const hour = o.hour != null ? clampHour(o.hour) : base.hour;
    const minute = o.minute != null ? clampMinute(o.minute) : base.minute;
    const enabled = o.enabled != null ? Boolean(o.enabled) : base.enabled;
    return {
      ...base,
      hour,
      minute,
      enabled,
      when: whenLabel(base.dayOfWeek, hour, minute),
    };
  });
}

export function getResolvedScheduleById(
  id: string
): TelegramSchedule | undefined {
  return listResolvedSchedules().find((s) => s.id === id);
}

export function listSchedulesWithNextRun() {
  return listResolvedSchedules().map((s) => ({
    ...s,
    nextRun: nextRunIso(s),
  }));
}

export function updateScheduleOverrides(
  updates: Array<{
    id: string;
    hour?: number;
    minute?: number;
    enabled?: boolean;
  }>
): TelegramSchedule[] {
  const store = readStore();
  for (const u of updates) {
    const base = TELEGRAM_SCHEDULES.find((s) => s.id === u.id);
    if (!base) continue;
    const prev = store.overrides[u.id] || {};
    const next: ScheduleOverride = { ...prev };
    if (u.hour != null) next.hour = clampHour(u.hour);
    if (u.minute != null) next.minute = clampMinute(u.minute);
    if (u.enabled != null) next.enabled = Boolean(u.enabled);
    store.overrides[u.id] = next;
  }
  store.updatedAt = new Date().toISOString();
  writeStore(store);
  return listResolvedSchedules();
}

export function resetScheduleOverrides(): TelegramSchedule[] {
  writeStore({ updatedAt: new Date().toISOString(), overrides: {} });
  return listResolvedSchedules();
}
