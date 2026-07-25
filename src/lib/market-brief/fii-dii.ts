import fs from "fs";
import path from "path";

export type FiiDiiRow = {
  date: string;
  fiiBuy: number | null;
  fiiSell: number | null;
  fiiNet: number | null;
  diiBuy: number | null;
  diiSell: number | null;
  diiNet: number | null;
  provisional: boolean;
  source: string;
};

const CACHE_DIR = path.join(process.cwd(), "data", "market-brief");
const CACHE_FILE = path.join(CACHE_DIR, "fii-dii.json");
const CACHE_TTL_MS = 15 * 60 * 1000;

type CacheShape = { at: number; row: FiiDiiRow | null; history: FiiDiiRow[] };

function readCache(): CacheShape | null {
  try {
    if (!fs.existsSync(CACHE_FILE)) return null;
    const raw = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8")) as CacheShape;
    if (!raw?.at) return null;
    if (Date.now() - raw.at > CACHE_TTL_MS) return null;
    return raw;
  } catch {
    return null;
  }
}

function writeCache(row: FiiDiiRow | null, history: FiiDiiRow[]) {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(
      CACHE_FILE,
      JSON.stringify({ at: Date.now(), row, history } satisfies CacheShape)
    );
  } catch {
    /* ignore */
  }
}

function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** Primary: free Mr Chartist JSON (NSE-sourced). */
async function fromMrChartist(): Promise<{ row: FiiDiiRow; history: FiiDiiRow[] } | null> {
  const res = await fetch("https://fii-diidata.mrchartist.com/api/data", {
    headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" },
    cache: "no-store",
  });
  if (!res.ok) return null;
  const json = (await res.json()) as Record<string, unknown>;

  const row: FiiDiiRow = {
    date: String(json.date || json.d || ""),
    fiiBuy: num(json.fii_buy ?? json.fb),
    fiiSell: num(json.fii_sell ?? json.fs),
    fiiNet: num(json.fii_net ?? json.fn),
    diiBuy: num(json.dii_buy ?? json.db),
    diiSell: num(json.dii_sell ?? json.ds),
    diiNet: num(json.dii_net ?? json.dn),
    provisional: Boolean(json.provisional ?? true),
    source: "mrchartist",
  };
  if (!row.date && row.fiiNet == null && row.diiNet == null) return null;

  let history: FiiDiiRow[] = [row];
  try {
    const hRes = await fetch("https://fii-diidata.mrchartist.com/api/history", {
      headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" },
      cache: "no-store",
    });
    if (hRes.ok) {
      const arr = (await hRes.json()) as Array<Record<string, unknown>>;
      if (Array.isArray(arr)) {
        history = arr.slice(0, 10).map((r) => ({
          date: String(r.date || r.d || ""),
          fiiBuy: num(r.fii_buy ?? r.fb),
          fiiSell: num(r.fii_sell ?? r.fs),
          fiiNet: num(r.fii_net ?? r.fn),
          diiBuy: num(r.dii_buy ?? r.db),
          diiSell: num(r.dii_sell ?? r.ds),
          diiNet: num(r.dii_net ?? r.dn),
          provisional: Boolean(r.provisional ?? false),
          source: "mrchartist",
        }));
      }
    }
  } catch {
    /* keep single row */
  }

  return { row, history };
}

/** Fallback: NSE fiidiiTradeReact (needs cookie warmup). */
async function fromNse(): Promise<FiiDiiRow | null> {
  const headers: Record<string, string> = {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
    Accept: "application/json,text/plain,*/*",
    Referer: "https://www.nseindia.com/reports/fii-dii",
  };

  const warm = await fetch("https://www.nseindia.com/reports/fii-dii", {
    headers,
    cache: "no-store",
  });
  const cookie = warm.headers.getSetCookie?.()?.join("; ") || "";
  if (cookie) headers.Cookie = cookie;

  const res = await fetch("https://www.nseindia.com/api/fiidiiTradeReact", {
    headers,
    cache: "no-store",
  });
  if (!res.ok) return null;
  const arr = (await res.json()) as Array<Record<string, unknown>>;
  if (!Array.isArray(arr) || !arr.length) return null;

  let fiiBuy: number | null = null;
  let fiiSell: number | null = null;
  let fiiNet: number | null = null;
  let diiBuy: number | null = null;
  let diiSell: number | null = null;
  let diiNet: number | null = null;
  let date = "";

  for (const r of arr) {
    const cat = String(r.category || "").toUpperCase();
    date = String(r.date || date);
    if (cat.includes("FII") || cat.includes("FPI")) {
      fiiBuy = num(r.buyValue);
      fiiSell = num(r.sellValue);
      fiiNet = num(r.netValue);
    } else if (cat.includes("DII")) {
      diiBuy = num(r.buyValue);
      diiSell = num(r.sellValue);
      diiNet = num(r.netValue);
    }
  }

  return {
    date,
    fiiBuy,
    fiiSell,
    fiiNet,
    diiBuy,
    diiSell,
    diiNet,
    provisional: true,
    source: "nse",
  };
}

export async function fetchFiiDii(force = false): Promise<{
  latest: FiiDiiRow | null;
  history: FiiDiiRow[];
  error?: string;
}> {
  if (!force) {
    const cached = readCache();
    if (cached) return { latest: cached.row, history: cached.history };
  }

  try {
    const primary = await fromMrChartist();
    if (primary) {
      writeCache(primary.row, primary.history);
      return { latest: primary.row, history: primary.history };
    }
  } catch {
    /* try NSE */
  }

  try {
    const nse = await fromNse();
    if (nse) {
      writeCache(nse, [nse]);
      return { latest: nse, history: [nse] };
    }
  } catch {
    /* fall through */
  }

  // Stale cache fallback
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8")) as CacheShape;
      return {
        latest: raw.row,
        history: raw.history || [],
        error: "Live FII/DII fetch failed — showing last cached",
      };
    }
  } catch {
    /* ignore */
  }

  return { latest: null, history: [], error: "FII/DII unavailable" };
}
