import { KiteClient, type KiteCandle } from "@/lib/kite";
import { prisma } from "@/lib/db";
import { loadHourlyRows } from "@/lib/hourly-straddle";
import {
  dayRangeUTCForDate,
  formatISTDate,
  isWithinMarketSession,
} from "@/lib/market-hours";
import { loadStraddleSeries, resolveWeeklyExpiryByDay } from "@/lib/straddle";
import {
  expiriesMatch,
  nextWeeklyExpiryLabel,
  yearsToExpiryLabel,
} from "@/lib/expiry-utils";
import { yearsToWeeklyExpiry } from "@/lib/trades/bs";
import { loadKiteHistoricalStraddle } from "@/lib/kite-straddle-history";
import type { OverlayPoint, Ohlc, ChartTfId } from "./chart-terminal-shared";
import {
  resolveChartTf,
  valuesToOhlc,
} from "./chart-terminal-shared";

export type { OverlayPoint, ChartTfId } from "./chart-terminal-shared";
export {
  normalizeOverlay,
  CHART_TIMEFRAMES,
  resolveChartTf,
} from "./chart-terminal-shared";

const NIFTY_TOKEN = 256265;
const VIX_TOKEN = 264969;

function resolveSpotToken(
  kite: KiteClient,
  symbol: string
): { token: number; label: string } | null {
  if (symbol.toUpperCase() === "SENSEX") {
    const sensex =
      kite.getInstrument("BSE", "SENSEX") ||
      kite.getInstrument("BSE", "SENSEX 30");
    if (!sensex) return null;
    return { token: sensex.instrument_token, label: "SENSEX" };
  }
  return { token: NIFTY_TOKEN, label: "NIFTY" };
}

export type OverlaySeries = {
  date: string;
  from?: string;
  to?: string;
  range: "intraday" | "history";
  interval?: string;
  timeframe?: string;
  symbol: string;
  expiry: string | null;
  kiteConnected: boolean;
  points: OverlayPoint[];
  latest: OverlayPoint | null;
  note: string;
};

function istLabel(d: Date, withDate = false): string {
  if (withDate) {
    return d.toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  }
  return d.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function istDate(d: Date): string {
  return d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function bucketKey(d: Date, bucketMin = 1): number {
  const ms = d.getTime();
  const step = bucketMin * 60_000;
  return Math.floor(ms / step) * step;
}

export function addDaysIST(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0));
  return dt.toISOString().slice(0, 10);
}

/** Brenner–Subrahmanyam ATM IV approx from straddle premium → %. */
function ivFromStraddle(
  spot: number,
  straddle: number,
  asOf: Date,
  expiryLabel?: string | null
): number | null {
  if (spot <= 0 || straddle <= 0) return null;
  const t = expiryLabel
    ? yearsToExpiryLabel(asOf, expiryLabel)
    : yearsToWeeklyExpiry(asOf);
  const denom = spot * Math.sqrt(t) * 0.79788456;
  if (denom <= 0) return null;
  const iv = straddle / denom;
  if (!Number.isFinite(iv) || iv <= 0 || iv > 5) return null;
  return iv * 100;
}

function nearest<T extends { ts: number }>(
  arr: T[],
  ts: number,
  maxDiffMs = 3 * 60_000
): T | null {
  if (!arr.length) return null;
  let best = arr[0];
  let bestD = Math.abs(best.ts - ts);
  for (const x of arr) {
    const d = Math.abs(x.ts - ts);
    if (d < bestD) {
      best = x;
      bestD = d;
    }
  }
  return bestD <= maxDiffMs ? best : null;
}

function inSessionOnDate(ts: number, dateStr: string): boolean {
  const d = new Date(ts);
  return formatISTDate(d) === dateStr && isWithinMarketSession(d);
}

