import fs from "fs";
import path from "path";
import { KiteClient, type KiteCandle } from "@/lib/kite";
import { formatInr } from "./analytics";
import { bsPrice, parseTradeDateTime, yearsToWeeklyExpiry } from "./bs";
import type { TradeLeg, TradeSession, TradesBook } from "./types";

const NIFTY_TOKEN = 256265;
const VIX_TOKEN = 264969;
const CACHE_DIR = path.resolve(process.cwd(), "data/trades");
const CANDLE_DIR = path.join(CACHE_DIR, "candles");

/** Nifty weekly expiry = Thursday. DTE on that calendar day. */
export function dteForDate(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const dow = dt.getUTCDay(); // 0 Sun … 4 Thu
  return (4 - dow + 7) % 7;
}

export function dteBucket(dte: number): string {
  if (dte === 0) return "0 DTE (Thu expiry)";
  if (dte === 1) return "1 DTE";
  if (dte === 2) return "2 DTE";
  if (dte === 3) return "3 DTE";
  if (dte === 4) return "4 DTE";
  if (dte === 5) return "5 DTE";
  return "6 DTE (Fri)";
}

type DaySeries = { spot: KiteCandle[]; vix: KiteCandle[] };

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function loadDayCache(date: string): DaySeries | null {
  try {
    const p = path.join(CANDLE_DIR, `${date}.json`);
    if (!fs.existsSync(p)) return null;
    const raw = JSON.parse(fs.readFileSync(p, "utf-8")) as {
      spot: Array<KiteCandle & { time: string }>;
      vix: Array<KiteCandle & { time: string }>;
    };
    return {
      spot: (raw.spot || []).map((c) => ({ ...c, time: new Date(c.time) })),
      vix: (raw.vix || []).map((c) => ({ ...c, time: new Date(c.time) })),
    };
  } catch {
    return null;
  }
}

function saveDayCache(date: string, series: DaySeries) {
  try {
    fs.mkdirSync(CANDLE_DIR, { recursive: true });
    fs.writeFileSync(path.join(CANDLE_DIR, `${date}.json`), JSON.stringify(series));
  } catch {
    /* ignore */
  }
}

async function loadDay(kite: KiteClient, date: string): Promise<DaySeries> {
  const hit = loadDayCache(date);
  if (hit?.spot.length) return hit;
  const [spot, vix] = await Promise.all([
    kite.getHistorical(NIFTY_TOKEN, "5minute", date, date, false),
    kite.getHistorical(VIX_TOKEN, "5minute", date, date, false),
  ]);
  const series = { spot, vix };
  saveDayCache(date, series);
  return series;
}

function candleAt(series: KiteCandle[], t: Date): KiteCandle | null {
  if (!series.length) return null;
  let best = series[0];
  let bestDiff = Math.abs(best.time.getTime() - t.getTime());
  for (const c of series) {
    const d = Math.abs(c.time.getTime() - t.getTime());
    if (d < bestDiff) {
      best = c;
      bestDiff = d;
    }
  }
  return best;
}

function openLegsAt(session: TradeSession, t: Date): TradeLeg[] {
  return session.legs.filter((leg) => {
    if (!leg.type || leg.strike == null || leg.entryPrice == null) return false;
    const e = parseTradeDateTime(leg.entryDate, leg.entryTime);
    const x = parseTradeDateTime(leg.exitDate, leg.exitTime);
    if (!e || !x) return false;
    return e.getTime() <= t.getTime() && t.getTime() < x.getTime();
  });
}

function mtmAt(legs: TradeLeg[], spot: number, vix: number, t: Date): number {
  const tYears = yearsToWeeklyExpiry(t);
  const iv = Math.max(0.08, (vix || 15) / 100);
  let mtm = 0;
  for (const leg of legs) {
    if (!leg.type || leg.strike == null || leg.entryPrice == null) continue;
    const mark = bsPrice(spot, leg.strike, tYears, iv, leg.type);
    if (leg.side === "Sell") mtm += (leg.entryPrice - mark) * leg.qty;
    else if (leg.side === "Buy") mtm += (mark - leg.entryPrice) * leg.qty;
  }
  return mtm;
}

function realizedClosedBefore(session: TradeSession, t: Date): number {
  let sum = 0;
  for (const leg of session.legs) {
    const x = parseTradeDateTime(leg.exitDate, leg.exitTime);
    if (x && x.getTime() <= t.getTime()) sum += leg.pnl;
  }
  return sum;
}

function sessionPeakMtm(session: TradeSession, series: DaySeries): number | null {
  const entry = parseTradeDateTime(session.entryDate, session.entryTime);
  const exit = parseTradeDateTime(session.exitDate, session.exitTime);
  if (!entry || !exit || !series.spot.length) return null;
  const samples = series.spot.filter(
    (c) => c.time.getTime() >= entry.getTime() - 60_000 && c.time.getTime() <= exit.getTime()
  );
  if (samples.length < 2) return null;
  let peak = -Infinity;
  for (const bar of samples) {
    const vixBar = candleAt(series.vix, bar.time);
    const vix = vixBar?.close ?? session.vix ?? 15;
    const total =
      mtmAt(openLegsAt(session, bar.time), bar.close, vix, bar.time) +
      realizedClosedBefore(session, bar.time);
    if (total > peak) peak = total;
  }
  return Number.isFinite(peak) ? peak : null;
}

