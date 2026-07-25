import fs from "fs";
import path from "path";
import { KiteClient, type KiteCandle } from "@/lib/kite";
import { formatInr } from "./analytics";
import { bsPrice, parseTradeDateTime, yearsToWeeklyExpiry } from "./bs";
import type { TradeLeg, TradeSession, TradesBook } from "./types";

const NIFTY_TOKEN = 256265;
const VIX_TOKEN = 264969;
const CACHE_DIR = path.resolve(process.cwd(), "data/trades");

function cachePath(bookId: string, minPeak: number) {
  return path.join(CACHE_DIR, `reversal_${bookId}_${minPeak}.json`);
}

function loadCache(bookId: string, minPeak: number): ReversalReport | null {
  try {
    const p = cachePath(bookId, minPeak);
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, "utf-8")) as ReversalReport;
  } catch {
    return null;
  }
}

function saveCache(bookId: string, minPeak: number, report: ReversalReport) {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(cachePath(bookId, minPeak), JSON.stringify(report));
  } catch {
    /* ignore */
  }
}

export type ReversalHit = {
  date: string;
  sessionIndex: string;
  finalPnl: number;
  peakMtm: number;
  peakTime: string;
  gaveBack: number;
  method: "bs_kite" | "leg_path";
  note: string;
};

export type ReversalReport = {
  method: string;
  kiteConnected: boolean;
  sessionsScanned: number;
  datesFetched: number;
  reversals: number;
  pctOfLosses: number;
  pctOfAll: number;
  lossSessions: number;
  totalGaveBack: number;
  avgPeakMtm: number;
  examples: ReversalHit[];
  note: string;
};

type DaySeries = {
  spot: KiteCandle[];
  vix: KiteCandle[];
};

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
    if (c.time > t && d > bestDiff) break;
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