/** Carry last known close forward for line charts. Never invent fake OHLC candles. */
function forwardFillPoints(points: OverlayPoint[]): OverlayPoint[] {
  let spot: number | null = null;
  let straddle: number | null = null;
  let ce: number | null = null;
  let pe: number | null = null;
  let vix: number | null = null;
  let iv: number | null = null;

  return points.map((p) => {
    if (p.spot != null) spot = p.spot;
    if (p.straddle != null) straddle = p.straddle;
    if (p.ce != null) ce = p.ce;
    if (p.pe != null) pe = p.pe;
    if (p.vix != null) vix = p.vix;
    if (p.iv != null) iv = p.iv;

    return {
      ...p,
      spot: p.spot ?? spot,
      straddle: p.straddle ?? straddle,
      ce: p.ce ?? ce,
      pe: p.pe ?? pe,
      vix: p.vix ?? vix,
      iv: p.iv ?? iv,
      vixPct: p.vix ?? vix,
      spotOhlc: p.spotOhlc ?? null,
      straddleOhlc: p.straddleOhlc ?? null,
      ceOhlc: p.ceOhlc ?? null,
      peOhlc: p.peOhlc ?? null,
      vixOhlc: p.vixOhlc ?? null,
      ivOhlc: p.ivOhlc ?? null,
    };
  });
}

type CandleMini = {
  ts: number;
  open: number;
  high: number;
  low: number;
  close: number;
};

function kiteToCandles(
  candles: Array<{ time: Date; open: number; high: number; low: number; close: number }>,
  dateFilter?: string
): CandleMini[] {
  return candles
    .map((c) => ({
      ts: c.time.getTime(),
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }))
    .filter((p) =>
      dateFilter ? inSessionOnDate(p.ts, dateFilter) : isWithinMarketSession(new Date(p.ts))
    );
}

function aggregateTicksToOhlc(
  ticks: Array<{ ts: number; value: number }>,
  bucketMin: number
): Map<number, Ohlc> {
  const buckets = new Map<number, number[]>();
  for (const t of ticks) {
    if (!Number.isFinite(t.value)) continue;
    const key = bucketKey(new Date(t.ts), bucketMin);
    const arr = buckets.get(key);
    if (arr) arr.push(t.value);
    else buckets.set(key, [t.value]);
  }
  const out = new Map<number, Ohlc>();
  for (const [k, vals] of buckets) {
    const ohlc = valuesToOhlc(vals);
    if (ohlc) out.set(k, ohlc);
  }
  return out;
}

async function loadStraddleFromDbRange(
  symbol: string,
  from: string,
  to: string
): Promise<
  Array<{
    ts: number;
    spot: number;
    straddle: number;
    ce: number;
    pe: number;
    expiry: string;
  }>
> {
  const { start } = dayRangeUTCForDate(from);
  const { end } = dayRangeUTCForDate(to);
  const rows = await prisma.straddleSnapshot.findMany({
    where: {
      symbol,
      timestamp: { gte: start, lte: end },
      cePrice: { gt: 0 },
      pePrice: { gt: 0 },
    },
    orderBy: { timestamp: "asc" },
    select: {
      timestamp: true,
      spot: true,
      straddlePrice: true,
      cePrice: true,
      pePrice: true,
      expiry: true,
    },
  });

  const weeklyByDay = resolveWeeklyExpiryByDay(
    rows.map((r) => ({ timestamp: r.timestamp, expiry: r.expiry })),
    symbol
  );

  return rows
    .filter((r) => {
      const day = formatISTDate(r.timestamp);
      const want = weeklyByDay.get(day);
      return !!want && !!r.expiry && expiriesMatch(r.expiry, want);
    })
    .map((r) => ({
      ts: r.timestamp.getTime(),
      spot: r.spot,
      straddle: r.straddlePrice,
      ce: r.cePrice,
      pe: r.pePrice,
      expiry: r.expiry,
    }));
}

async function hasDbStraddle(symbol: string, from: string, to: string) {
  const { start } = dayRangeUTCForDate(from);
  const { end } = dayRangeUTCForDate(to);
  const n = await prisma.straddleSnapshot.count({
    where: { symbol, timestamp: { gte: start, lte: end } },
  });
  return n > 0;
}

