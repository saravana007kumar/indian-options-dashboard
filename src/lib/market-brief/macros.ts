import fs from "fs";
import path from "path";
import { fetchYahooDaily, type Bar } from "@/lib/yahoo-history";

export type MacroQuote = {
  id: string;
  label: string;
  symbol: string;
  last: number | null;
  prevClose: number | null;
  change: number | null;
  changePct: number | null;
  high: number | null;
  low: number | null;
  asOf: string | null;
  source: string;
  error?: string;
};

const CACHE_DIR = path.join(process.cwd(), "data", "market-brief");
const CACHE_FILE = path.join(CACHE_DIR, "macros.json");
const CACHE_TTL_MS = 3 * 60 * 1000;

type CacheShape = { at: number; quotes: MacroQuote[] };

function readCache(): CacheShape | null {
  try {
    if (!fs.existsSync(CACHE_FILE)) return null;
    const raw = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8")) as CacheShape;
    if (!raw?.at || !Array.isArray(raw.quotes)) return null;
    if (Date.now() - raw.at > CACHE_TTL_MS) return null;
    return raw;
  } catch {
    return null;
  }
}

function writeCache(quotes: MacroQuote[]) {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(
      CACHE_FILE,
      JSON.stringify({ at: Date.now(), quotes } satisfies CacheShape)
    );
  } catch {
    /* ignore */
  }
}

function fromBars(id: string, label: string, symbol: string, bars: Bar[]): MacroQuote {
  if (bars.length < 1) {
    return {
      id,
      label,
      symbol,
      last: null,
      prevClose: null,
      change: null,
      changePct: null,
      high: null,
      low: null,
      asOf: null,
      source: "yahoo",
      error: "No data",
    };
  }
  const lastBar = bars[bars.length - 1];
  const prev = bars.length > 1 ? bars[bars.length - 2] : null;
  const last = lastBar.close;
  const prevClose = prev?.close ?? lastBar.open;
  const change = last - prevClose;
  const changePct = prevClose ? (change / prevClose) * 100 : null;
  return {
    id,
    label,
    symbol,
    last,
    prevClose,
    change,
    changePct,
    high: lastBar.high,
    low: lastBar.low,
    asOf: lastBar.date,
    source: "yahoo",
  };
}

const MACROS: Array<{ id: string; label: string; yahoo: string }> = [
  { id: "nifty", label: "Nifty 50", yahoo: "^NSEI" },
  { id: "vix", label: "India VIX", yahoo: "^INDIAVIX" },
  { id: "usdinr", label: "USD / INR", yahoo: "INR=X" },
  { id: "crude", label: "Crude Oil (WTI)", yahoo: "CL=F" },
  { id: "gold", label: "Gold", yahoo: "GC=F" },
];

export async function fetchMacros(force = false): Promise<MacroQuote[]> {
  if (!force) {
    const cached = readCache();
    if (cached) return cached.quotes;
  }

  const quotes = await Promise.all(
    MACROS.map(async (m) => {
      try {
        const bars = await fetchYahooDaily(m.yahoo, "1mo");
        return fromBars(m.id, m.label, m.yahoo, bars);
      } catch (e) {
        return {
          id: m.id,
          label: m.label,
          symbol: m.yahoo,
          last: null,
          prevClose: null,
          change: null,
          changePct: null,
          high: null,
          low: null,
          asOf: null,
          source: "yahoo",
          error: e instanceof Error ? e.message : "Fetch failed",
        } satisfies MacroQuote;
      }
    })
  );

  writeCache(quotes);
  return quotes;
}