export type DtePeakRow = {
  bucket: string;
  dte: number;
  sessions: number;
  avgPeak: number;
  medianPeak: number;
  maxPeak: number;
  avgFinalPnl: number;
  winRate: number;
};

export type PeakMtmByDteReport = {
  method: string;
  kiteConnected: boolean;
  sessionsScanned: number;
  datesFetched: number;
  rows: DtePeakRow[];
  note: string;
};

function median(xs: number[]) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export async function analyzePeakMtmByDte(
  book: TradesBook,
  kite: KiteClient
): Promise<PeakMtmByDteReport> {
  const cacheFile = path.join(CACHE_DIR, `peak_mtm_dte_${book.id}.json`);
  try {
    if (fs.existsSync(cacheFile)) {
      return JSON.parse(fs.readFileSync(cacheFile, "utf-8")) as PeakMtmByDteReport;
    }
  } catch {
    /* rebuild */
  }

  if (!kite.hasSession) {
    // Offline fallback: use final P/L as proxy grouped by DTE (not true peak MTM)
    const by = new Map<number, { peaks: number[]; finals: number[]; wins: number }>();
    for (const s of book.sessions) {
      const dte = dteForDate(s.entryDate);
      const g = by.get(dte) || { peaks: [], finals: [], wins: 0 };
      g.peaks.push(s.pnl); // proxy only
      g.finals.push(s.pnl);
      if (s.pnl > 0) g.wins++;
      by.set(dte, g);
    }
    const rows = [...by.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([dte, g]) => ({
        bucket: dteBucket(dte),
        dte,
        sessions: g.peaks.length,
        avgPeak: g.peaks.reduce((a, b) => a + b, 0) / g.peaks.length,
        medianPeak: median(g.peaks),
        maxPeak: Math.max(...g.peaks),
        avgFinalPnl: g.finals.reduce((a, b) => a + b, 0) / g.finals.length,
        winRate: (g.wins / g.peaks.length) * 100,
      }));
    return {
      method: "final_pnl_proxy_by_dte",
      kiteConnected: false,
      sessionsScanned: book.sessions.length,
      datesFetched: 0,
      rows,
      note: "Kite offline — showing final session P/L by DTE as a proxy, not true peak MTM. Login Zerodha and re-ask.",
    };
  }

  await kite.ensureInstruments();
  const dates = [...new Set(book.sessions.map((s) => s.entryDate))].sort();
  const dayMap = new Map<string, DaySeries>();
  let fetched = 0;
  for (let i = 0; i < dates.length; i++) {
    const date = dates[i];
    const had = loadDayCache(date);
    const series = await loadDay(kite, date);
    dayMap.set(date, series);
    if (!had) {
      fetched++;
      if (i < dates.length - 1) await sleep(150);
    }
  }

  type Acc = { peaks: number[]; finals: number[]; wins: number };
  const by = new Map<number, Acc>();
  let scanned = 0;
  for (const session of book.sessions) {
    const series = dayMap.get(session.entryDate);
    if (!series) continue;
    const peak = sessionPeakMtm(session, series);
    if (peak == null) continue;
    scanned++;
    const dte = dteForDate(session.entryDate);
    const g = by.get(dte) || { peaks: [], finals: [], wins: 0 };
    g.peaks.push(peak);
    g.finals.push(session.pnl);
    if (session.pnl > 0) g.wins++;
    by.set(dte, g);
  }

  const rows = [...by.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([dte, g]) => ({
      bucket: dteBucket(dte),
      dte,
      sessions: g.peaks.length,
      avgPeak: g.peaks.reduce((a, b) => a + b, 0) / g.peaks.length,
      medianPeak: median(g.peaks),
      maxPeak: Math.max(...g.peaks),
      avgFinalPnl: g.finals.reduce((a, b) => a + b, 0) / g.finals.length,
      winRate: (g.wins / g.peaks.length) * 100,
    }));

  const report: PeakMtmByDteReport = {
    method: "bs_peak_mtm_by_weekly_dte",
    kiteConnected: true,
    sessionsScanned: scanned,
    datesFetched: fetched,
    rows,
    note:
      "Peak MTM = max 5m BS mark (Zerodha Nifty + India VIX) during each session. DTE = days to Thursday weekly expiry.",
  };
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify(report));
  } catch {
    /* ignore */
  }
  return report;
}

export function renderPeakMtmByDte(r: PeakMtmByDteReport): string {
  return [
    `## Peak MTM by DTE`,
    `_Method: ${r.method}_`,
    "",
    `| DTE | Sessions | Avg peak MTM | Median peak | Max peak | Avg final P/L | WR |`,
    `| --- | ---: | ---: | ---: | ---: | ---: | ---: |`,
    ...r.rows.map(
      (row) =>
        `| ${row.bucket} | ${row.sessions} | ${formatInr(row.avgPeak)} | ${formatInr(row.medianPeak)} | ${formatInr(row.maxPeak)} | ${formatInr(row.avgFinalPnl)} | ${row.winRate.toFixed(0)}% |`
    ),
    "",
    `- Sessions with MTM path: ${r.sessionsScanned} · New Zerodha days fetched: ${r.datesFetched}`,
    r.note,
  ].join("\n");
}
