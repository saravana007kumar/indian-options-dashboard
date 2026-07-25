import { loadHourlyRows, mean, median, type HourlyRow } from "./hourly-straddle";
import { toIST } from "./market-hours";

const TIME_BUCKETS = ["09:30", "10:30", "11:30", "12:30", "13:30", "14:30", "15:25"];
const EOD_TIME = "15:25";

export type AnalogDay = {
  date: string;
  dte: number;
  time: string;
  premiumThen: number;
  distance: number;
  eodPremium: number | null;
  eodChange: number | null;
  eodChangePct: number | null;
  spot: number | null;
  vix: number | null;
};

export type EodProjection = {
  ok: boolean;
  error?: string;
  symbol: string;
  currentPremium: number;
  currentTime: string;
  timeBucket: string;
  dte: number;
  analogsUsed: number;
  projectedEodMedian: number | null;
  projectedEodMean: number | null;
  projectedEodP25: number | null;
  projectedEodP75: number | null;
  expectedChange: number | null;
  expectedChangePct: number | null;
  settleBias: "Higher" | "Lower" | "Flat" | "N/A";
  hitRateHigher: number | null;
  hitRateLower: number | null;
  analogs: AnalogDay[];
};

function nearestTimeBucket(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const mins = h * 60 + m;
  let best = TIME_BUCKETS[0];
  let bestDist = Infinity;
  for (const t of TIME_BUCKETS) {
    const [th, tm] = t.split(":").map(Number);
    const dist = Math.abs(th * 60 + tm - mins);
    if (dist < bestDist) {
      bestDist = dist;
      best = t;
    }
  }
  return best;
}

function nowIstTime(): string {
  const ist = toIST(new Date());
  const h = String(ist.getUTCHours()).padStart(2, "0");
  const m = String(ist.getUTCMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const w = idx - lo;
  return sorted[lo] * (1 - w) + sorted[hi] * w;
}

function eodForDate(rows: HourlyRow[], symbol: string, date: string): number | null {
  const day = rows.filter((r) => r.symbol === symbol && r.date === date);
  if (!day.length) return null;
  const eod = day.find((r) => r.time === EOD_TIME);
  if (eod) return eod.premium;
  // last stamp of day
  day.sort((a, b) => a.time.localeCompare(b.time));
  return day[day.length - 1]?.premium ?? null;
}

export function projectEodFromHistory(input: {
  premium: number;
  dte?: number;
  time?: string;
  symbol?: string;
  nearestN?: number;
  maxDistancePct?: number;
}): EodProjection {
  const symbol = input.symbol || "NIFTY";
  const currentPremium = input.premium;
  const currentTime = input.time || nowIstTime();
  const timeBucket = nearestTimeBucket(currentTime);
  const nearestN = Math.min(40, Math.max(5, input.nearestN ?? 20));
  const maxDistancePct = input.maxDistancePct ?? 15; // within ±15% of current

  const empty = (error: string): EodProjection => ({
    ok: false,
    error,
    symbol,
    currentPremium,
    currentTime,
    timeBucket,
    dte: input.dte ?? 0,
    analogsUsed: 0,
    projectedEodMedian: null,
    projectedEodMean: null,
    projectedEodP25: null,
    projectedEodP75: null,
    expectedChange: null,
    expectedChangePct: null,
    settleBias: "N/A",
    hitRateHigher: null,
    hitRateLower: null,
    analogs: [],
  });

  if (!currentPremium || currentPremium <= 0) {
    return empty("Need a current ATM straddle premium to project EOD.");
  }

  const rows = loadHourlyRows().filter((r) => r.symbol === symbol);
  if (!rows.length) {
    return empty("Historical hourly straddle CSV not found.");
  }

  const dte = input.dte != null && Number.isFinite(input.dte) ? Math.round(input.dte) : null;

  // Same clock time; prefer same DTE, else allow nearby DTE
  let pool = rows.filter((r) => r.time === timeBucket && r.time !== EOD_TIME);
  // If asking at EOD already, use 14:30 as "now" analog
  if (timeBucket === EOD_TIME) {
    pool = rows.filter((r) => r.time === "14:30");
  }

  if (dte != null) {
    const sameDte = pool.filter((r) => r.dte === dte);
    if (sameDte.length >= 8) pool = sameDte;
    else {
      const near = pool.filter((r) => Math.abs(r.dte - dte) <= 1);
      if (near.length >= 8) pool = near;
    }
  }

  const scored = pool
    .map((r) => ({
      row: r,
      distance: Math.abs(r.premium - currentPremium),
      distancePct: (Math.abs(r.premium - currentPremium) / currentPremium) * 100,
    }))
    .filter((x) => x.distancePct <= maxDistancePct)
    .sort((a, b) => a.distance - b.distance || b.row.date.localeCompare(a.row.date));

  const top = scored.slice(0, nearestN);
  if (!top.length) {
    return empty(
      `No historical analogs within ±${maxDistancePct}% of premium ${currentPremium} at ${timeBucket}.`
    );
  }

  const analogs: AnalogDay[] = top.map(({ row, distance }) => {
    const eodPremium = eodForDate(rows, symbol, row.date);
    const eodChange = eodPremium != null ? eodPremium - row.premium : null;
    const eodChangePct =
      eodPremium != null && row.premium > 0 ? ((eodPremium - row.premium) / row.premium) * 100 : null;
    return {
      date: row.date,
      dte: row.dte,
      time: row.time,
      premiumThen: Math.round(row.premium * 100) / 100,
      distance: Math.round(distance * 100) / 100,
      eodPremium: eodPremium != null ? Math.round(eodPremium * 100) / 100 : null,
      eodChange: eodChange != null ? Math.round(eodChange * 100) / 100 : null,
      eodChangePct: eodChangePct != null ? Math.round(eodChangePct * 10) / 10 : null,
      spot: row.spot,
      vix: row.vix,
    };
  });

  const eodVals = analogs.map((a) => a.eodPremium).filter((v): v is number => v != null);
  if (!eodVals.length) {
    return empty("Analogs found but no EOD (15:25) premiums available.");
  }

  const sorted = [...eodVals].sort((a, b) => a - b);
  const projectedEodMedian = Math.round(median(eodVals) * 100) / 100;
  const projectedEodMean = Math.round(mean(eodVals) * 100) / 100;
  const projectedEodP25 = Math.round(percentile(sorted, 0.25) * 100) / 100;
  const projectedEodP75 = Math.round(percentile(sorted, 0.75) * 100) / 100;
  const expectedChange = Math.round((projectedEodMedian - currentPremium) * 100) / 100;
  const expectedChangePct = Math.round((expectedChange / currentPremium) * 1000) / 10;

  const higher = analogs.filter((a) => a.eodPremium != null && a.eodPremium > a.premiumThen).length;
  const lower = analogs.filter((a) => a.eodPremium != null && a.eodPremium < a.premiumThen).length;
  const n = higher + lower || 1;

  let settleBias: EodProjection["settleBias"] = "Flat";
  if (expectedChangePct > 2) settleBias = "Higher";
  else if (expectedChangePct < -2) settleBias = "Lower";

  return {
    ok: true,
    symbol,
    currentPremium,
    currentTime,
    timeBucket,
    dte: dte ?? top[0].row.dte,
    analogsUsed: analogs.length,
    projectedEodMedian,
    projectedEodMean,
    projectedEodP25,
    projectedEodP75,
    expectedChange,
    expectedChangePct,
    settleBias,
    hitRateHigher: Math.round((higher / n) * 100),
    hitRateLower: Math.round((lower / n) * 100),
    analogs,
  };
}
