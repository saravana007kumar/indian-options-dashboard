import type { TradeSession, TradesBook } from "./types";

function mean(xs: number[]) {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

function weekday(date: string) {
  return new Date(`${date}T12:00:00+05:30`).toLocaleDateString("en-IN", {
    weekday: "long",
    timeZone: "Asia/Kolkata",
  });
}

function vixBucket(v: number | null) {
  if (v == null) return "NA";
  if (v < 12) return "<12";
  if (v < 14) return "12-14";
  if (v < 16) return "14-16";
  if (v < 18) return "16-18";
  if (v < 20) return "18-20";
  if (v < 25) return "20-25";
  return "25+";
}

export type BookAnalytics = ReturnType<typeof analyzeBook>;

export function analyzeBook(book: TradesBook) {
  const sessions = book.sessions;
  const pls = sessions.map((s) => s.pnl);
  const wins = pls.filter((p) => p > 0);
  const losses = pls.filter((p) => p < 0);
  const grossWin = wins.reduce((a, b) => a + b, 0);
  const grossLoss = Math.abs(losses.reduce((a, b) => a + b, 0));

  const daily = new Map<string, number>();
  for (const s of sessions) {
    daily.set(s.entryDate, (daily.get(s.entryDate) || 0) + s.pnl);
  }
  const dailySorted = [...daily.entries()].sort((a, b) => a[0].localeCompare(b[0]));

  let cum = 0;
  let peak = 0;
  let maxDd = 0;
  let ddPeakDate = "";
  let ddTroughDate = "";
  let peakDate = dailySorted[0]?.[0] || "";
  for (const [d, pl] of dailySorted) {
    cum += pl;
    if (cum >= peak) {
      peak = cum;
      peakDate = d;
    }
    const dd = cum - peak;
    if (dd < maxDd) {
      maxDd = dd;
      ddPeakDate = peakDate;
      ddTroughDate = d;
    }
  }

  const monthly = new Map<string, number>();
  const yearly = new Map<string, number>();
  for (const [d, pl] of daily) {
    monthly.set(d.slice(0, 7), (monthly.get(d.slice(0, 7)) || 0) + pl);
    yearly.set(d.slice(0, 4), (yearly.get(d.slice(0, 4)) || 0) + pl);
  }

  const byWeekday = new Map<string, number[]>();
  for (const s of sessions) {
    const w = weekday(s.entryDate);
    const list = byWeekday.get(w) || [];
    list.push(s.pnl);
    byWeekday.set(w, list);
  }

  const byVix = new Map<string, number[]>();
  for (const s of sessions) {
    const b = vixBucket(s.vix);
    const list = byVix.get(b) || [];
    list.push(s.pnl);
    byVix.set(b, list);
  }

  const eod = sessions.filter((s) => !s.earlyExit);
  const early = sessions.filter((s) => s.earlyExit);

  let ce = 0;
  let pe = 0;
  for (const s of sessions) {
    for (const leg of s.legs) {
      if (leg.type === "CE") ce += leg.pnl;
      if (leg.type === "PE") pe += leg.pnl;
    }
  }

  const dayList = dailySorted.map(([d, pl]) => ({ date: d, pnl: pl }));
  const bestDays = [...dayList].sort((a, b) => b.pnl - a.pnl).slice(0, 10);
  const worstDays = [...dayList].sort((a, b) => a.pnl - b.pnl).slice(0, 10);

  const bucket = (xs: number[]) => ({
    n: xs.length,
    pnl: xs.reduce((a, b) => a + b, 0),
    avg: mean(xs),
    wr: xs.length ? (xs.filter((x) => x > 0).length / xs.length) * 100 : 0,
  });

  return {
    sessions: sessions.length,
    tradingDays: daily.size,
    startDate: book.startDate,
    endDate: book.endDate,
    totalPnl: book.totalPnl,
    wins: wins.length,
    losses: losses.length,
    winRate: sessions.length ? (wins.length / sessions.length) * 100 : 0,
    avgWin: mean(wins),
    avgLoss: mean(losses),
    avgTrade: mean(pls),
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : null,
    expectancy: mean(pls),
    maxDrawdown: maxDd,
    ddPeakDate,
    ddTroughDate,
    recoveryFactor: maxDd !== 0 ? book.totalPnl / Math.abs(maxDd) : null,
    yearly: Object.fromEntries([...yearly.entries()].sort()),
    monthly: [...monthly.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([m, pnl]) => ({ month: m, pnl })),
    weekday: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"].map((d) => ({
      day: d,
      ...bucket(byWeekday.get(d) || []),
    })),
    vix: ["<12", "12-14", "14-16", "16-18", "18-20", "20-25", "25+", "NA"]
      .filter((b) => byVix.has(b))
      .map((b) => ({ bucket: b, ...bucket(byVix.get(b) || []) })),
    exit: {
      eod: bucket(eod.map((s) => s.pnl)),
      early: bucket(early.map((s) => s.pnl)),
    },
    cePnl: ce,
    pePnl: pe,
    bestDays,
    worstDays,
    losingMonths: [...monthly.entries()]
      .filter(([, v]) => v < 0)
      .map(([m, pnl]) => ({ month: m, pnl })),
  };
}

export function sessionsOnDate(book: TradesBook, date: string): TradeSession[] {
  return book.sessions.filter((s) => s.entryDate === date);
}

export function formatInr(n: number) {
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)} L`;
  return (
    sign +
    "₹" +
    abs.toLocaleString("en-IN", { maximumFractionDigits: 0 })
  );
}
