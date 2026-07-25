import { computeMomentumSignals, type MomentumSignals } from "./momentum-signals";
import {
  momentumUniverse,
  SECTOR_BREADTH_RULES,
  type MomentumInstrument,
  type UniverseMode,
} from "./scanner-universe";
import { fetchYahooDaily } from "./yahoo-history";

export type FlagFilters = {
  day1Up?: boolean;
  day2Up?: boolean;
  crossingWeekHigh?: boolean;
  crossingMonthHigh?: boolean;
  nearWeekHigh?: boolean;
  nearMonthHigh?: boolean;
  nearBothHighs?: boolean;
  mtfConfirmed?: boolean;
  volumeSpike?: boolean;
  matchAll?: boolean;
};

export type MomentumScanResult = {
  ok: boolean;
  scannedAt: string;
  mode: UniverseMode;
  provider: "yahoo";
  universeSize: number;
  rows: MomentumSignals[];
  summary: {
    total: number;
    mtf: number;
    weekBreakouts: number;
    monthBreakouts: number;
    nearBoth: number;
    volumeSpikes: number;
  };
  error?: string;
};

type CacheEntry = { at: number; rows: MomentumSignals[]; universeSize: number };
const scanCache = new Map<string, CacheEntry>();
const CACHE_MS = 5 * 60_000;

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R | null>
): Promise<R[]> {
  const out: R[] = [];
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      const row = await fn(items[idx]);
      if (row) out.push(row);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length || 1) }, () => worker())
  );
  return out;
}

function stubRow(inst: MomentumInstrument): MomentumSignals {
  return {
    symbol: inst.symbol,
    name: inst.name,
    sector: inst.sector,
    kind: inst.kind,
    close: 0,
    ret1d: 0,
    ret2d: 0,
    day1Up: false,
    day2Up: false,
    weekHigh: 0,
    monthHigh: 0,
    pctVsWeekHigh: 0,
    pctVsMonthHigh: 0,
    crossingWeekHigh: false,
    crossingMonthHigh: false,
    nearWeekHigh: false,
    nearMonthHigh: false,
    nearBothHighs: false,
    volumeRatio: 0,
    volumeZScore: 0,
    volumeSpike: false,
    volumeSpikeSeverity: "normal",
    mtfConfirmed: false,
    confirmCount: 0,
    momentumScore: 0,
    rank: 0,
    dataOk: false,
  };
}

export function applyFlagFilters(
  rows: MomentumSignals[],
  flags: FlagFilters
): MomentumSignals[] {
  const selected: Array<(r: MomentumSignals) => boolean> = [];
  if (flags.day1Up) selected.push((r) => r.day1Up);
  if (flags.day2Up) selected.push((r) => r.day2Up);
  if (flags.crossingWeekHigh) selected.push((r) => r.crossingWeekHigh);
  if (flags.crossingMonthHigh) selected.push((r) => r.crossingMonthHigh);
  if (flags.nearWeekHigh) selected.push((r) => r.nearWeekHigh);
  if (flags.nearMonthHigh) selected.push((r) => r.nearMonthHigh);
  if (flags.nearBothHighs) selected.push((r) => r.nearBothHighs);
  if (flags.mtfConfirmed) selected.push((r) => r.mtfConfirmed);
  if (flags.volumeSpike) selected.push((r) => r.volumeSpike);

  if (!selected.length) return rows;

  const matchAll = flags.matchAll !== false;
  return rows.filter((r) =>
    matchAll ? selected.every((fn) => fn(r)) : selected.some((fn) => fn(r))
  );
}

async function scanInstruments(
  list: MomentumInstrument[],
  concurrency: number,
  keepStubs: boolean
): Promise<MomentumSignals[]> {
  const rows = await mapPool(list, concurrency, async (inst) => {
    try {
      const bars = await fetchYahooDaily(inst.yahooTicker, "3mo");
      const sig = computeMomentumSignals(bars, inst);
      if (sig) return { ...sig, dataOk: true };
      return keepStubs ? stubRow(inst) : null;
    } catch {
      return keepStubs ? stubRow(inst) : null;
    }
  });
  rows.sort((a, b) => b.momentumScore - a.momentumScore || b.confirmCount - a.confirmCount);
  rows.forEach((r, i) => {
    r.rank = i + 1;
  });
  return rows;
}

async function getCachedUniverseScan(
  mode: UniverseMode,
  forceRefresh: boolean
): Promise<MomentumSignals[]> {
  const cached = scanCache.get(`u:v2:${mode}`);
  if (!forceRefresh && cached && Date.now() - cached.at < CACHE_MS) {
    return cached.rows.map((r) => ({ ...r }));
  }
  const list = await momentumUniverse(mode);
  const concurrency = mode === "nifty500" ? 14 : mode === "sectors" ? 10 : 10;
  const rows = await scanInstruments(list, concurrency, mode === "sectors");
  scanCache.set(`u:v2:${mode}`, {
    at: Date.now(),
    rows: rows.map((r) => ({ ...r })),
    universeSize: list.length,
  });
  return rows;
}

