import fs from "fs";
import path from "path";

export type HourlyRow = {
  symbol: string;
  date: string;
  dte: number;
  time: string;
  premium: number;
  spot: number | null;
  strike: number | null;
  vix: number | null;
};

let cache: HourlyRow[] | null = null;
let cacheMtime = 0;

function csvPaths(): string[] {
  const env = process.env.STRADDLE_HOURLY_CSV?.trim();
  return [
    ...(env ? [env] : []),
    path.join(process.cwd(), "data", "straddle_hourly_2y.csv"),
    path.join("D:", "products", "straddle-compare", "data", "straddle_hourly_2y.csv"),
  ];
}

function resolveCsv(): string | null {
  for (const p of csvPaths()) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      /* skip */
    }
  }
  return null;
}

function parseCsv(text: string): HourlyRow[] {
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];
  const header = lines[0].split(",").map((h) => h.trim());
  const idx = (name: string) => header.indexOf(name);
  const iSymbol = idx("symbol");
  const iDate = idx("date");
  const iDte = idx("dte");
  const iTime = idx("time");
  const iPrem = idx("premium");
  const iSpot = idx("spot");
  const iStrike = idx("strike");
  const iVix = idx("vix");
  const rows: HourlyRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(",");
    try {
      const premium = Number(cols[iPrem]);
      if (!Number.isFinite(premium)) continue;
      const spotRaw = cols[iSpot]?.trim();
      const strikeRaw = cols[iStrike]?.trim();
      const vixRaw = cols[iVix]?.trim();
      rows.push({
        symbol: cols[iSymbol]?.trim() || "",
        date: cols[iDate]?.trim() || "",
        dte: Math.round(Number(cols[iDte])),
        time: cols[iTime]?.trim() || "",
        premium,
        spot: spotRaw ? Number(spotRaw) : null,
        strike: strikeRaw ? Number(strikeRaw) : null,
        vix: vixRaw ? Number(vixRaw) : null,
      });
    } catch {
      continue;
    }
  }
  return rows;
}

export function loadHourlyRows(): HourlyRow[] {
  const file = resolveCsv();
  if (!file) return [];
  const mtime = fs.statSync(file).mtimeMs;
  if (cache && cacheMtime === mtime) return cache;
  const text = fs.readFileSync(file, "utf8");
  cache = parseCsv(text);
  cacheMtime = mtime;
  return cache;
}

export function verdict(prem: number, med: number, thr: number): string {
  if (med <= 0) return "N/A";
  const r = prem / med;
  if (r >= 1 + thr) return "HIGH";
  if (r <= 1 - thr) return "LOW";
  return "NORMAL";
}

export function mean(vals: number[]): number {
  if (!vals.length) return 0;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

export function median(vals: number[]): number {
  if (!vals.length) return 0;
  const s = [...vals].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export type HourlyQuery = {
  symbol?: string;
  dte?: number;
  time?: string;
  lastN?: number;
  threshold?: number;
  live?: number;
};

export function buildHourlyResponse(q: HourlyQuery) {
  const rows = loadHourlyRows();
  if (!rows.length) {
    return {
      ok: false as const,
      error: "Missing straddle_hourly_2y.csv — place under data/ or set STRADDLE_HOURLY_CSV",
      meta: null,
      metrics: null,
      series: [] as HourlyRow[],
      byTime: [] as { time: string; mean: number }[],
      table: [] as Array<Record<string, string | number | null>>,
    };
  }

  const symbols = [...new Set(rows.map((r) => r.symbol))].sort();
  const symbol = q.symbol && symbols.includes(q.symbol) ? q.symbol : symbols[0];
  const dtes = [...new Set(rows.filter((r) => r.symbol === symbol).map((r) => r.dte))].sort(
    (a, b) => a - b
  );
  const dte = q.dte !== undefined && dtes.includes(q.dte) ? q.dte : dtes.includes(1) ? 1 : dtes[0];
  const times = [
    ...new Set(rows.filter((r) => r.symbol === symbol).map((r) => r.time)),
  ].sort();
  const time =
    q.time && times.includes(q.time) ? q.time : times.includes("09:30") ? "09:30" : times[0];
  const lastN = Math.min(52, Math.max(5, q.lastN ?? 20));
  const thr = Math.min(0.25, Math.max(0.05, q.threshold ?? 0.1));
  const live = q.live && q.live > 0 ? q.live : 0;

  const filtered = rows
    .filter((r) => r.symbol === symbol && r.dte === dte && r.time === time)
    .sort((a, b) => a.date.localeCompare(b.date));
  const hist = filtered.slice(-lastN);
  const vals = hist.map((r) => r.premium);
  const meanV = mean(vals);
  const medV = median(vals);
  const latest = hist[hist.length - 1];
  const compare = live > 0 ? live : latest?.premium ?? 0;
  const label = live > 0 ? "Live" : "Latest";
  const vs = medV > 0 ? (compare / medV - 1) * 100 : 0;
  const pct =
    vals.length > 0 ? (100 * vals.filter((x) => x <= compare).length) / vals.length : 0;
  const v = verdict(compare, medV, thr);

  const byTimeMap = new Map<string, number[]>();
  for (const r of rows) {
    if (r.symbol === symbol && r.dte === dte) {
      const arr = byTimeMap.get(r.time) || [];
      arr.push(r.premium);
      byTimeMap.set(r.time, arr);
    }
  }
  const byTime = [...byTimeMap.keys()]
    .sort()
    .map((t) => ({ time: t, mean: mean(byTimeMap.get(t)!) }));

  const table = [...hist].reverse().map((r) => ({
    date: r.date,
    time: r.time,
    dte: r.dte,
    premium: Math.round(r.premium * 100) / 100,
    spot: r.spot,
    strike: r.strike,
    vix: r.vix,
    vs_median_pct: medV > 0 ? Math.round((r.premium / medV - 1) * 1000) / 10 : 0,
    verdict: verdict(r.premium, medV, thr),
  }));

  return {
    ok: true as const,
    error: null,
    meta: {
      symbols,
      dtes,
      times,
      symbol,
      dte,
      time,
      lastN,
      threshold: thr,
      live,
      totalRows: rows.length,
      dateMin: rows.reduce((m, r) => (r.date < m ? r.date : m), rows[0].date),
      dateMax: rows.reduce((m, r) => (r.date > m ? r.date : m), rows[0].date),
    },
    metrics: {
      label,
      compare,
      mean: meanV,
      median: medV,
      vsMedianPct: vs,
      percentile: pct,
      verdict: v,
    },
    series: hist,
    byTime,
    table,
  };
}
