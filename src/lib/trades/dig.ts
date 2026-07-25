import { KiteClient } from "@/lib/kite";
import type { DayContext, TradesBook } from "./types";
import { sessionsOnDate } from "./analytics";

const NIFTY_TOKEN = 256265;
const VIX_TOKEN = 264969;

function dayStats(candles: { open: number; high: number; low: number; close: number }[]) {
  if (!candles.length) return undefined;
  const open = candles[0].open;
  const close = candles[candles.length - 1].close;
  const high = Math.max(...candles.map((c) => c.high));
  const low = Math.min(...candles.map((c) => c.low));
  const rangePts = high - low;
  const changePts = close - open;
  return {
    open,
    high,
    low,
    close,
    rangePts,
    rangePct: open ? (rangePts / open) * 100 : 0,
    changePts,
    changePct: open ? (changePts / open) * 100 : 0,
  };
}

function intradayBias(
  candles: { open: number; high: number; low: number; close: number }[]
): DayContext["intraday"] | undefined {
  if (candles.length < 3) return undefined;
  const open = candles[0].open;
  let peak = open;
  let trough = open;
  let maxRunUp = 0;
  let maxDd = 0;
  for (const c of candles) {
    peak = Math.max(peak, c.high);
    trough = Math.min(trough, c.low);
    maxRunUp = Math.max(maxRunUp, peak - open);
    maxDd = Math.min(maxDd, trough - open);
  }
  const end = candles[candles.length - 1].close - open;
  let trendBias: "up" | "down" | "range" = "range";
  if (end > open * 0.004 || maxRunUp > Math.abs(maxDd) * 1.4) trendBias = "up";
  else if (end < -open * 0.004 || Math.abs(maxDd) > maxRunUp * 1.4) trendBias = "down";
  return {
    interval: "5minute",
    bars: candles.length,
    maxRunUpPts: maxRunUp,
    maxDrawdownPts: maxDd,
    trendBias,
  };
}

export async function digDay(
  kite: KiteClient,
  book: TradesBook | null,
  date: string
): Promise<DayContext> {
  const ctx: DayContext = { date };

  if (!kite.hasSession) {
    ctx.error = "Kite not logged in — connect Zerodha to dig market history.";
    if (book) {
      const sess = sessionsOnDate(book, date);
      if (sess.length) {
        ctx.book = {
          sessions: sess.length,
          dayPnl: sess.reduce((a, s) => a + s.pnl, 0),
          sessionPnls: sess.map((s) => s.pnl),
          avgVixReported:
            sess.filter((s) => s.vix != null).length > 0
              ? sess.reduce((a, s) => a + (s.vix || 0), 0) /
                sess.filter((s) => s.vix != null).length
              : null,
        };
      }
    }
    return ctx;
  }

  try {
    await kite.ensureInstruments();
    const [dayNifty, dayVix, m5] = await Promise.all([
      kite.getHistorical(NIFTY_TOKEN, "day", date, date, false),
      kite.getHistorical(VIX_TOKEN, "day", date, date, false),
      kite.getHistorical(NIFTY_TOKEN, "5minute", date, date, false),
    ]);

    const n = dayStats(dayNifty);
    if (n) ctx.nifty = n;
    const v = dayStats(dayVix);
    if (v) {
      ctx.vix = { open: v.open, high: v.high, low: v.low, close: v.close };
    }
    const intra = intradayBias(m5);
    if (intra) ctx.intraday = intra;
  } catch (e) {
    ctx.error = e instanceof Error ? e.message : "Failed to fetch Kite history";
  }

  if (book) {
    const sess = sessionsOnDate(book, date);
    if (sess.length) {
      ctx.book = {
        sessions: sess.length,
        dayPnl: sess.reduce((a, s) => a + s.pnl, 0),
        sessionPnls: sess.map((s) => s.pnl),
        avgVixReported:
          sess.filter((s) => s.vix != null).length > 0
            ? sess.reduce((a, s) => a + (s.vix || 0), 0) /
              sess.filter((s) => s.vix != null).length
            : null,
      };
    }
  }

  return ctx;
}

export function renderDayContext(ctx: DayContext): string {
  const lines: string[] = [`### Market dig · ${ctx.date}`];
  if (ctx.error) lines.push(`⚠️ ${ctx.error}`);
  if (ctx.nifty) {
    const n = ctx.nifty;
    lines.push(
      `**Nifty 50:** O ${n.open.toFixed(1)} · H ${n.high.toFixed(1)} · L ${n.low.toFixed(1)} · C ${n.close.toFixed(1)}`,
      `Range **${n.rangePts.toFixed(1)} pts** (${n.rangePct.toFixed(2)}%) · Day change **${n.changePts >= 0 ? "+" : ""}${n.changePts.toFixed(1)}** (${n.changePct.toFixed(2)}%)`
    );
  } else if (!ctx.error) {
    lines.push("No Nifty day candle found (holiday / missing data).");
  }
  if (ctx.vix) {
    const v = ctx.vix;
    lines.push(
      `**India VIX:** O ${v.open.toFixed(2)} · H ${v.high.toFixed(2)} · L ${v.low.toFixed(2)} · C ${v.close.toFixed(2)}`
    );
  }
  if (ctx.intraday) {
    const i = ctx.intraday;
    lines.push(
      `**Intraday (${i.interval}, ${i.bars} bars):** bias **${i.trendBias}** · max run-up ${i.maxRunUpPts.toFixed(1)} · max DD ${i.maxDrawdownPts.toFixed(1)} pts from open`
    );
  }
  if (ctx.book) {
    const b = ctx.book;
    lines.push(
      `**Your book:** ${b.sessions} session(s) · day P/L **${b.dayPnl >= 0 ? "+" : ""}${b.dayPnl.toLocaleString("en-IN")}**`,
      `Session P/Ls: ${b.sessionPnls.map((p) => p.toLocaleString("en-IN")).join(", ")}`
    );
    if (b.avgVixReported != null) {
      lines.push(`Reported VIX in trades: ${b.avgVixReported.toFixed(2)}`);
    }
    if (ctx.nifty && Math.abs(ctx.nifty.changePts) > 150) {
      lines.push(
        `_Large directional day (${ctx.nifty.changePts.toFixed(0)} pts) — short-straddle / non-directional books typically struggle unless rolls captured the move._`
      );
    }
  } else {
    lines.push("No sessions in uploaded book for this date.");
  }
  return lines.join("\n");
}