/** Unrealized MTM for open CE/PE legs using BS mark. */
function mtmAt(legs: TradeLeg[], spot: number, vix: number, t: Date): number {
  const tYears = yearsToWeeklyExpiry(t);
  const iv = Math.max(0.08, (vix || 15) / 100);
  let mtm = 0;
  for (const leg of legs) {
    if (!leg.type || leg.strike == null || leg.entryPrice == null) continue;
    const mark = bsPrice(spot, leg.strike, tYears, iv, leg.type);
    if (leg.side === "Sell") {
      mtm += (leg.entryPrice - mark) * leg.qty;
    } else if (leg.side === "Buy") {
      mtm += (mark - leg.entryPrice) * leg.qty;
    }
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

/**
 * Profit→loss reversals via historical Nifty/VIX + BS option marks.
 * A hit = session ended losing, but peak combined MTM (realized closed + unrealized open) was ≥ minPeak.
 */
export async function analyzeProfitToLossReversals(
  book: TradesBook,
  kite: KiteClient,
  opts?: { minPeak?: number; maxDates?: number }
): Promise<ReversalReport> {
  const minPeak = opts?.minPeak ?? 3000; // ₹3k peak profit before giving back
  const cached = loadCache(book.id, minPeak);
  if (cached && cached.kiteConnected === kite.hasSession) {
    return { ...cached, note: cached.note + " (cached)" };
  }

  const lossSessions = book.sessions.filter((s) => s.pnl < 0);
  const dates = [...new Set(lossSessions.map((s) => s.entryDate))].sort();
  const maxDates = opts?.maxDates ?? dates.length;

  if (!kite.hasSession) {
    const offline = analyzeLegPathReversals(book, minPeak);
    return {
      ...offline,
      method: "leg_path_only (Kite offline)",
      kiteConnected: false,
      note:
        offline.note +
        " Login to Zerodha for full historical option-pricing (BS on Nifty+VIX) reconstruction.",
    };
  }

  await kite.ensureInstruments();
  const cache = new Map<string, DaySeries>();
  const useDates = dates.slice(0, maxDates);

  for (let i = 0; i < useDates.length; i++) {
    const date = useDates[i];
    const [spot, vix] = await Promise.all([
      kite.getHistorical(NIFTY_TOKEN, "5minute", date, date, false),
      kite.getHistorical(VIX_TOKEN, "5minute", date, date, false),
    ]);
    cache.set(date, { spot, vix });
    if (i < useDates.length - 1) await sleep(200);
  }

  const hits: ReversalHit[] = [];
  let scanned = 0;

  for (const session of lossSessions) {
    if (!useDates.includes(session.entryDate)) continue;
    const series = cache.get(session.entryDate);
    if (!series?.spot.length) continue;
    scanned++;

    const entry = parseTradeDateTime(session.entryDate, session.entryTime);
    const exit = parseTradeDateTime(session.exitDate, session.exitTime);
    if (!entry || !exit) continue;

    let peakMtm = -Infinity;
    let peakTime = session.entryTime;
    const samples = series.spot.filter(
      (c) => c.time.getTime() >= entry.getTime() - 60_000 && c.time.getTime() <= exit.getTime()
    );
    if (samples.length < 2) continue;

    for (const bar of samples) {
      const vixBar = candleAt(series.vix, bar.time);
      const vix = vixBar?.close ?? session.vix ?? 15;
      const open = openLegsAt(session, bar.time);
      const unreal = mtmAt(open, bar.close, vix, bar.time);
      const realized = realizedClosedBefore(session, bar.time);
      const total = unreal + realized;
      if (total > peakMtm) {
        peakMtm = total;
        peakTime = bar.time.toLocaleTimeString("en-IN", {
          timeZone: "Asia/Kolkata",
          hour: "2-digit",
          minute: "2-digit",
          hour12: true,
        });
      }
    }

    if (peakMtm >= minPeak && session.pnl < 0) {
      hits.push({
        date: session.entryDate,
        sessionIndex: session.index,
        finalPnl: session.pnl,
        peakMtm,
        peakTime,
        gaveBack: peakMtm - session.pnl,
        method: "bs_kite",
        note: `Peak MTM ${formatInr(peakMtm)} @ ${peakTime} → finished ${formatInr(session.pnl)}`,
      });
    }
  }

  hits.sort((a, b) => b.gaveBack - a.gaveBack);
  const totalGaveBack = hits.reduce((a, h) => a + h.gaveBack, 0);

  const report: ReversalReport = {
    method: "bs_on_kite_spot_vix",
    kiteConnected: true,
    sessionsScanned: scanned,
    datesFetched: useDates.length,
    reversals: hits.length,
    lossSessions: lossSessions.length,
    pctOfLosses: lossSessions.length ? (hits.length / lossSessions.length) * 100 : 0,
    pctOfAll: book.sessions.length ? (hits.length / book.sessions.length) * 100 : 0,
    totalGaveBack,
    avgPeakMtm: hits.length ? hits.reduce((a, h) => a + h.peakMtm, 0) / hits.length : 0,
    examples: hits.slice(0, 12),
    note:
      `MTM rebuilt every 5m with Black-Scholes marks on open CE/PE legs using Zerodha Nifty 50 + India VIX. ` +
      `Counted when peak MTM ≥ ${formatInr(minPeak)} but session closed red. ` +
      `IV ≈ VIX/100; weekly expiry assumed — approximate vs exchange option prints.`,
  };
  saveCache(book.id, minPeak, report);
  return report;
}

/** Fallback: running sum of closed legs flipped from green to red. */
export function analyzeLegPathReversals(
  book: TradesBook,
  minPeak = 3000
): ReversalReport {
  const hits: ReversalHit[] = [];
  const lossSessions = book.sessions.filter((s) => s.pnl < 0);

  for (const session of lossSessions) {
    const exits = [...session.legs]
      .map((leg) => ({
        t: parseTradeDateTime(leg.exitDate, leg.exitTime),
        pnl: leg.pnl,
      }))
      .filter((x) => x.t)
      .sort((a, b) => a.t!.getTime() - b.t!.getTime());

    let run = 0;
    let peak = 0;
    let peakLabel = session.entryTime;
    for (const x of exits) {
      run += x.pnl;
      if (run > peak) {
        peak = run;
        peakLabel =
          x.t!.toLocaleTimeString("en-IN", {
            timeZone: "Asia/Kolkata",
            hour: "2-digit",
            minute: "2-digit",
            hour12: true,
          }) || session.entryTime;
      }
    }
    if (peak >= minPeak && session.pnl < 0) {
      hits.push({
        date: session.entryDate,
        sessionIndex: session.index,
        finalPnl: session.pnl,
        peakMtm: peak,
        peakTime: peakLabel,
        gaveBack: peak - session.pnl,
        method: "leg_path",
        note: `Closed-leg path peaked ${formatInr(peak)} then finished ${formatInr(session.pnl)}`,
      });
    }
  }

  hits.sort((a, b) => b.gaveBack - a.gaveBack);
  return {
    method: "leg_path",
    kiteConnected: false,
    sessionsScanned: lossSessions.length,
    datesFetched: 0,
    reversals: hits.length,
    lossSessions: lossSessions.length,
    pctOfLosses: lossSessions.length ? (hits.length / lossSessions.length) * 100 : 0,
    pctOfAll: book.sessions.length ? (hits.length / book.sessions.length) * 100 : 0,
    totalGaveBack: hits.reduce((a, h) => a + h.gaveBack, 0),
    avgPeakMtm: hits.length ? hits.reduce((a, h) => a + h.peakMtm, 0) / hits.length : 0,
    examples: hits.slice(0, 12),
    note:
      "Uses only CSV closed-leg order (no live option marks). Weaker than BS+Kite reconstruction.",
  };
}

export function renderReversalReport(r: ReversalReport): string {
  return [
    `## Profit → loss reversals`,
    `_Method: ${r.method}_`,
    "",
    `**${r.reversals}** sessions moved from profit to a loss` +
      ` (${r.pctOfLosses.toFixed(1)}% of ${r.lossSessions} losing sessions` +
      `, ${r.pctOfAll.toFixed(1)}% of all sessions).`,
    `- Sessions scanned: ${r.sessionsScanned} · Dates fetched from Zerodha: ${r.datesFetched}`,
    `- Total profit given back (peak → final): **${formatInr(r.totalGaveBack)}**`,
    `- Avg peak MTM on those hits: **${formatInr(r.avgPeakMtm)}**`,
    "",
    r.note,
    "",
    "### Largest give-backs",
    ...r.examples.map(
      (h, i) =>
        `${i + 1}. **${h.date}** sess ${h.sessionIndex} — peak ${formatInr(h.peakMtm)} @ ${h.peakTime} → final ${formatInr(h.finalPnl)} (gave back ${formatInr(h.gaveBack)})`
    ),
    r.kiteConnected
      ? ""
      : "\n_Connect Kite and re-ask for historical option-pricing reconstruction._",
  ]
    .filter((x) => x !== undefined)
    .join("\n");
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