function industryMatch(sectorLabel: string, keywords: string[]): boolean {
  const s = sectorLabel.toLowerCase();
  return keywords.some((k) => s.includes(k.toLowerCase()));
}

function breadthForSector(
  sectorSymbol: string,
  stockRows: MomentumSignals[],
  byUniverse: Partial<Record<UniverseMode, MomentumSignals[]>>
): {
  week: number;
  month: number;
  n: number;
  weekList: Array<{ symbol: string; name: string; score: number }>;
  monthList: Array<{ symbol: string; name: string; score: number }>;
} {
  const rule = SECTOR_BREADTH_RULES[sectorSymbol];
  if (!rule) return { week: 0, month: 0, n: 0, weekList: [], monthList: [] };

  let pool = stockRows;
  if (rule.useUniverse && byUniverse[rule.useUniverse]) {
    pool = byUniverse[rule.useUniverse]!;
  } else {
    if (rule.industries && rule.industries.length > 0) {
      pool = stockRows.filter((r) => industryMatch(r.sector, rule.industries!));
    }
    if (rule.symbolIncludes && rule.symbolIncludes.length > 0) {
      pool = pool.filter((r) =>
        rule.symbolIncludes!.some((s) => r.symbol.toUpperCase().includes(s.toUpperCase()))
      );
    }
    if (rule.symbols && rule.symbols.length) {
      const set = new Set(rule.symbols);
      pool = stockRows.filter((r) => set.has(r.symbol));
    }
  }

  const weekList = pool
    .filter((r) => r.crossingWeekHigh)
    .map((r) => ({ symbol: r.symbol, name: r.name, score: r.momentumScore }))
    .sort((a, b) => b.score - a.score);
  const monthList = pool
    .filter((r) => r.crossingMonthHigh)
    .map((r) => ({ symbol: r.symbol, name: r.name, score: r.momentumScore }))
    .sort((a, b) => b.score - a.score);

  return {
    week: weekList.length,
    month: monthList.length,
    n: pool.length,
    weekList,
    monthList,
  };
}

async function attachSectorBreadth(
  sectorRows: MomentumSignals[],
  forceRefresh: boolean
): Promise<MomentumSignals[]> {
  // Breadth from Nifty 500 industries + size universes
  const [nifty500, nifty50, largecap, midcap, smallcap] = await Promise.all([
    getCachedUniverseScan("nifty500", forceRefresh),
    getCachedUniverseScan("nifty50", false),
    getCachedUniverseScan("largecap", false),
    getCachedUniverseScan("midcap", false),
    getCachedUniverseScan("smallcap", false),
  ]);

  const byUniverse: Partial<Record<UniverseMode, MomentumSignals[]>> = {
    nifty50,
    largecap,
    midcap,
    smallcap,
    nifty500,
  };

  return sectorRows.map((row) => {
    const b = breadthForSector(row.symbol, nifty500, byUniverse);
    return {
      ...row,
      weekBreakoutStocks: b.week,
      monthBreakoutStocks: b.month,
      breadthUniverse: b.n,
      weekBreakoutList: b.weekList,
      monthBreakoutList: b.monthList,
    };
  });
}

export async function runMomentumScanner(opts?: {
  mode?: UniverseMode;
  flags?: FlagFilters;
  minConfirm?: number;
  forceRefresh?: boolean;
}): Promise<MomentumScanResult> {
  const mode: UniverseMode = opts?.mode ?? "nifty50";
  const forceRefresh = !!opts?.forceRefresh;
  const list = await momentumUniverse(mode);

  let rows = await getCachedUniverseScan(mode, forceRefresh);

  if (mode === "sectors") {
    rows = await attachSectorBreadth(rows, forceRefresh);
    // Never mix stock rows into sector mode
    rows = rows.filter((r) => r.kind === "sector");
    // Prefer live data rows first, then stubs; keep score sort among live
    rows.sort((a, b) => {
      const ao = a.dataOk === false ? 1 : 0;
      const bo = b.dataOk === false ? 1 : 0;
      if (ao !== bo) return ao - bo;
      return b.momentumScore - a.momentumScore || b.confirmCount - a.confirmCount;
    });
  }

  let filtered = rows;
  if (opts?.minConfirm && opts.minConfirm > 0) {
    filtered = filtered.filter((r) => r.confirmCount >= opts.minConfirm!);
  }
  if (opts?.flags) filtered = applyFlagFilters(filtered, opts.flags);

  filtered = filtered.map((r, i) => ({ ...r, rank: i + 1 }));

  return {
    ok: true,
    scannedAt: new Date().toISOString(),
    mode,
    provider: "yahoo",
    universeSize: list.length,
    rows: filtered,
    summary: {
      total: filtered.length,
      mtf: filtered.filter((r) => r.mtfConfirmed).length,
      weekBreakouts: filtered.filter((r) => r.crossingWeekHigh).length,
      monthBreakouts: filtered.filter((r) => r.crossingMonthHigh).length,
      nearBoth: filtered.filter((r) => r.nearBothHighs).length,
      volumeSpikes: filtered.filter((r) => r.volumeSpike).length,
    },
  };
}