function loadStraddleFromHourlyCsv(
  symbol: string,
  from: string,
  to: string,
  interval: "day" | "60minute"
): Array<{ ts: number; spot: number; straddle: number; vix: number | null }> {
  // Front-week only: keep minimum DTE per date (weekly, not monthly further out)
  const all = loadHourlyRows().filter(
    (r) =>
      r.symbol.toUpperCase() === symbol.toUpperCase() &&
      r.date >= from &&
      r.date <= to &&
      Number.isFinite(r.premium) &&
      r.dte >= 0 &&
      r.dte <= 6
  );

  const minDteByDate = new Map<string, number>();
  for (const r of all) {
    const cur = minDteByDate.get(r.date);
    if (cur == null || r.dte < cur) minDteByDate.set(r.date, r.dte);
  }

  const rows = all.filter((r) => r.dte === minDteByDate.get(r.date));

  const filtered =
    interval === "day"
      ? rows.filter(
          (r) => r.time === "15:25" || r.time === "15:30" || r.time === "14:30"
        )
      : rows;

  if (interval === "day") {
    const byDate = new Map<string, (typeof filtered)[0]>();
    const prefer = ["15:25", "15:30", "14:30", "13:30"];
    for (const r of filtered) {
      const cur = byDate.get(r.date);
      if (!cur) {
        byDate.set(r.date, r);
        continue;
      }
      const curRank = prefer.indexOf(cur.time);
      const newRank = prefer.indexOf(r.time);
      if (newRank >= 0 && (curRank < 0 || newRank < curRank)) byDate.set(r.date, r);
    }
    return [...byDate.values()].map((r) => {
      const [hh, mm] = (r.time || "15:25").split(":").map(Number);
      const [y, m, d] = r.date.split("-").map(Number);
      const ts = Date.UTC(y, m - 1, d, hh || 15, mm || 25, 0) - 5.5 * 3600 * 1000;
      return { ts, spot: r.spot ?? 0, straddle: r.premium, vix: r.vix };
    });
  }

  return filtered.map((r) => {
    const [hh, mm] = (r.time || "09:30").split(":").map(Number);
    const [y, m, d] = r.date.split("-").map(Number);
    const ts = Date.UTC(y, m - 1, d, hh || 9, mm || 30, 0) - 5.5 * 3600 * 1000;
    return { ts, spot: r.spot ?? 0, straddle: r.premium, vix: r.vix };
  });
}

