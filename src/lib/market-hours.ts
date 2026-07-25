/** NSE market hours — 3-minute snapshot slots in IST */

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function toIST(date = new Date()): Date {
  return new Date(date.getTime() + IST_OFFSET_MS);
}

export function fromISTParts(h: number, m: number, base = new Date()): Date {
  const ist = toIST(base);
  ist.setUTCHours(h, m, 0, 0);
  return new Date(ist.getTime() - IST_OFFSET_MS);
}

export const MARKET_OPEN_MINS = 9 * 60 + 15;
export const MARKET_CLOSE_MINS = 15 * 60 + 30;

/** Minutes since midnight in IST (0–1439). */
export function istMinutesOfDay(d: Date): number {
  const ist = toIST(d);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

/** True if timestamp falls in NSE cash session 09:15–15:30 IST (ignores weekend). */
export function isWithinMarketSession(d: Date): boolean {
  const mins = istMinutesOfDay(d);
  return mins >= MARKET_OPEN_MINS && mins <= MARKET_CLOSE_MINS;
}

export function isMarketOpen(now = new Date()): boolean {
  const ist = toIST(now);
  const day = ist.getUTCDay();
  if (day === 0 || day === 6) return false;
  return isWithinMarketSession(now);
}

/** Round current time down to nearest 3-min slot in IST */
export function currentSnapshotSlot(now = new Date()): Date {
  const ist = toIST(now);
  let h = ist.getUTCHours();
  let m = ist.getUTCMinutes();
  m = Math.floor(m / 3) * 3;
  return fromISTParts(h, m, now);
}

export function todaySlots(now = new Date()): Date[] {
  const slots: Date[] = [];
  for (let h = 9; h <= 15; h++) {
    const startM = h === 9 ? 15 : 0;
    const endM = h === 15 ? 30 : 57;
    for (let m = startM; m <= endM; m += 3) {
      if (h === 15 && m > 30) break;
      slots.push(fromISTParts(h, m, now));
    }
  }
  return slots;
}

/** 3-minute slots for any IST calendar day (YYYY-MM-DD) */
export function slotsForDate(dateStr: string): Date[] {
  const [y, mo, d] = dateStr.split("-").map(Number);
  if (!y || !mo || !d) return todaySlots();
  const anchor = new Date(Date.UTC(y, mo - 1, d, 12, 0, 0));
  return todaySlots(anchor);
}

/** Most recent Friday on or before today (IST) */
export function lastFridayIST(from = new Date()): string {
  const ist = toIST(from);
  const day = ist.getUTCDay();
  const daysBack = day >= 5 ? day - 5 : day + 2;
  const friday = new Date(from.getTime() - daysBack * 86_400_000);
  return formatISTDate(friday);
}

export function dayRangeUTC(now = new Date()): { start: Date; end: Date } {
  const start = fromISTParts(0, 0, now);
  const end = fromISTParts(23, 59, now);
  return { start, end };
}

/** IST calendar date as YYYY-MM-DD */
export function formatISTDate(d: Date): string {
  const ist = toIST(d);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const day = String(ist.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function todayIST(): string {
  return formatISTDate(new Date());
}

/** UTC range for a specific IST calendar day (YYYY-MM-DD) */
export function dayRangeUTCForDate(dateStr: string): { start: Date; end: Date } {
  const [y, mo, d] = dateStr.split("-").map(Number);
  if (!y || !mo || !d) return dayRangeUTC();
  const anchor = new Date(Date.UTC(y, mo - 1, d, 12, 0, 0));
  return {
    start: fromISTParts(0, 0, anchor),
    end: fromISTParts(23, 59, anchor),
  };
}
