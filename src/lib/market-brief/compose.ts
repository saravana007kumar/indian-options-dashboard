import { prisma } from "@/lib/db";
import { buildEodSummary, type EodSummary } from "@/lib/eod-summary";
import { dayRangeUTCForDate, formatISTDate, todayIST } from "@/lib/market-hours";
import { fetchIndiaAdrs, type AdrQuote } from "@/lib/market-brief/adrs";
import { fetchFiiDii, type FiiDiiRow } from "@/lib/market-brief/fii-dii";
import { buildLevels, type ImportantLevels } from "@/lib/market-brief/levels";
import { fetchMacros, type MacroQuote } from "@/lib/market-brief/macros";
import { fetchMarketNews, type NewsItem } from "@/lib/market-brief/news";
import {
  buildMarketBias,
  type MarketBiasVerdict,
} from "@/lib/market-brief/verdict";
import { formatMarketBriefTelegram } from "@/lib/market-brief/telegram-format";

export type BriefMode = "pre" | "post";

export type OiBrief = {
  date: string;
  timestamp: string | null;
  spot: number | null;
  pcr: number | null;
  bias: string | null;
  totalCallOi: number | null;
  totalPutOi: number | null;
  callOiChange: number | null;
  putOiChange: number | null;
  atm: number | null;
  callWall: number | null;
  putWall: number | null;
  callWallOi: number | null;
  putWallOi: number | null;
  expiry: string | null;
};

export type StraddleVixBrief = {
  straddle: number | null;
  ce: number | null;
  pe: number | null;
  strike: number | null;
  spot: number | null;
  expiry: string | null;
  timestamp: string | null;
  vix: number | null;
  vixChangePct: number | null;
};

export type MarketBriefPayload = {
  ok: boolean;
  mode: BriefMode;
  date: string;
  suggestedMode: BriefMode;
  serverTimeIst: string;
  macros: MacroQuote[];
  fiiDii: { latest: FiiDiiRow | null; history: FiiDiiRow[]; error?: string };
  levels: ImportantLevels;
  oi: OiBrief;
  straddleVix: StraddleVixBrief;
  news: { items: NewsItem[]; error?: string };
  adrs: {
    quotes: AdrQuote[];
    avgChangePct: number | null;
    up: number;
    down: number;
    error?: string;
  };
  verdict: MarketBiasVerdict;
  telegramText: string;
  eod: EodSummary | null;
  notes: string[];
};

function wallsFrom(
  strikes: Array<{ strike: number; callOi: number; putOi: number }>
) {
  if (!strikes.length) {
    return {
      callWall: null as number | null,
      putWall: null as number | null,
      callWallOi: null as number | null,
      putWallOi: null as number | null,
    };
  }
  let callWall = strikes[0].strike;
  let putWall = strikes[0].strike;
  let callWallOi = strikes[0].callOi;
  let putWallOi = strikes[0].putOi;
  for (const s of strikes) {
    if (s.callOi > callWallOi) {
      callWallOi = s.callOi;
      callWall = s.strike;
    }
    if (s.putOi > putWallOi) {
      putWallOi = s.putOi;
      putWall = s.strike;
    }
  }
  return { callWall, putWall, callWallOi, putWallOi };
}

function suggestedMode(now = new Date()): BriefMode {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    weekday: "short",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
  const wd = get("weekday");
  const hour = Number(get("hour"));
  const minute = Number(get("minute"));
  const mins = hour * 60 + minute;
  if (wd === "Sat" || wd === "Sun") return "post";
  // Pre: before 09:15 and after previous close context until open
  if (mins < 9 * 60 + 15) return "pre";
  // Post: after 15:30
  if (mins >= 15 * 60 + 30) return "post";
  // During session — default to post-style live wrap of so-far day, but label as post for EOD-ish
  return mins < 12 * 60 ? "pre" : "post";
}

async function previousTradingDate(fromDate: string): Promise<string> {
  // Walk back up to 10 calendar days looking for OI snapshots
  const [y, m, d] = fromDate.split("-").map(Number);
  let cursor = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  for (let i = 0; i < 10; i++) {
    cursor = new Date(cursor.getTime() - 86_400_000);
    const ds = formatISTDate(cursor);
    const { start, end } = dayRangeUTCForDate(ds);
    const count = await prisma.oiSnapshot.count({
      where: { symbol: "NIFTY", timestamp: { gte: start, lte: end } },
    });
    if (count > 0) return ds;
  }
  // Fallback: previous weekday
  cursor = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  cursor = new Date(cursor.getTime() - 86_400_000);
  while (cursor.getUTCDay() === 0 || cursor.getUTCDay() === 6) {
    cursor = new Date(cursor.getTime() - 86_400_000);
  }
  return formatISTDate(cursor);
}