export async function buildOverlaySeries(opts: {
  date: string;
  symbol?: string;
  expiry?: string;
  timeframe?: ChartTfId | string;
}): Promise<OverlaySeries> {
  const symbol = opts.symbol || "NIFTY";
  const tf = resolveChartTf(opts.timeframe || "5m");
  const bucketMin = Math.max(1, tf.minutes);
  const kite = new KiteClient();
  const kiteConnected = kite.hasSession;

  const straddle = await loadStraddleSeries(opts.date, opts.expiry, symbol);
  let straddlePoints = straddle.points || [];
  let weeklyExpiry = straddle.expiry || opts.expiry || null;
  let kiteStraddleNote = "";

  let spotBars: CandleMini[] = [];
  let vixBars: CandleMini[] = [];
  let kiteSpotCandles: KiteCandle[] = [];

  if (kiteConnected) {
    try {
      await kite.ensureInstruments();
      const spotRef = resolveSpotToken(kite, symbol);
      if (spotRef) {
        const [spotCandles, vixCandles] = await Promise.all([
          kite.getHistorical(spotRef.token, tf.kite, opts.date, opts.date, false),
          kite.getHistorical(VIX_TOKEN, tf.kite, opts.date, opts.date, false),
        ]);
        kiteSpotCandles = spotCandles;
        spotBars = kiteToCandles(spotCandles, opts.date);
        vixBars = kiteToCandles(vixCandles, opts.date);
      }
    } catch {
      /* keep straddle-only */
    }
  }

  if (
    kiteConnected &&
    kiteSpotCandles.length &&
    (straddlePoints.length === 0 ||
      straddlePoints.length < Math.max(5, Math.floor(kiteSpotCandles.length * 0.35)))
  ) {
    try {
      const rebuilt = await loadKiteHistoricalStraddle({
        kite,
        date: opts.date,
        expiry: opts.expiry,
        symbol,
        interval: tf.kite,
        spotCandles: kiteSpotCandles,
        persist: true,
      });
      kiteStraddleNote = rebuilt.note;
      if (rebuilt.points.length > straddlePoints.length) {
        straddlePoints = rebuilt.points;
        weeklyExpiry = rebuilt.expiry || weeklyExpiry;
      }
    } catch (error) {
      kiteStraddleNote =
        error instanceof Error
          ? `Kite straddle reconstruction failed: ${error.message}`
          : "Kite straddle reconstruction failed.";
    }
  }

  const straddleTicks = straddlePoints
    .map((p) => ({
      ts: new Date(p.timestamp).getTime(),
      spot: p.spot,
      straddle: p.straddlePrice,
      ce: p.cePrice,
      pe: p.pePrice,
    }))
    .filter((p) => inSessionOnDate(p.ts, opts.date));

  const straddleByBucket = aggregateTicksToOhlc(
    straddleTicks.map((p) => ({ ts: p.ts, value: p.straddle })),
    bucketMin
  );
  const ceByBucket = aggregateTicksToOhlc(
    straddleTicks.map((p) => ({ ts: p.ts, value: p.ce })),
    bucketMin
  );
  const peByBucket = aggregateTicksToOhlc(
    straddleTicks.map((p) => ({ ts: p.ts, value: p.pe })),
    bucketMin
  );
  const straddleSpotByBucket = aggregateTicksToOhlc(
    straddleTicks.filter((p) => p.spot > 0).map((p) => ({ ts: p.ts, value: p.spot })),
    bucketMin
  );

  const ivTicks: Array<{ ts: number; value: number }> = [];
  for (const p of straddleTicks) {
    const iv = ivFromStraddle(p.spot, p.straddle, new Date(p.ts), weeklyExpiry);
    if (iv != null && iv < 80) ivTicks.push({ ts: p.ts, value: iv });
  }
  const ivByBucket = aggregateTicksToOhlc(ivTicks, bucketMin);

  const spotByBucket = new Map<number, Ohlc>();
  for (const c of spotBars) {
    const key = bucketKey(new Date(c.ts), bucketMin);
    spotByBucket.set(key, { o: c.open, h: c.high, l: c.low, c: c.close });
  }
  const vixByBucket = new Map<number, Ohlc>();
  for (const c of vixBars) {
    const key = bucketKey(new Date(c.ts), bucketMin);
    vixByBucket.set(key, { o: c.open, h: c.high, l: c.low, c: c.close });
  }

  const timeline = new Set<number>();
  for (const k of spotByBucket.keys()) timeline.add(k);
  for (const k of vixByBucket.keys()) timeline.add(k);
  for (const k of straddleByBucket.keys()) timeline.add(k);
  for (const k of ceByBucket.keys()) timeline.add(k);
  for (const k of peByBucket.keys()) timeline.add(k);
  for (const k of ivByBucket.keys()) timeline.add(k);

  const sortedTs = [...timeline]
    .filter((ts) => inSessionOnDate(ts, opts.date))
    .sort((a, b) => a - b);

  const maxDiff = Math.max(bucketMin * 60_000, 5 * 60_000);
  const rawPoints: OverlayPoint[] = [];

  for (const ts of sortedTs) {
    const tDate = new Date(ts);
    let spotOhlc = spotByBucket.get(ts) ?? null;
    if (!spotOhlc) {
      const near = nearest(spotBars, ts, maxDiff);
      if (near) spotOhlc = { o: near.open, h: near.high, l: near.low, c: near.close };
      else {
        const fromStraddle = straddleSpotByBucket.get(ts);
        if (fromStraddle) spotOhlc = fromStraddle;
      }
    }
    let vixOhlc = vixByBucket.get(ts) ?? null;
    if (!vixOhlc) {
      const near = nearest(vixBars, ts, maxDiff);
      if (near) vixOhlc = { o: near.open, h: near.high, l: near.low, c: near.close };
    }
    const straddOhlc = straddleByBucket.get(ts) ?? null;
    const ceOhlc = ceByBucket.get(ts) ?? null;
    const peOhlc = peByBucket.get(ts) ?? null;
    const ivOhlc = ivByBucket.get(ts) ?? null;

    const spot = spotOhlc?.c ?? null;
    const stradd = straddOhlc?.c ?? null;
    const ce = ceOhlc?.c ?? null;
    const pe = peOhlc?.c ?? null;
    const vix = vixOhlc?.c ?? null;
    let iv = ivOhlc?.c ?? null;
    if (iv == null && spot != null && stradd != null) {
      iv = ivFromStraddle(spot, stradd, tDate, weeklyExpiry);
      if (iv != null && iv >= 80) iv = null;
    }

    if (spot == null && stradd == null && vix == null) continue;

    rawPoints.push({
      t: istLabel(tDate),
      ts,
      spot,
      straddle: stradd,
      ce,
      pe,
      vix,
      iv,
      vixPct: vix,
      spotOhlc,
      straddleOhlc: straddOhlc,
      ceOhlc,
      peOhlc,
      vixOhlc,
      ivOhlc:
        ivOhlc ??
        (straddOhlc && iv != null ? { o: iv, h: iv, l: iv, c: iv } : null),
    });
  }

  const points = forwardFillPoints(rawPoints);

  const noteParts: string[] = [
    `TF ${tf.label}.`,
    weeklyExpiry ? `Weekly expiry ${weeklyExpiry}.` : "Weekly expiry auto.",
  ];
  if (!kiteConnected) {
    noteParts.push("Kite offline — showing straddle/spot from DB only; login for India VIX.");
  } else if (!vixBars.length) {
    noteParts.push("No VIX candles for this date.");
  }
  if (!straddleTicks.length) {
    noteParts.push(
      kiteStraddleNote ||
        "No weekly straddle snapshots — collect straddle or pick another date."
    );
  } else if (kiteStraddleNote) {
    noteParts.push(kiteStraddleNote);
  }
  noteParts.push("IV from weekly ATM straddle (Brenner–Subrahmanyam).");

  return {
    date: opts.date,
    range: "intraday",
    interval: tf.kite,
    timeframe: tf.id,
    symbol,
    expiry: weeklyExpiry,
    kiteConnected,
    points,
    latest: points.length ? points[points.length - 1] : null,
    note: noteParts.join(" "),
  };
}