async function loadOiForDate(date: string): Promise<{
  brief: OiBrief;
  strikes: Array<{ strike: number; callOi: number; putOi: number }>;
  snaps: Array<{
    timestamp: string;
    niftySpot: number;
    totalCallOi: number;
    totalPutOi: number;
    callOiChange: number;
    putOiChange: number;
    netOiFlow: number;
    pcr: number;
    marketBias: string;
    strikes?: Array<{ strike: number; callOi: number; putOi: number }>;
  }>;
}> {
  const { start, end } = dayRangeUTCForDate(date);
  const raw = await prisma.oiSnapshot.findMany({
    where: { symbol: "NIFTY", timestamp: { gte: start, lte: end } },
    orderBy: { timestamp: "asc" },
    include: { strikes: true },
  });

  const snaps = raw.map((s) => ({
    timestamp: s.timestamp.toISOString(),
    niftySpot: s.niftySpot,
    totalCallOi: s.totalCallOi,
    totalPutOi: s.totalPutOi,
    callOiChange: s.callOiChange,
    putOiChange: s.putOiChange,
    netOiFlow: s.netOiFlow,
    pcr: s.pcr,
    marketBias: s.marketBias,
    strikes: s.strikes.map((st) => ({
      strike: st.strike,
      callOi: st.callOi,
      putOi: st.putOi,
    })),
  }));

  const last = snaps[snaps.length - 1];
  const strikes = last?.strikes || [];
  const w = wallsFrom(strikes);

  return {
    brief: {
      date,
      timestamp: last?.timestamp ?? null,
      spot: last?.niftySpot ?? null,
      pcr: last?.pcr ?? null,
      bias: last?.marketBias ?? null,
      totalCallOi: last?.totalCallOi ?? null,
      totalPutOi: last?.totalPutOi ?? null,
      callOiChange: last?.callOiChange ?? null,
      putOiChange: last?.putOiChange ?? null,
      atm: raw[raw.length - 1]?.atmStrike ?? null,
      callWall: w.callWall,
      putWall: w.putWall,
      callWallOi: w.callWallOi,
      putWallOi: w.putWallOi,
      expiry: raw[raw.length - 1]?.expiry ?? null,
    },
    strikes,
    snaps,
  };
}

async function loadStraddle(date: string, vixQuote: MacroQuote | undefined): Promise<{
  brief: StraddleVixBrief;
  rows: Array<{
    timestamp: string;
    straddlePrice: number;
    cePrice: number;
    pePrice: number;
    strike: number;
  }>;
}> {
  const { start, end } = dayRangeUTCForDate(date);
  const rows = await prisma.straddleSnapshot.findMany({
    where: { symbol: "NIFTY", timestamp: { gte: start, lte: end } },
    orderBy: { timestamp: "asc" },
  });
  const last = rows[rows.length - 1];
  return {
    brief: {
      straddle: last?.straddlePrice ?? null,
      ce: last?.cePrice ?? null,
      pe: last?.pePrice ?? null,
      strike: last?.strike ?? null,
      spot: last?.spot ?? null,
      expiry: last?.expiry ?? null,
      timestamp: last?.timestamp?.toISOString() ?? null,
      vix: vixQuote?.last ?? null,
      vixChangePct: vixQuote?.changePct ?? null,
    },
    rows: rows.map((r) => ({
      timestamp: r.timestamp.toISOString(),
      straddlePrice: r.straddlePrice,
      cePrice: r.cePrice,
      pePrice: r.pePrice,
      strike: r.strike,
    })),
  };
}

export async function composeMarketBrief(opts: {
  mode?: BriefMode;
  date?: string;
  force?: boolean;
}): Promise<MarketBriefPayload> {
  const date = opts.date || todayIST();
  const mode = opts.mode || suggestedMode();
  const force = Boolean(opts.force);
  const notes: string[] = [];

  const oiDate =
    mode === "pre" ? await previousTradingDate(date) : date;

  if (mode === "pre") {
    notes.push(
      `Pre-market uses prior session OI (${oiDate}) + overnight macros / FII-DII / ADRs.`
    );
  } else {
    notes.push(`Post-market wraps session ${date} (falls back to last available).`);
  }

  const [macros, fiiDii, news, oiPack, adrs] = await Promise.all([
    fetchMacros(force),
    fetchFiiDii(force),
    fetchMarketNews(force),
    loadOiForDate(oiDate),
    fetchIndiaAdrs(force),
  ]);

  // If post mode has no snaps yet, fall back to previous day
  let oi = oiPack;
  let effectiveOiDate = oiDate;
  if (mode === "post" && !oi.snaps.length) {
    effectiveOiDate = await previousTradingDate(date);
    oi = await loadOiForDate(effectiveOiDate);
    notes.push(`No OI for ${date} — showing ${effectiveOiDate}.`);
  }

  notes.push(
    "ADR panel shows US-listed India names — overnight cue for NSE open."
  );

  const vix = macros.find((m) => m.id === "vix");
  const straddlePack = await loadStraddle(effectiveOiDate, vix);

  const levels = await buildLevels({
    callWall: oi.brief.callWall,
    putWall: oi.brief.putWall,
    atm: oi.brief.atm,
    strikes: oi.strikes,
  });

  let eod: EodSummary | null = null;
  if (mode === "post" && oi.snaps.length) {
    eod = buildEodSummary(oi.snaps, straddlePack.rows, effectiveOiDate);
  }

  const verdict = buildMarketBias({
    mode,
    fiiDii: fiiDii.latest,
    macros,
    oi: oi.brief,
    levels,
    straddleVix: straddlePack.brief,
    adrs,
    eod,
  });

  const serverTimeIst = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    dateStyle: "medium",
    timeStyle: "medium",
    hour12: false,
  }).format(new Date());

  const payloadBase = {
    ok: true as const,
    mode,
    date,
    suggestedMode: suggestedMode(),
    serverTimeIst,
    macros,
    fiiDii,
    levels,
    oi: oi.brief,
    straddleVix: straddlePack.brief,
    news,
    adrs,
    verdict,
    eod,
    notes,
  };

  return {
    ...payloadBase,
    telegramText: formatMarketBriefTelegram(payloadBase, verdict),
  };
}