/**
 * Multi-day historical overlay.
 * Spot/VIX from Zerodha; straddle from DB snapshots, else hourly CSV.
 */
export async function buildHistoricalOverlay(opts: {
  from: string;
  to: string;
  symbol?: string;
  interval?: string;
  timeframe?: ChartTfId | string;
}): Promise<OverlaySeries> {
  const symbol = opts.symbol || "NIFTY";
  const tf = resolveChartTf(
    opts.timeframe ||
      (opts.interval === "60minute"
        ? "60m"
        : opts.interval === "day"
          ? "day"
          : opts.interval || "day")
  );
  const bucketMin = tf.id === "day" ? 375 : Math.max(1, tf.minutes);
  const kite = new KiteClient();
  const kiteConnected = kite.hasSession;
  const isDay = tf.id === "day";

  let spotBars: CandleMini[] = [];
  let vixBars: CandleMini[] = [];

  if (kiteConnected) {
    try {
      await kite.ensureInstruments();
      const spotRef = resolveSpotToken(kite, symbol);
      const chunk = isDay || tf.minutes >= 60 ? 60 : tf.minutes >= 15 ? 30 : 15;
      const [spotCandles, vixCandles] = await Promise.all([
        spotRef
          ? kite.getHistoricalRange(
              spotRef.token,
              tf.kite,
              opts.from,
              opts.to,
              false,
              chunk
            )
          : Promise.resolve([]),
        kite.getHistoricalRange(VIX_TOKEN, tf.kite, opts.from, opts.to, false, chunk),
      ]);
      spotBars = spotCandles.map((c) => ({
        ts: c.time.getTime(),
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }));
      vixBars = vixCandles.map((c) => ({
        ts: c.time.getTime(),
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }));
      if (!isDay) {
        spotBars = spotBars.filter((p) => isWithinMarketSession(new Date(p.ts)));
        vixBars = vixBars.filter((p) => isWithinMarketSession(new Date(p.ts)));
      }
    } catch {
      /* continue */
    }
  }

  let straddlePts: Array<{
    ts: number;
    spot: number;
    straddle: number;
    ce: number | null;
    pe: number | null;
    expiry?: string;
  }> = await loadStraddleFromDbRange(symbol, opts.from, opts.to);
  let csvVixHelp: Array<{ ts: number; vix: number | null }> = [];
  const dbHad = await hasDbStraddle(symbol, opts.from, opts.to);
  const csvInterval = isDay ? "day" : "60minute";

  if (straddlePts.length < 3) {
    const csv = loadStraddleFromHourlyCsv(symbol, opts.from, opts.to, csvInterval);
    if (csv.length) {
      straddlePts = csv.map((c) => ({
        ts: c.ts,
        spot: c.spot,
        straddle: c.straddle,
        ce: null,
        pe: null,
      }));
      csvVixHelp = csv.map((c) => ({ ts: c.ts, vix: c.vix }));
    }
  }

  if (!isDay) {
    straddlePts = straddlePts.filter((p) => isWithinMarketSession(new Date(p.ts)));
    csvVixHelp = csvVixHelp.filter((p) => isWithinMarketSession(new Date(p.ts)));
  }

  if (isDay && straddlePts.length > 0) {
    const byDay = new Map<
      string,
      {
        ts: number;
        spot: number;
        straddle: number;
        ce: number | null;
        pe: number | null;
        expiry?: string;
      }
    >();
    for (const p of straddlePts) {
      byDay.set(istDate(new Date(p.ts)), p);
    }
    straddlePts = [...byDay.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([, p]) => p);
  }

  const straddleByBucket = aggregateTicksToOhlc(
    straddlePts.map((p) => ({ ts: p.ts, value: p.straddle })),
    isDay ? 24 * 60 : bucketMin
  );
  const ceByBucket = aggregateTicksToOhlc(
    straddlePts
      .filter((p) => p.ce != null && p.ce > 0)
      .map((p) => ({ ts: p.ts, value: p.ce as number })),
    isDay ? 24 * 60 : bucketMin
  );
  const peByBucket = aggregateTicksToOhlc(
    straddlePts
      .filter((p) => p.pe != null && p.pe > 0)
      .map((p) => ({ ts: p.ts, value: p.pe as number })),
    isDay ? 24 * 60 : bucketMin
  );
  const ivTicks: Array<{ ts: number; value: number }> = [];
  for (const p of straddlePts) {
    const day = istDate(new Date(p.ts));
    const exp = p.expiry || nextWeeklyExpiryLabel(day, symbol);
    const iv = ivFromStraddle(p.spot, p.straddle, new Date(p.ts), exp);
    if (iv != null && iv < 80) ivTicks.push({ ts: p.ts, value: iv });
  }
  const ivByBucket = aggregateTicksToOhlc(ivTicks, isDay ? 24 * 60 : bucketMin);

  const timeline = new Set<number>();
  for (const p of spotBars) {
    timeline.add(isDay ? p.ts : bucketKey(new Date(p.ts), bucketMin));
  }
  if (!spotBars.length) {
    for (const p of straddlePts) {
      timeline.add(isDay ? p.ts : bucketKey(new Date(p.ts), bucketMin));
    }
    for (const p of vixBars) {
      timeline.add(isDay ? p.ts : bucketKey(new Date(p.ts), bucketMin));
    }
  }

  const maxDiff = isDay ? 20 * 3600_000 : Math.max(bucketMin * 60_000 * 1.5, 45 * 60_000);
  const sortedTs = [...timeline]
    .filter((ts) => (isDay ? true : isWithinMarketSession(new Date(ts))))
    .sort((a, b) => a - b);
  const rawPoints: OverlayPoint[] = [];

  for (const ts of sortedTs) {
    const tDate = new Date(ts);
    const spotNear = nearest(spotBars, ts, maxDiff);
    const vixNear = nearest(vixBars, ts, maxDiff);
    const csvV = nearest(csvVixHelp, ts, maxDiff);
    const sNear = nearest(straddlePts, ts, maxDiff);

    const spotOhlc = spotNear
      ? { o: spotNear.open, h: spotNear.high, l: spotNear.low, c: spotNear.close }
      : null;
    const vixOhlc = vixNear
      ? { o: vixNear.open, h: vixNear.high, l: vixNear.low, c: vixNear.close }
      : null;
    const bucket = isDay ? ts : bucketKey(tDate, bucketMin);
    const straddOhlc =
      straddleByBucket.get(bucket) ||
      straddleByBucket.get(ts) ||
      (sNear ? valuesToOhlc([sNear.straddle]) : null);
    const ceOhlc =
      ceByBucket.get(bucket) ||
      ceByBucket.get(ts) ||
      (sNear?.ce != null ? valuesToOhlc([sNear.ce]) : null);
    const peOhlc =
      peByBucket.get(bucket) ||
      peByBucket.get(ts) ||
      (sNear?.pe != null ? valuesToOhlc([sNear.pe]) : null);
    const ivOhlc = ivByBucket.get(bucket) || ivByBucket.get(ts) || null;

    const spot =
      spotOhlc?.c ?? (sNear && sNear.spot > 0 ? sNear.spot : null);
    const stradd = straddOhlc?.c ?? sNear?.straddle ?? null;
    const ce = ceOhlc?.c ?? sNear?.ce ?? null;
    const pe = peOhlc?.c ?? sNear?.pe ?? null;
    const vix = vixOhlc?.c ?? csvV?.vix ?? null;
    let iv = ivOhlc?.c ?? null;
    if (iv == null && spot != null && stradd != null) {
      const day = istDate(tDate);
      const exp = sNear?.expiry || nextWeeklyExpiryLabel(day, symbol);
      iv = ivFromStraddle(spot, stradd, tDate, exp);
      if (iv != null && iv >= 80) iv = null;
    }

    if (spot == null && stradd == null && vix == null) continue;

    rawPoints.push({
      t: isDay ? istDate(tDate).slice(5) : istLabel(tDate, true),
      ts,
      spot,
      straddle: stradd,
      ce,
      pe,
      vix,
      iv,
      vixPct: vix,
      spotOhlc,
      straddleOhlc: straddOhlc,
      ceOhlc,
      peOhlc,
      vixOhlc,
      ivOhlc:
        ivOhlc ??
        (straddOhlc && iv != null ? { o: iv, h: iv, l: iv, c: iv } : null),
    });
  }

  const points = !isDay ? forwardFillPoints(rawPoints) : rawPoints;

  const noteParts: string[] = [
    `Historical ${tf.label} · ${opts.from} → ${opts.to} · ${points.length} bars.`,
    "ATM straddle/IV = weekly front expiry (auto).",
  ];
  if (!kiteConnected) {
    noteParts.push("Kite offline — spot/VIX may be missing; login Zerodha for full history.");
  }
  if (!straddlePts.length) {
    noteParts.push("No weekly straddle history in DB/CSV for this range.");
  } else if (!dbHad) {
    noteParts.push("Straddle from hourly CSV front-week (DTE≤6).");
  }
  noteParts.push("IV estimated from weekly straddle premium.");

  return {
    date: opts.to,
    from: opts.from,
    to: opts.to,
    range: "history",
    interval: tf.kite,
    timeframe: tf.id,
    symbol,
    expiry: "weekly-front",
    kiteConnected,
    points,
    latest: points.length ? points[points.length - 1] : null,
    note: noteParts.join(" "),
  };
}
